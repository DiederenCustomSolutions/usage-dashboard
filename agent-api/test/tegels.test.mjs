// node --test agent-api/test/tegels.test.mjs
// Proves: which source leads per account, the tile of a meter and the refresh button. Made-up meters, nothing is started.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { leesBronnen, zichtOp } from "../bronnen.mjs";
import { startInlog } from "../inlog.mjs";
import { createServer, createStore, decrypt, encrypt } from "../server.mjs";
import { createTegels, maakTegel, tegelSleutel } from "../tegels.mjs";

const KEY = "LT-PROEF1", MIN = 60000, UUR = 60 * MIN, DAG = 24 * UUR, NU = Date.parse("2026-12-31T12:00:00Z");
const iso = ms => new Date(ms).toISOString();
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat, ms = 5000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("duurt te lang: " + wat); await slaap(10); } }
const ANNA = { id: "anna", naam: "Anna", dienst: "chatgpt", profiel: "pid-a" }, BEN = { id: "ben", naam: "Ben", dienst: "chatgpt", profiel: "pid-b" };
const meter = (account, soort = "codex", extra = {}) => ({ account, naam: account, soort, programma: path.resolve("bestaat-niet"), profielmap: path.resolve("map-" + account), aan: true, ...extra });

// The service in one process, with a made-up database, clock and meters. metingen: account -> { pct, reset } | { foutcode }.
async function opstelling(t, { accounts = [], meters = [], meta = { schema: 2 }, bij = {} } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tegels-"));
    const f = { nu: NU, meta, etag: 0, status: {}, chrome: {}, metingen: {}, gemeten: [], verzoeken: [], poort: null, traag: 0, weg: false, open: new Set() };
    const db = http.createServer((req, res) => {
        const wat = `${req.method} ${req.url.split("/").slice(3).join("/")}${req.headers.accept === "text/event-stream" ? " stroom" : ""}`;
        f.verzoeken.push(wat);
        if (f.weg) return req.socket.destroy();
        if (wat.endsWith("stroom")) { res.writeHead(200, { "content-type": "text/event-stream" }); f.open.add(res); req.on("close", () => f.open.delete(res)); return res.write("event: put\ndata: {}\n\n"); }
        if (req.method === "GET") {
            const alles = Object.fromEntries(Object.entries({ ...f.chrome, ...f.status }).map(([k, v]) => [k, { data: encrypt(JSON.stringify(v), KEY) }]));
            res.writeHead(200, { etag: "e" + f.etag });
            return res.end(JSON.stringify(req.url.endsWith("/status.json") ? alles : { data: encrypt(JSON.stringify(f.meta), KEY) }));
        }
        let b = ""; req.on("data", c => (b += c)).on("end", () => {
            const node = JSON.parse(b), inhoud = node && JSON.parse(decrypt(node.data, KEY));
            if (req.url.endsWith("/meta.json")) {
                if (req.headers["if-match"] !== "e" + f.etag) { res.writeHead(412); return res.end("{}"); }
                f.zetMeta(inhoud);
            } else { const k = decodeURIComponent(req.url.split("/").at(-1).replace(".json", "")); if (inhoud) f.status[k] = inhoud; else delete f.status[k]; }
            res.end("{}");
        });
    });
    f.zetMeta = m => { f.meta = m; f.etag++; for (const r of f.open) r.write("event: put\ndata: {}\n\n"); };
    await new Promise(r => db.listen(0, "127.0.0.1", r));
    const secrets = { dbUrl: `http://127.0.0.1:${db.address().port}`, binId: "b", pairingKey: KEY };
    const meetEen = async m => {
        f.gemeten.push(m.account);
        if (f.traag) await slaap(f.traag);
        const uit = f.metingen[m.account] ?? { foutcode: "login" }, agy = m.soort === "antigravity";
        const rij = (venster, gebruikt_pct, reset) => ({ venster, gebruikt_pct, reset_op: iso(reset) });
        return { account: m.account, dienst: agy ? "antigravity" : "chatgpt", bron: agy ? "agy-cli" : "codex-cli", foutcode: uit.foutcode ?? null,
            limieten: uit.foutcode ? undefined : [rij(agy ? "gemini:5u" : "5u", uit.pct, uit.reset ?? f.nu + 2 * UUR), rij(agy ? "gemini:week" : "week", uit.pct, uit.reset ?? f.nu + 3 * DAG)],
            tegoeden: uit.tegoeden };
    };
    const diensten = [];
    f.start = async (anders = {}) => {
        const config = { accounts, meters, cache_s: 0, ververs_lees_ms: 5, ververs_wacht_s: 1, backup_map: path.join(dir, "backup"), ...bij, ...anders };
        const store = createStore(config, secrets, { historyFile: path.join(dir, "historie.sqlite"), clock: () => f.nu, meetEen });
        const server = createServer({ config, token: "x", store, clock: () => f.nu });
        await new Promise(r => server.listen(0, "127.0.0.1", r));
        const d = { store, config, server, get: async pad => (await fetch(`http://127.0.0.1:${server.address().port}${pad}`, { headers: { authorization: "Bearer x" } })).json(),
            stop: async () => { server.closeAllConnections(); server.close(); await store.close(); } };
        diensten.push(d);
        return d;
    };
    const vraag = store => (soort, account) => store.limieten(soort, { now: f.nu, maxMin: 15, account, dienst: null, venster: null, binnenUren: null });
    // What the service does at its start, without its login part.
    f.tegels = d => {
        const kanaal = { readMeta: async () => { if (f.weg) throw new Error("weg"); return { meta: structuredClone(f.meta) }; }, update: async fn => { const m = structuredClone(f.meta); fn(m); f.zetMeta(m); return true; },
            leesStatus: async () => { if (f.weg) throw new Error("weg"); return new Map(Object.entries(f.status).map(([k, v]) => [k, JSON.stringify(v)])); },
            zetStatus: async (k, v) => { if (f.weg) throw new Error("weg"); f.verzoeken.push("PUT " + k); if (v) f.status[k] = structuredClone(v); else delete f.status[k]; } };
        return createTegels({ meters: d.store.meters, koppelingen: d.store.koppelingen, vraag: vraag(d.store), kanaal, bestand: path.join(dir, "tegels.json"), clock: () => f.nu, herkansing: [5, 0] });
    };
    f.inlog = d => { fs.writeFileSync(path.join(dir, "config.json"), "{}"); return startInlog({ config: d.config, configPath: path.join(dir, "config.json"), secrets, meters: d.store.meters, koppelingen: d.store.koppelingen, bijLezen: d.store.bijLezen, vraag: vraag(d.store), log: { log() {}, error() {} } }); };
    // What a measuring Chrome wrote, read by the service.
    f.meetChrome = async (d, pid, gebruikt, reset = f.nu + 3 * DAG) => {
        f.chrome[pid] = { label: pid, syncStatus: { chatgpt: { lastSynced: f.nu, pctRemaining5h: 100 - gebruikt, pctRemainingWeekly: 100 - gebruikt, reset5hAbsoluteTs: f.nu + 2 * UUR, resetWeeklyAbsoluteTs: reset, source: "api" } } };
        await d.store.usage(f.nu);
    };
    t.after(async () => {
        await Promise.all(diensten.map(d => d.stop()));
        db.closeAllConnections(); db.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    return f;
}
const knop = (f, at = f.nu) => { f.meta = { ...f.meta, refreshRequested: true, refreshRequestedAt: at, meterRefreshAt: at }; };

test("setting: the source per account, links and mistakes", () => {
    const meters = [meter("codex-anna"), meter("ben"), meter("agy", "antigravity")];
    const lees = accounts => leesBronnen({ accounts, meters });
    assert.deepEqual(lees([ANNA]), { lijst: [], fouten: [] });
    assert.deepEqual(lees([{ ...ANNA, bron: "meter", meter: "codex-anna" }, BEN]).lijst.map(k => [k.account, k.meter, k.bron, k.profiel]), [["anna", "codex-anna", "meter", "pid-a"], ["ben", "ben", "chrome", "pid-b"]]);
    for (const [fout, over] of [["kies chrome of meter", { bron: "Meter" }], ["ongeldige naam", { bron: "meter", meter: "a b" }], ["andere dienst", { bron: "meter", meter: "agy" }], ["zelf een account", { bron: "meter", meter: "ben" }]]) {
        const { lijst, fouten } = lees([{ ...ANNA, ...over }, BEN]);
        assert.ok(fouten.length === 1 && fouten[0].includes(fout), fout);
        if (over.bron === "meter") assert.deepEqual([lijst[0].bron, lijst[0].meter], ["meter", null], "no fall back to Chrome in silence");
    }
    assert.match(lees([{ ...ANNA, meter: "codex-anna" }, { ...BEN, meter: "codex-anna" }]).fouten[0], /ander account/);
    assert.deepEqual(lees([{ ...ANNA, bron: "meter", meter: "codex-ana" }]).fouten, ["bron van anna: er is geen meter codex-ana"]);
    const claude = lees([{ id: "c", dienst: "claude", bron: "meter" }]);
    assert.ok(/geen meter/.test(claude.fouten[0]) && !claude.lijst.some(k => k.bron === "meter"), "no meter for this service: Chrome in the app and in the API");
    assert.deepEqual([zichtOp([], "x"), zichtOp([], "x", "chrome")], [{ van: "x", meter: null }, { van: "x", meter: false }]);
});

test("meters off: no stream, not a single request, and Chrome requests do nothing", async t => {
    const f = await opstelling(t, { meters: [meter("codex-anna", "codex", { aan: false })] }), d = await f.start();
    assert.equal(await f.inlog(d), undefined);
    await slaap(400);
    assert.deepEqual(f.verzoeken.filter(v => v.endsWith("stroom") || v.includes("status")), []);
    f.verzoeken.length = 0;
    knop(f);
    await f.tegels(d).verwerk();
    assert.deepEqual([f.gemeten, f.verzoeken, f.status, f.meta.meterAntwoordAt], [[], [], {}, undefined]);
});

test("real stream: the button measures, the answer and the tile arrive", { timeout: 20000 }, async t => {
    const f = await opstelling(t, { meters: [meter("codex-anna")] }), d = await f.start();
    f.nu = Date.now();
    f.metingen["codex-anna"] = { pct: 30 };
    const stroom = await f.inlog(d);
    t.after(() => stroom.close());
    await tot(() => f.meta.meterKnop && f.open.size, "knop aan");
    assert.deepEqual(f.gemeten, [], "starting never measures");
    f.zetMeta({ ...f.meta, refreshRequested: true, refreshRequestedAt: f.nu });
    await slaap(200);
    assert.deepEqual(f.gemeten, [], "opening the app or the API never measures");
    f.nu = Date.now();
    f.zetMeta({ ...f.meta, meterRefreshAt: f.nu });
    await tot(() => f.meta.meterAntwoordAt === f.nu, "antwoord");
    assert.deepEqual([f.gemeten, f.status["meter-codex-anna"].syncStatus.chatgpt.pctRemaining5h], [["codex-anna"], 70]);
});

test("button: old, future, repeated and made-up messages stay within the limits", async t => {
    const f = await opstelling(t, { meters: [meter("codex-anna")] }), d = await f.start(), tegels = f.tegels(d);
    f.metingen["codex-anna"] = { foutcode: "timeout" };
    for (const at of [f.nu - 2 * MIN - 1, f.nu + 2 * MIN + 1, "1", null, { valueOf: 1 }, 1.5, NaN, [f.nu]]) { knop(f, at); await tegels.verwerk(); }
    assert.deepEqual([f.gemeten, f.meta.meterAntwoordAt], [[], undefined]);
    knop(f); await tegels.verwerk(); await tegels.verwerk();
    assert.deepEqual([f.gemeten.length, f.meta.meterAntwoordAt], [1, f.nu], "once per request");
    // A failed measurement has no five minutes: at most one run per two minutes, whatever is written.
    for (let i = 1; i < 120; i++) { f.nu += 1000; knop(f); await tegels.verwerk(); }
    assert.equal(f.gemeten.length, 1);
    assert.equal(f.meta.meterAntwoordAt, f.nu, "answered all the same, so the app stops waiting");
    f.nu += 1000; knop(f); await tegels.verwerk();
    assert.equal(f.gemeten.length, 2);
    // After a success the five minutes of the meters count.
    f.metingen["codex-anna"] = { pct: 5 };
    f.nu += 2 * MIN; knop(f); await tegels.verwerk();
    f.nu += 3 * MIN; knop(f); await tegels.verwerk();
    assert.equal(f.gemeten.length, 3);
    f.nu += 2 * MIN; knop(f); await tegels.verwerk();
    assert.equal(f.gemeten.length, 4);
});

test("button: many events at once give one run, and a missed write is done at the next event", async t => {
    const f = await opstelling(t, { meters: [meter("a"), meter("b")] }), d = await f.start(), tegels = f.tegels(d);
    f.metingen = { a: { pct: 1 }, b: { pct: 2 } }; f.traag = 30;
    knop(f);
    await Promise.all(Array.from({ length: 20 }, () => tegels.verwerk()));
    await tot(() => f.meta.meterAntwoordAt, "antwoord");
    assert.deepEqual(f.gemeten, ["a", "b"]);
    f.weg = true; f.nu += 6 * MIN;
    await d.store.meters.meet(); await tegels.publiceer();
    f.weg = false; f.metingen.a.pct = 50;
    await tegels.verwerk();
    assert.equal(f.status["meter-a"].syncStatus.chatgpt.lastSynced, f.nu);
});

test("tile: the form of an ordinary profile, per service; names that Firebase does not allow", () => {
    const v = (venster, gebruikt_pct, reset_op = iso(NU + UUR)) => ({ venster, toestand: "gemeten", gebruikt_pct, reset_op, gemeten_op: iso(NU), bron: "agy-cli" });
    const agy = maakTegel({ naam: "Agy", dienst: "antigravity" }, { vensters: [v("gemini:5u", 10), v("gemini:week", 20), v("3p:5u", 33.3), v("3p:week", 0)] }, undefined, NU);
    assert.deepEqual(agy.syncStatus.antigravity, { source: "meter", lastSynced: NU, pctRemaining5h: 90, reset5hAbsoluteTs: NU + UUR, pctRemainingWeekly: 80, resetWeeklyAbsoluteTs: NU + UUR,
        thirdParty: { pctRemaining5h: 66.7, reset5hAbsoluteTs: NU + UUR, pctRemainingWeekly: 100, resetWeeklyAbsoluteTs: NU + UUR } });
    const gpt = maakTegel({ naam: "A", dienst: "chatgpt", voor: "pid-a" }, { vensters: [v("week", 40)], laatste_poging: { op: iso(NU), foutcode: "login" } }, { aantal: 1, items: [{ titel: "T", verloopt_op: iso(NU + DAG) }] }, NU);
    assert.deepEqual([gpt.meter, gpt.syncStatus.chatgpt.pctRemaining5h, gpt.syncStatus.chatgpt.resetCredits], [{ dienst: "chatgpt", fout: "login", voor: "pid-a" }, undefined, { count: 1, items: [{ title: "T", expiresAt: NU + DAG }] }]);
    const namen = ["a.b", "a_b", "a:b", "a-b", "a_2eb"].map(tegelSleutel);
    assert.equal(new Set(namen).size, namen.length);
    assert.ok(namen.every(n => /^meter-[A-Za-z0-9_-]+$/.test(n)));
});

test("a new account: the check of the login is its first measurement, without another call", async t => {
    const f = await opstelling(t), d = await f.start(), tegels = f.tegels(d), nieuw = meter("codex-anna");
    await d.store.meters.vervang(() => nieuw, async () => {});
    const uitkomst = { account: "codex-anna", dienst: "chatgpt", bron: "codex-cli", foutcode: null, limieten: [{ venster: "week", gebruikt_pct: 12, reset_op: iso(f.nu + DAG) }] };
    await d.store.meters.neemOp(uitkomst, iso(f.nu));
    await tot(() => f.status["meter-codex-anna"], "tegel");
    assert.deepEqual([f.gemeten, f.status["meter-codex-anna"].syncStatus.chatgpt.pctRemainingWeekly, f.status["meter-codex-anna"].label], [[], 88, "codex-anna"]);
    knop(f); await tegels.verwerk();
    assert.deepEqual(f.gemeten, [], "the five minutes count from the login");
    await d.store.meters.neemOp({ ...uitkomst, account: "uit" }, iso(f.nu));
    assert.deepEqual(Object.keys(f.status), ["meter-codex-anna"], "a meter that is off stays off");
});

test("two sources: Chrome leads until the setting changes, both are kept, and back again", async t => {
    const leidend = bron => ({ accounts: [{ ...ANNA, bron, meter: "codex-anna" }, BEN] });
    const f = await opstelling(t, { ...leidend("chrome"), meters: [meter("codex-anna")] });
    f.metingen["codex-anna"] = { pct: 60 };
    let d = await f.start(), tegels = f.tegels(d);
    await f.meetChrome(d, "pid-a", 20); await f.meetChrome(d, "pid-b", 5);
    await d.store.meet(); await tegels.publiceer();
    const stand = async () => {
        const u = await d.get("/v1/usage"), q = await d.get("/v1/quota"), p = await d.get("/v1/pace?account=anna");
        const week = q.accounts.find(a => a.id === "anna").vensters.find(v => v.venster === "week");
        return [u.accounts[0].week.gebruikt_pct, u.accounts[0].bron, week.gebruikt_pct, week.bron, p.accounts[0].vensters[0].bron, q.accounts.map(a => a.id).sort().join(), Object.keys(f.status).join()];
    };
    const opChrome = [20, "api", 20, "api", "api", "anna,ben", ""];
    assert.deepEqual(await stand(), opChrome);
    const week = async bron => (await d.get(`/v1/quota?account=anna&bron=${bron}`)).accounts[0].vensters.find(v => v.venster === "week").gebruikt_pct;
    assert.deepEqual([await week("chrome"), await week("meter")], [20, 60], "to compare");
    assert.match((await d.get("/v1/quota?bron=x")).fout, /chrome of meter/);
    await d.stop();

    d = await f.start(leidend("meter")); tegels = f.tegels(d); tegels.begin(); await tegels.publiceer();
    const opMeter = [60, "codex-cli", 60, "codex-cli", "codex-cli", "anna,ben", "meter-codex-anna"];
    assert.deepEqual(await stand(), opMeter);
    assert.equal(f.status["meter-codex-anna"].meter.voor, "pid-a");
    assert.deepEqual([await week("chrome"), await week("meter")], [20, 60]);
    // Chrome goes on, but fills nothing in; not in the list of measurements either, unless asked for by name.
    f.nu += MIN; await f.meetChrome(d, "pid-a", 25);
    assert.deepEqual(await stand(), opMeter);
    const verloop = async (extra = "") => (await d.get(`/v1/verloop?account=anna${extra}`)).metingen.map(m => [m.bron, m.week_pct]);
    assert.deepEqual([await verloop(), await verloop("&bron=api"), await verloop("&bron=codex-cli")], [[["codex-cli", 60]], [["api", 25], ["api", 20]], [["codex-cli", 60]]]);
    // Failed, then too old: never the figure of Chrome, and the reason is given.
    f.nu += 5 * MIN; f.metingen["codex-anna"] = { foutcode: "login" };
    await d.store.meet(); await f.meetChrome(d, "pid-a", 26);
    const anna = async () => (await d.get("/v1/usage")).accounts[0];
    let a = await anna();
    assert.deepEqual([a.week.gebruikt_pct, a.betrouwbaar, a.onbetrouwbaar_omdat], [60, false, "meten mislukt: login"]);
    const v = (await d.get("/v1/quota?account=anna")).accounts[0].vensters.find(x => x.venster === "week");
    assert.deepEqual([v.gebruikt_pct, v.betrouwbaar, v.onbetrouwbaar_omdat], [60, false, "meten mislukt: login"]);
    assert.equal((await d.get("/v1/usage")).accounts[1].betrouwbaar, true, "the others are not touched");
    await tegels.publiceer();
    assert.equal(f.status["meter-codex-anna"].meter.fout, "login");
    await d.stop();

    d = await f.start(leidend("chrome")); tegels = f.tegels(d); tegels.begin(); await tegels.publiceer();
    assert.deepEqual(await stand(), [26, "api", 26, "api", "api", "anna,ben", ""], "back, and the tile of the meter is gone");
    await d.stop();
    d = await f.start({ ...leidend("meter"), meters: [] });
    a = await anna();
    assert.deepEqual([a.week.gebruikt_pct, a.betrouwbaar], [60, false], "the meter switched off: still not Chrome");
});

test("a meter that never measured gives no figure, with the reason", async t => {
    const f = await opstelling(t, { accounts: [{ ...ANNA, bron: "meter" }], meters: [meter("anna")] }), d = await f.start();
    await f.meetChrome(d, "pid-a", 20);
    const [a] = (await d.get("/v1/usage")).accounts;
    assert.deepEqual([a.vijf_uur, a.week, a.betrouwbaar, a.onbetrouwbaar_omdat], [null, null, false, "nog nooit gemeten"]);
});

test("switching: trend and pace count no jump between the sources as use, there and back", async t => {
    const leidend = bron => ({ accounts: [{ ...ANNA, bron, meter: "codex-anna" }] }), reset = NU + 4 * DAG, begin = NU;
    const f = await opstelling(t, { ...leidend("chrome"), meters: [meter("codex-anna")] });
    let d = await f.start();
    // Chrome says 10, 11, 12 ... and the meter 40 points more, at the same moments: 1 point an hour in both.
    const beide = async (uren, vanaf) => { for (let i = 0; i < uren; i++) { f.nu = begin + (vanaf + i) * UUR; f.metingen["codex-anna"] = { pct: 50 + vanaf + i, reset }; await f.meetChrome(d, "pid-a", 10 + vanaf + i, reset); await d.store.meet(); } };
    const lees = async bron => {
        const tr = await d.get(`/v1/trend?account=anna&venster=week&per=dag&van=2026-12-31&tot=2027-01-01${bron ? "&bron=" + bron : ""}`), p = await d.get(`/v1/pace?account=anna&venster=week${bron ? "&bron=" + bron : ""}`);
        assert.ok(!tr.fout && !p.fout, JSON.stringify([tr, p]).slice(0, 300));
        return { trend: tr, week: p.accounts[0].vensters[0] };
    };
    await beide(6, 0);
    const voor = await lees();
    await d.stop(); d = await f.start(leidend("meter")); await beide(4, 6);
    const na = await lees(), los = { chrome: await lees("chrome"), meter: await lees("meter") };
    assert.deepEqual(na, los.meter, "the leading answer holds one source only");
    assert.equal(na.week.gebruikt_pct, 59);
    assert.equal(los.chrome.week.gebruikt_pct, 19);
    const som = tr => tr.perioden.reduce((n, p) => n + (p.verbruikt_punten ?? 0), 0);
    assert.deepEqual([som(na.trend), som(los.chrome.trend)], [9, 9], "9 hours, 9 points, no 40 of the switch");
    await d.stop(); d = await f.start(leidend("chrome"));
    const terug = await lees();
    assert.deepEqual([terug, som(voor.trend), som(terug.trend), terug.week.gebruikt_pct], [los.chrome, 5, 9, 19]);
});

test("asked to refresh through the API: only the accounts on their meter, within the five minutes", async t => {
    const f = await opstelling(t, { accounts: [{ ...ANNA, bron: "meter", meter: "codex-anna" }, { ...BEN, meter: "codex-ben" }], meters: [meter("codex-anna"), meter("codex-ben"), meter("los")] }), d = await f.start();
    f.metingen = { "codex-anna": { pct: 7 }, "codex-ben": { pct: 8 }, los: { pct: 9 } };
    await f.meetChrome(d, "pid-b", 20);
    for (const pad of ["/v1/usage", "/v1/quota", "/v1/pace", "/v1/resets", "/v1/trend?account=anna"]) await d.get(pad);
    assert.deepEqual(f.gemeten, [], "a question never measures");
    const u = await d.get("/v1/usage?ververs=1");
    assert.deepEqual([f.gemeten, u.accounts[0].week.gebruikt_pct, u.accounts[1].week.gebruikt_pct], [["codex-anna"], 7, 20]);
    await d.get("/v1/usage?ververs=1");
    assert.deepEqual(f.gemeten, ["codex-anna"]);
    // Everything on meters: the measuring Chromes are not asked at all.
    f.nu += 6 * MIN; await d.stop();
    const alles = await f.start({ accounts: [{ ...ANNA, bron: "meter", meter: "codex-anna" }] });
    f.verzoeken.length = 0;
    const v = await alles.get("/v1/usage?ververs=1");
    assert.deepEqual([v.ververst, v.fout, f.verzoeken], [true, undefined, []]);
});

test("the meter leads but is off, missing or misnamed: the tile and the API still agree", async t => {
    const op = { accounts: [{ ...ANNA, bron: "meter", meter: "codex-anna" }] };
    const f = await opstelling(t, { ...op, meters: [meter("codex-anna")] });
    f.metingen["codex-anna"] = { pct: 60 };
    let d = await f.start();
    await f.meetChrome(d, "pid-a", 20); await d.store.meet(); await d.stop();
    for (const [anders, week, sleutel] of [[{ meters: [] }, 60, "meter-codex-anna"], [{ meters: [meter("codex-anna", "codex", { aan: false })] }, 60, "meter-codex-anna"],
        [{ meters: [], accounts: [{ ...ANNA, bron: "meter", meter: "codex-ana" }] }, null, "meter-codex-ana"], [{ accounts: [{ ...ANNA, bron: "meter", meter: "a b" }], meters: [] }, null, tegelSleutel("geen:anna")]]) {
        d = await f.start(anders); const tegels = f.tegels(d); tegels.begin(); await tegels.publiceer();
        const [a] = (await d.get("/v1/usage")).accounts, tegel = f.status[sleutel];
        assert.deepEqual([Object.keys(f.status), tegel.meter.voor, a.week?.gebruikt_pct ?? null, tegel.syncStatus.chatgpt.pctRemainingWeekly ?? null], [[sleutel], "pid-a", week, week && 100 - week], sleutel);
        await d.stop();
    }
});

test("no history: nothing was measured, so the button gets no answer", async t => {
    const f = await opstelling(t, { meters: [meter("a")] }), d = await f.start(), tegels = f.tegels(d);
    f.metingen.a = { pct: 1 };
    const echt = d.store.meters.meet; let stuk = true;
    d.store.meters.meet = async wie => stuk ? { fout: "historie niet beschikbaar" } : echt(wie);
    knop(f); await tegels.verwerk();
    assert.equal(f.meta.meterAntwoordAt, undefined);
    stuk = false; await tegels.verwerk();
    assert.deepEqual([f.meta.meterAntwoordAt, f.gemeten], [f.nu, ["a"]]);
});

test("a login during a measurement: the failure of the old login does not win", async t => {
    const f = await opstelling(t, { meters: [meter("codex-anna")] }), d = await f.start(), gemeten = iso(f.nu);
    f.nu += 30000; f.metingen["codex-anna"] = { foutcode: "login" }; await d.store.meet();
    f.nu += 1000;
    await d.store.meters.neemOp({ account: "codex-anna", dienst: "chatgpt", bron: "codex-cli", foutcode: null, limieten: [{ venster: "week", gebruikt_pct: 12, reset_op: iso(f.nu + DAG) }] }, gemeten);
    const [a] = (await d.get("/v1/quota?account=codex-anna")).accounts;
    assert.deepEqual([a.laatste_poging.foutcode, a.vensters[0].gebruikt_pct, a.vensters[0].gemeten_op, a.vensters[0].betrouwbaar], [null, 12, gemeten, true]);
});

test("a drop within the window: usage and quota give the same reason", async t => {
    const f = await opstelling(t, { accounts: [{ ...ANNA, bron: "meter" }], meters: [meter("anna")] }), d = await f.start(), reset = f.nu + DAG;
    f.metingen.anna = { pct: 50, reset }; await d.store.meet();
    f.nu += 6 * MIN; f.metingen.anna = { pct: 10, reset }; await d.store.meet();
    const [a] = (await d.get("/v1/usage")).accounts, v = (await d.get("/v1/quota")).accounts[0].vensters.find(x => x.venster === "week");
    assert.deepEqual([a.betrouwbaar, a.onbetrouwbaar_omdat], [false, "gedaald binnen het venster"]);
    assert.deepEqual([v.betrouwbaar, v.onbetrouwbaar_omdat], [a.betrouwbaar, a.onbetrouwbaar_omdat]);
});

test("asked to refresh through the API while measuring fails: once per two minutes", async t => {
    const f = await opstelling(t, { accounts: [{ ...ANNA, bron: "meter" }], meters: [meter("anna")] }), d = await f.start();
    for (let i = 0; i < 5; i++) await d.get("/v1/usage?ververs=1");
    assert.equal(f.gemeten.length, 1);
    f.nu += 2 * MIN; await d.get("/v1/usage?ververs=1");
    assert.equal(f.gemeten.length, 2);
});

test("the first start of this version with a meter that is already in use: its tile is there, nothing is measured", async t => {
    const f = await opstelling(t, { accounts: [BEN], meters: [meter("rol", "antigravity"), meter("nieuw", "antigravity")] });
    f.metingen.rol = { pct: 25 };
    let d = await f.start();
    await d.store.meters.meet(["rol"]); await f.meetChrome(d, "pid-b", 20); await d.stop();
    // "nieuw" logged in with 0.48: that version did not keep the figure of its check.
    f.nu += 3 * UUR; f.gemeten.length = 0;
    d = await f.start(); const tegels = f.tegels(d);
    assert.deepEqual(f.status, {}, "0.48 wrote no tiles");
    tegels.begin(); await tegels.verwerk();
    assert.deepEqual([f.gemeten, Object.keys(f.status).sort(), f.meta.meterKnop], [[], ["meter-nieuw", "meter-rol"], true]);
    const { rol, nieuw } = { rol: f.status["meter-rol"], nieuw: f.status["meter-nieuw"] };
    assert.deepEqual([rol.syncStatus.antigravity.pctRemaining5h, rol.syncStatus.antigravity.lastSynced, rol.meter.fout], [75, NU, null]);
    assert.deepEqual([nieuw.syncStatus.antigravity.lastSynced, nieuw.meter.fout], [null, null], "the app says: Not measured yet");
    assert.equal((await d.get("/v1/usage")).accounts[0].week.gebruikt_pct, 20, "the accounts of Chrome as they were");
    f.metingen.nieuw = { pct: 5 }; knop(f); await tegels.verwerk();
    assert.deepEqual([f.gemeten, f.status["meter-nieuw"].syncStatus.antigravity.pctRemaining5h], [["rol", "nieuw"], 95]);
});

const VALS = voor => ({ label: "x", lastSeen: NU, syncStatus: { chatgpt: { lastSynced: NU + DAG, pctRemaining5h: 9, pctRemainingWeekly: 9 } }, meter: { dienst: "chatgpt", fout: null, ...(voor ? { voor } : {}) } });
const meterTegels = f => Object.keys(f.status).filter(k => k.startsWith("meter-")).sort();

test("made-up tiles go at the start and at every write; an overwritten or removed tile comes back within the five minutes", async t => {
    const f = await opstelling(t, { accounts: [{ ...ANNA, bron: "meter", meter: "codex-anna" }, BEN], meters: [meter("codex-anna"), meter("los")] }), d = await f.start();
    f.metingen = { "codex-anna": { pct: 30 }, los: { pct: 10 } };
    f.status = { "pid-b": { label: "Ben" }, "meter-nep": VALS("pid-b"), "meter-nep2": VALS(), "meter-vreemd %é": VALS() };
    const tegels = f.tegels(d);
    tegels.begin(); await tegels.verwerk();
    assert.deepEqual([meterTegels(f), "pid-b" in f.status], [["meter-codex-anna", "meter-los"], true], "at the start, and nothing of Chrome goes");
    assert.deepEqual(f.meta.meterTegels, { "meter-codex-anna": { dienst: "chatgpt", voor: "pid-a" }, "meter-los": { dienst: "chatgpt" } });
    knop(f); await tegels.verwerk();
    const echt = structuredClone(f.status);
    assert.equal(f.gemeten.length, 2);

    f.nu += 2.5 * MIN; f.status["meter-codex-anna"] = VALS("pid-b"); delete f.status["meter-los"]; f.status["meter-nep"] = VALS("pid-b");
    knop(f); await tegels.verwerk();
    assert.deepEqual([f.gemeten.length, f.status, f.meta.meterAntwoordAt], [2, echt, f.nu], "nothing measured, everything as it was");

    // The list itself: put right at the next event, and what is right is not written again.
    f.meta = { ...f.meta, meterTegels: { ...f.meta.meterTegels, "meter-nep": { dienst: "chatgpt", voor: "pid-b" } } };
    await tegels.verwerk();
    assert.deepEqual(Object.keys(f.meta.meterTegels), ["meter-codex-anna", "meter-los"]);
    f.verzoeken.length = 0; const nr = f.etag;
    await tegels.verwerk(); await tegels.publiceer();
    assert.deepEqual([f.verzoeken, f.etag], [[], nr]);
});

test("back to Chrome with every meter off and the database away at the start: cleaned at the next read, without a stream", { timeout: 40000 }, async t => {
    const leidt = { accounts: [{ ...ANNA, bron: "meter", meter: "codex-anna" }], meters: [meter("codex-anna")] };
    const f = await opstelling(t, leidt); f.nu = Date.now();
    f.metingen["codex-anna"] = { pct: 30 };
    let d = await f.start(); const stroom = await f.inlog(d);
    t.after(() => stroom.close());
    await tot(() => f.meta.meterKnop && meterTegels(f).length === 1, "tegel"); stroom.close(); await d.stop();
    await tot(() => !f.open.size, "stroom dicht");

    f.weg = true;
    d = await f.start({ accounts: [ANNA], meters: [meter("codex-anna", "codex", { aan: false })] });
    assert.equal(await f.inlog(d), undefined);
    await slaap(8200);                                          // every attempt of the start is over
    f.weg = false; f.verzoeken.length = 0;
    await slaap(300);
    assert.deepEqual([f.verzoeken, meterTegels(f).length], [[], 1], "nothing looks by itself");
    await f.meetChrome(d, "pid-a", 40);
    await tot(() => !meterTegels(f).length && !f.meta.meterTegels && !("meterKnop" in f.meta), "opgeruimd");
    assert.deepEqual(f.verzoeken.filter(v => v.endsWith("stroom")), []);

    // Clean: a question to the API asks nothing extra. A made-up tile goes at the next one.
    await slaap(200); f.verzoeken.length = 0; f.nu += MIN;
    await d.store.usage(f.nu); await slaap(200);
    assert.deepEqual(f.verzoeken, ["GET status.json"]);
    f.status["meter-nep"] = VALS("pid-a"); f.meta = { ...f.meta, meterTegels: { "meter-nep": { dienst: "chatgpt", voor: "pid-a" } } }; f.nu += MIN;
    await d.store.usage(f.nu);
    await tot(() => !meterTegels(f).length && !f.meta.meterTegels, "verzonnen tegel weg");
    assert.deepEqual([f.gemeten, f.open.size], [[], 0]);
});

test("every meter off while the stream is open for logging in: an event cleans what the start could not", async t => {
    const f = await opstelling(t, { accounts: [{ ...ANNA, bron: "meter", meter: "codex-anna" }], meters: [meter("codex-anna")] });
    let d = await f.start(); await f.tegels(d).publiceer(); await d.stop();
    d = await f.start({ accounts: [ANNA], meters: [] }); f.weg = true;
    const tegels = f.tegels(d);
    tegels.begin(); await slaap(100);
    assert.equal(meterTegels(f).length, 1);
    f.weg = false; await tegels.verwerk();
    assert.deepEqual([f.status, f.meta.meterTegels], [{}, undefined]);
});

test("the meter leads while every meter is off: a removed list and an altered tile are put right at the next read", async t => {
    const f = await opstelling(t, { accounts: [{ ...ANNA, bron: "meter", meter: "codex-anna" }], meters: [meter("codex-anna", "codex", { aan: false })] }), d = await f.start();
    f.nu = Date.now(); f.chrome = { "pid-a": { label: "a", syncStatus: {} } };
    assert.equal(await f.inlog(d), undefined);
    await tot(() => f.meta.meterTegels && meterTegels(f).length === 1, "tegel");
    const lijst = f.meta.meterTegels, echt = structuredClone(f.status);
    f.zetMeta({ schema: 2 }); f.status["meter-codex-anna"] = VALS("pid-a");
    await d.store.usage(f.nu, { ververs: false }); await d.get("/v1/usage");
    await tot(() => f.meta.meterTegels && JSON.stringify(f.status) === JSON.stringify(echt), "hersteld");
    assert.deepEqual([f.meta.meterTegels, f.gemeten, f.open.size], [lijst, [], 0]);
});
