// node --test agent-api/test/nieuw-adres.test.mjs
// Proves the second, encrypted address (kluis.mjs, chrome-lezen.mjs, doorgeven.mjs). Made-up keys, database and Chromes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { createChromeLezer } from "../chrome-lezen.mjs";
import { beideKanalen, createDoorgever, laadDoorgever } from "../doorgeven.mjs";
import { evalInExtension } from "../ext-cdp.mjs";
import { createInlogApp } from "../inlog-app.mjs";
import { nieuwId, ontsleutel, versleutel } from "../inlog-geheim.mjs";
import { startInlog } from "../inlog.mjs";
import { createKluis } from "../kluis.mjs";
import { accountHash } from "../meters.mjs";
import { createServer, createStore, decrypt, encrypt, loadAll } from "../server.mjs";

const VOORBEELD = JSON.parse(fs.readFileSync(new URL("./kluis-voorbeelden.json", import.meta.url), "utf8"));
const KEY = "LT-PROEF1", SLEUTEL = VOORBEELD.sleutel, kluis = createKluis(SLEUTEL), MIN = 60000;
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat, ms = 8000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("duurt te lang: " + wat); await slaap(10); } }

// The browser side, written apart from kluis.mjs: the same form with webcrypto only.
const b64 = x => Buffer.from(x).toString("base64url"), bytes = x => new TextEncoder().encode(x), { subtle } = webcrypto;
async function hkdf(ikm, label, lengte) {
    const k = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: bytes(`usage-data-v1:${label}`) }, k, lengte * 8));
}
async function browser(sleutel) {
    const gegevens = await hkdf(Buffer.from(sleutel, "base64url"), "gegevens", 32), adres = b64(await hkdf(gegevens, "adres", 24));
    const taksleutel = async tak => subtle.importKey("raw", await hkdf(gegevens, `tak:${tak}`, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
    const alg = (tak, s, n, iv) => ({ name: "AES-GCM", iv, additionalData: bytes(JSON.stringify([1, `profiles/${adres}/${tak}`, s, n])) });
    return { adres,
        async open(tak, s, m) { return JSON.parse(new TextDecoder().decode(await subtle.decrypt(alg(tak, s, m.n, Buffer.from(m.iv, "base64url")), await taksleutel(tak), Buffer.from(m.d, "base64url")))); },
        async sluit(tak, s, n, inhoud) { const iv = webcrypto.getRandomValues(new Uint8Array(12)); return { v: 1, s, n, iv: b64(iv), d: b64(await subtle.encrypt(alg(tak, s, n, iv), await taksleutel(tak), bytes(JSON.stringify(inhoud)))) }; } };
}

// A database like Firebase: a tree, GET and PUT with ETag, and streams that send what is written below their path.
async function database(t) {
    const d = { boom: {}, puts: [], gets: [], stromen: new Set(), stuk: false, bytes: 0 };
    const delen = u => decodeURIComponent(u.split("?")[0].replace(/\.json$/, "")).split("/").filter(Boolean);
    d.lees = pad => pad.split("/").filter(Boolean).reduce((n, k) => n?.[k], d.boom) ?? null;
    d.zet = (pad, waarde) => {
        const p = pad.split("/").filter(Boolean), laatste = p.pop();
        let n = d.boom; for (const k of p) n = n[k] ??= {};
        if (waarde === null) delete n[laatste]; else n[laatste] = waarde;
        for (const s of d.stromen) if (`${pad}/`.startsWith(`${s.pad}/`)) s.stuur(pad.slice(s.pad.length) || "/", waarde);
            else if (s.pad.startsWith(`${pad}/`)) s.stuur("/", d.lees(s.pad));
    };
    const server = http.createServer((req, res) => {
        const pad = delen(req.url).join("/"), etag = () => JSON.stringify(d.lees(pad)).length + "-" + d.puts.filter(p => p.pad === pad).length;
        if (d.stuk) return req.socket.destroy();
        if (req.headers.accept === "text/event-stream") {
            res.writeHead(200, { "content-type": "text/event-stream" });
            const s = { pad, res, stuur: (p, data) => res.write(`event: put\ndata: ${JSON.stringify({ path: p, data })}\n\n`) };
            d.stromen.add(s); req.on("close", () => d.stromen.delete(s));
            return s.stuur("/", d.lees(pad));
        }
        if (req.method === "GET") { d.gets.push(pad); res.writeHead(200, { etag: etag() }); return res.end(JSON.stringify(d.lees(pad))); }
        let b = ""; req.on("data", c => (b += c)).on("end", () => {
            if (req.headers["if-match"] && req.headers["if-match"] !== etag()) { res.writeHead(412); return res.end("{}"); }
            d.puts.push({ pad, inhoud: JSON.parse(b), lengte: b.length }); d.zet(pad, JSON.parse(b));
            if (req.url.includes("print=silent")) { res.writeHead(204); return res.end(); }
            res.end("{}");
        });
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    d.url = `http://127.0.0.1:${server.address().port}`;
    t.after(() => { server.closeAllConnections(); server.close(); });
    return d;
}

// Measuring Chromes: the real expressions run in a small copy of the extension.
const CHROMES = [{ naam: "anna", pid: "pid-anna", debugpoort: 1 }, { naam: "ben", pid: "pid-ben", debugpoort: 2 }];
function chromes(clock = Date.now, tussenMs = 1) {
    const c = { gelezen: [], tijden: {}, stuk: new Set(), opslag: {} };
    for (const { pid } of CHROMES) c.opslag[pid] = { lt_profile_id: pid, lt_current_user: "u", lt_last_heartbeat: 1, lt_users: { u: { syncStatus: {}, logs: [{ id: "a", timestamp: Date.now() }, { id: "oud", timestamp: 5 }], threads: [] }, ander: { syncStatus: { claude: { pctRemaining: 1, lastSynced: 1 } } } } };
    c.meet = (pid, over, op = clock()) => { c.opslag[pid].lt_users.u.syncStatus.chatgpt = { pctRemaining5h: over, pctRemainingWeekly: over, lastSynced: op, source: "api", reset5hAbsoluteTs: op + 60 * MIN, resetWeeklyAbsoluteTs: op + 600 * MIN }; };
    const evalIn = async (poort, code) => {
        const { pid } = CHROMES.find(p => p.debugpoort === poort);
        c.gelezen.push(pid); (c.tijden[pid] ??= []).push(performance.now());
        if (c.stuk.has(pid)) throw new Error("slaapt");
        return vm.runInNewContext(code, { chrome: { storage: { local: { get: (_, f) => f(structuredClone(c.opslag[pid])) } }, runtime: { getManifest: () => ({ version: "0.49.0" }) } } });
    };
    c.lezer = createChromeLezer({ profielen: () => CHROMES, evalIn, clock, tussenMs });
    return c;
}

const ACCOUNTS = [{ id: "anna", naam: "Anna", dienst: "chatgpt", profiel: "pid-anna" }, { id: "ben", naam: "Ben", dienst: "chatgpt", profiel: "pid-ben" }];
// The whole service in one process: API, history, login part and the second address.
async function dienst(t, { aan = true, meters = [], meetEen, tussenMs, wacht = 1 } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nieuw-adres-")), d = await database(t), c = chromes(Date.now, tussenMs), log = [];
    fs.writeFileSync(path.join(dir, "inlog-sleutel"), SLEUTEL);
    const secrets = { dbUrl: d.url, binId: "oud", pairingKey: KEY }, oud = (pad, x) => d.zet(`profiles/oud/${pad}`, { data: encrypt(JSON.stringify(x), KEY) });
    oud("meta", { schema: 2, dashboardConfig: { labels: { "pid-anna|chatgpt": "nep" }, updatedAt: 9e12 }, clients: { nep: { label: "nep", lastSeen: Date.now() } } });
    const f = { dir, d, c, log, oud, nieuw: pad => d.lees(`profiles/${kluis.adres}/${pad}`), lopend: null };
    f.oudMeta = () => JSON.parse(decrypt(d.lees("profiles/oud/meta").data, KEY));
    f.open = tak => { const m = f.nieuw(tak); return m && kluis.open(tak, "server", m); };
    let n = Date.now();
    f.vraag = (toestel, inhoud, nummer = ++n) => { const m = kluis.sluit(`verzoek/${toestel}`, toestel, nummer, inhoud); d.zet(`profiles/${kluis.adres}/verzoek/${toestel}`, m); return m; };
    f.start = async () => {
        const config = { accounts: ACCOUNTS, meters, cache_s: 0, ververs_lees_ms: 5, ververs_wacht_s: wacht, backup_map: path.join(dir, "backup"), ...(aan ? { nieuw_adres: true } : {}) };
        fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(config));
        const store = createStore(config, secrets, { historyFile: path.join(dir, "historie.sqlite"), cacheFile: path.join(dir, "cache.json"), meetEen, ...(aan ? { lezer: c.lezer } : {}) });
        const server = createServer({ config, token: "x", store });
        await new Promise(r => server.listen(0, "127.0.0.1", r));
        const regel = (...a) => log.push(a.join(" "));
        const stroom = await startInlog({ config, configPath: path.join(dir, "config.json"), secrets, meters: store.meters, koppelingen: store.koppelingen, bijLezen: store.bijLezen, lezer: store.lezer, vraagVerversing: store.vraagVerversing,
            log: { log: regel, error: regel }, vraag: (soort, account) => store.limieten(soort, { now: Date.now(), maxMin: 15, account, dienst: null, venster: null, binnenUren: null }) });
        f.lopend = { store, stroom, get: async pad => (await fetch(`http://127.0.0.1:${server.address().port}${pad}`, { headers: { authorization: "Bearer x" } })).json(),
            stop: async () => { stroom?.close(); server.closeAllConnections(); server.close(); await store.close(); f.lopend = null; } };
        return f.lopend;
    };
    f.staat = () => JSON.parse(fs.readFileSync(path.join(dir, "kluis.json"), "utf8"));
    t.after(async () => { await f.lopend?.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    return f;
}
const over = s => s?.syncStatus.chatgpt?.pctRemaining5h;

test("server and browser open each other's messages; anything moved or changed does not open", async () => {
    const web = await browser(SLEUTEL);
    assert.equal(kluis.adres, VOORBEELD.adres);
    assert.equal(web.adres, VOORBEELD.adres);
    assert.ok(Buffer.from(kluis.adres, "base64url").length * 8 >= 128);
    for (const { tak, schrijver, inhoud, bericht } of VOORBEELD.berichten) {
        assert.deepEqual(kluis.open(tak, schrijver, bericht), inhoud);
        assert.deepEqual(await web.open(tak, schrijver, bericht), inhoud);
        assert.deepEqual(kluis.open(tak, schrijver, await web.sluit(tak, schrijver, 7, inhoud)), inhoud);
        assert.deepEqual(await web.open(tak, schrijver, kluis.sluit(tak, schrijver, 7, inhoud)), inhoud);
        const weiger = [[`${tak}x`, schrijver, bericht], [tak, "ander-0001", bericht], [tak, "ander-0001", { ...bericht, s: "ander-0001" }], [tak, schrijver, { ...bericht, n: bericht.n + 1 }], [tak, schrijver, { ...bericht, v: 2 }],
            [tak, schrijver, { ...bericht, d: bericht.d.slice(0, 10) }], [tak, schrijver, { ...bericht, iv: "" }], [tak, schrijver, { ...bericht, n: "1" }], [tak, schrijver, null]];
        for (const [a, b, m] of weiger) assert.equal(kluis.open(a, b, m), null);
        assert.equal(createKluis(b64(new Uint8Array(32).fill(9))).open(tak, schrijver, bericht), null, "other key, so also another address");
    }
});

test("screens, API and history get the figures of the Chromes; false ones at the old address reach nothing", { timeout: 30000 }, async t => {
    const f = await dienst(t);
    f.c.meet("pid-anna", 70); f.c.meet("pid-ben", 40);
    f.oud("status/pid-anna", { label: "nep", syncStatus: { chatgpt: { pctRemaining5h: 1, pctRemainingWeekly: 1, lastSynced: Date.now() } } });
    const s = await f.start();
    await tot(() => over(f.open("server/status/pid-anna")) === 70 && f.open("server/meta"), "eerste stand");
    f.c.meet("pid-anna", 65);
    const nep = { label: "nep", syncStatus: { chatgpt: { pctRemaining5h: 2, pctRemainingWeekly: 2, lastSynced: Date.now() } } };
    f.oud("status/pid-anna", nep); f.oud("status/pid-vreemd", nep); f.oud("status/meter-vreemd", nep);
    f.oud("meta", { ...f.oudMeta(), meterRefreshAt: Date.now(), refreshRequested: true, refreshRequestedAt: Date.now() });
    await tot(() => over(f.open("server/status/pid-anna")) === 65, "signal from the old address", 15000);
    const meta = f.open("server/meta");
    assert.deepEqual([meta.profielen, meta.dashboardConfig, meta.clients], [["pid-anna", "pid-ben"], undefined, undefined], "no settings, devices or names from there");
    assert.deepEqual([f.open("server/status/pid-anna").label, f.nieuw("server/status/pid-vreemd"), f.nieuw("server/status/meter-vreemd")], ["anna", null, null]);
    const usage = await s.get("/v1/usage");
    assert.deepEqual(usage.accounts.map(a => a.vijf_uur.gebruikt_pct), [35, 60]);
    const verloop = JSON.stringify(await s.get("/v1/verloop")) + JSON.stringify(await s.get("/v1/quota"));
    assert.ok(verloop.includes("35") && !/\b9[89]\b/.test(verloop), "history and quota without the false figures");
    // Without the Chromes: the last figures with their own time, never the old address.
    f.c.stuk.add("pid-anna").add("pid-ben");
    const zonder = await s.get("/v1/usage");
    assert.match(zonder.fout, /^meet-Chromes niet bereikbaar/);
    assert.deepEqual(zonder.accounts.map(a => [a.vijf_uur.gebruikt_pct, a.betrouwbaar]), [[35, false], [60, false]]);
    assert.ok(!f.d.gets.includes("profiles/oud/status/pid-anna") && !f.d.gets.some(g => g.startsWith(`profiles/${kluis.adres}`)), "its own branches are never read back");
});

test("the API is never behind the screen: a figure that a signal brought counts everywhere, also when the Chromes are silent", { timeout: 30000 }, async t => {
    const f = await dienst(t, { wacht: 0.2 });
    f.c.meet("pid-anna", 70); f.c.meet("pid-ben", 40);
    const s = await f.start(), eerste = async pad => (await s.get(pad)).accounts[0];
    assert.equal((await eerste("/v1/usage")).vijf_uur.gebruikt_pct, 30);
    await tot(() => f.d.stromen.size >= 2 && over(f.open("server/status/pid-anna")) === 70, "eerste stand");
    f.c.meet("pid-anna", 60);
    f.oud("status/pid-anna", {});
    await tot(() => over(f.open("server/status/pid-anna")) === 60, "seintje", 15000);
    f.c.stuk.add("pid-anna");
    const op = new Date(f.open("server/status/pid-anna").syncStatus.chatgpt.lastSynced).toISOString();
    for (const pad of ["/v1/usage", "/v1/usage?ververs=1"]) {
        const a = await eerste(pad);
        assert.deepEqual([a.vijf_uur.gebruikt_pct, a.laatst_gezien, a.betrouwbaar], [40, op, true], "the same figure as the screen, with its own time");
    }
    assert.ok(JSON.stringify(await s.get("/v1/quota")).includes(op), "quota comes from the history");
    // And the other way round: what the API read goes to the screens.
    f.c.stuk.clear(); f.c.meet("pid-anna", 55);
    assert.equal((await eerste("/v1/usage")).vijf_uur.gebruikt_pct, 45);
    await tot(() => over(f.open("server/status/pid-anna")) === 55, "zonder seintje");
    // No Chrome answers: not reliable, and the button still asks them to measure, as in 0.49.0.
    f.c.stuk.add("pid-anna").add("pid-ben"); f.oud("meta", { schema: 2 });
    await f.lopend.stop(); const na = await f.start();
    const stil = (await na.get("/v1/usage?ververs=1"));
    assert.deepEqual([stil.accounts[0].vijf_uur.gebruikt_pct, stil.accounts[0].betrouwbaar, stil.ververst, f.oudMeta().refreshRequested], [45, false, false, true]);
});

test("one read per Chrome within the limit, whoever asks: button, questions, signals and history at once", { timeout: 30000 }, async t => {
    const GRENS = 400, f = await dienst(t, { tussenMs: GRENS, wacht: 1.5 });
    f.c.meet("pid-anna", 70); f.c.meet("pid-ben", 40);
    const s = await f.start();
    await tot(() => f.d.stromen.size >= 2 && f.open("server/meta"), "stand");
    const knoppen = [1, 2, 3].map(() => s.get("/v1/usage?ververs=1"));
    f.vraag("scherm-0001", { archief: { "pid-anna": Date.now() } });
    await slaap(50);
    f.c.meet("pid-anna", 65);
    for (let i = 0; i < 20; i++) { f.oud("status/pid-anna", { i }); s.get("/v1/usage"); await slaap(10); }
    const binnen = (await s.get("/v1/usage"));
    assert.equal(binnen.accounts[0].betrouwbaar, true);
    for (const u of await Promise.all(knoppen)) assert.deepEqual([u.ververst, u.accounts[0].vijf_uur.gebruikt_pct], [true, 35], "the signal ends the wait");
    await tot(() => f.nieuw("archief/pid-anna"), "archief");
    f.c.stuk.add("pid-ben");
    for (let i = 0; i < 30; i++) { await s.get("/v1/usage"); await slaap(20); }      // one that does not answer is not asked more often
    for (const [pid, tijden] of Object.entries(f.c.tijden)) {
        assert.ok(tijden.length >= 3, pid);
        tijden.slice(1).forEach((op, i) => assert.ok(op - tijden[i] >= GRENS - 20, `${pid}: ${Math.round(op - tijden[i])} ms`));
    }
});

test("a screen gets its one-time question back, once and only when the server handled it", { timeout: 30000 }, async t => {
    const f = await dienst(t), mijn = () => f.open("server/meta")?.clients?.["scherm-0001"], een = "a".repeat(22), twee = "b".repeat(22);
    await f.start();
    await tot(() => f.open("server/meta"), "stand");
    f.vraag("scherm-0001", { toestel: { label: "PC", vraag: een } }); await tot(() => mijn()?.vraag === een, "antwoord");
    f.vraag("scherm-0001", { toestel: { label: "PC", vraag: twee } }); await tot(() => mijn()?.vraag === twee, "tweede antwoord");
    for (const fout of [undefined, "kort", "c".repeat(33), { a: 1 }]) { f.vraag("scherm-0001", { toestel: { label: "Fout", vraag: twee } }); await tot(() => mijn()?.vraag === twee, "weer"); f.vraag("scherm-0001", { toestel: { label: "PC", vraag: fout } }); await tot(() => mijn() && !("vraag" in mijn()), "zonder"); }
    await f.lopend.stop();
    f.vraag("scherm-0001", { toestel: { label: "PC", vraag: een } }); await slaap(300);
    assert.equal(mijn().vraag, undefined, "no answer while the server is off");
});

test("a database that was put back changes nothing, before and after a restart", { timeout: 30000 }, async t => {
    const f = await dienst(t);
    f.c.meet("pid-anna", 70);
    await f.start();
    await tot(() => f.open("server/meta"), "stand");
    const oudVerzoek = f.vraag("scherm-0001", { instellingen: { labels: { a: "oud" }, updatedAt: Date.now() - 1000 }, toestel: { label: "PC" } });
    await tot(() => f.open("server/meta").dashboardConfig?.labels.a === "oud", "instelling");
    const oudeBoom = structuredClone(f.d.boom);
    f.vraag("scherm-0001", { instellingen: { labels: { a: "nieuw" }, updatedAt: Date.now() } });
    f.c.meet("pid-anna", 60);
    f.oud("status/pid-anna", {});
    await tot(() => f.open("server/meta").dashboardConfig.labels.a === "nieuw" && over(f.open("server/status/pid-anna")) === 60, "nieuwer", 15000);
    const nummers = f.staat().nummers;
    const zetTerug = () => f.d.zet("profiles", structuredClone(oudeBoom.profiles));
    zetTerug(); await slaap(200);
    assert.equal(f.staat().meta.dashboardConfig.labels.a, "nieuw");
    await f.lopend.stop();
    zetTerug();
    await f.start();
    await tot(() => f.open("server/meta").dashboardConfig.labels.a === "nieuw" && over(f.open("server/status/pid-anna")) === 60, "hersteld na herstart");
    for (const [tak, n] of Object.entries(nummers)) assert.ok(f.staat().nummers[tak] > n && f.nieuw(tak).n === f.staat().nummers[tak], "numbers only go up");
    assert.equal(f.nieuw("verzoek/scherm-0001").n, oudVerzoek.n, "the old request is really there");
    assert.equal(f.staat().meta.dashboardConfig.labels.a, "nieuw");
    // Also a newer number with older settings (another screen that was away for long).
    f.vraag("scherm-0002", { instellingen: { labels: { a: "oud" }, updatedAt: 5 }, toestel: { label: "Phone", name: "B" } });
    await tot(() => f.open("server/meta").clients["scherm-0002"], "tweede scherm");
    assert.deepEqual([f.open("server/meta").dashboardConfig.labels.a, Object.keys(f.open("server/meta").clients).sort()], ["nieuw", ["scherm-0001", "scherm-0002"]]);
});

test("two screens at once give one refresh and one measurement; old and foreign requests start nothing", { timeout: 30000 }, async t => {
    const gemeten = [];
    const meter = { account: "codex-x", naam: "x", soort: "codex", programma: path.resolve("bestaat-niet"), profielmap: path.resolve("map-x"), aan: true };
    const meetEen = async m => { gemeten.push(m.account); return { account: m.account, dienst: "chatgpt", bron: "codex-cli", foutcode: null, limieten: [{ venster: "5u", gebruikt_pct: 30, reset_op: new Date(Date.now() + 60 * MIN).toISOString() }] }; };
    const f = await dienst(t, { meters: [meter], meetEen });
    await f.start();
    await tot(() => f.open("server/meta")?.meterKnop && f.open("server/meta").meterTegels, "knop en tegel");
    const gevraagd = () => f.d.puts.filter(p => p.pad === "profiles/oud/meta" && JSON.parse(decrypt(p.inhoud.data, KEY)).refreshRequested).length;
    const nu = Date.now();
    f.vraag("scherm-0001", { ververs: nu - 3 * MIN });
    f.d.zet(`profiles/${kluis.adres}/verzoek/scherm-0009`, kluis.sluit("verzoek/scherm-0001", "scherm-0001", nu + 5, { ververs: nu }));   // copied to another branch
    f.d.zet(`profiles/${kluis.adres}/verzoek/scherm-0008`, { v: 1, s: "scherm-0008", n: nu + 5, iv: "A".repeat(16), d: "A".repeat(60) });
    await slaap(300);
    assert.deepEqual([gevraagd(), gemeten], [0, []]);
    const at = Date.now();
    f.vraag("scherm-0001", { ververs: at - 1 });            // the app was opened: the Chromes measure, the meters do not
    await tot(() => gevraagd() === 1, "openen");
    f.vraag("scherm-0001", { ververs: at - 1, toestel: { label: "PC" } });       // the same one again with the next message
    await tot(() => f.open("server/meta").clients?.["scherm-0001"]?.label === "PC", "volgend bericht");
    await slaap(200);
    assert.deepEqual([gevraagd(), gemeten, f.staat().meta.meterRefreshAt], [1, [], undefined]);
    f.vraag("scherm-0001", { ververs: at, knop: true }); f.vraag("scherm-0002", { ververs: at, knop: true });
    await tot(() => f.open("server/meta").meterAntwoordAt === at && f.open("server/status/meter-codex-x")?.syncStatus.chatgpt?.pctRemaining5h === 70, "antwoord");
    await slaap(200);
    assert.deepEqual([gevraagd() >= 1 && gevraagd() <= 2, gemeten], [true, ["codex-x"]]);
    const eerder = gevraagd();
    await f.lopend.stop();
    await f.start();
    await tot(() => f.d.stromen.size >= 3, "stromen");
    await slaap(300);
    assert.deepEqual([gevraagd(), gemeten], [eerder, ["codex-x"]], "the request is still there, but counted already");
});

test("many signals: few reads and only a changed figure is written; the archive only when a screen asks", { timeout: 30000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nieuw-adres-")), d = await database(t), c = chromes(Date.now, 300);
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    c.meet("pid-anna", 50, Date.now() - 1000);
    const g = createDoorgever({ sleutel: SLEUTEL, dbUrl: d.url, bestand: path.join(dir, "kluis.json"), lezer: c.lezer, vraagVerversing() {} });
    t.after(() => g.close());
    await g.leesChromes(); await g.rust(); await slaap(310);
    c.gelezen.length = 0; const puts = d.puts.length;
    for (let i = 0; i < 500; i++) { g.oudeWijziging("/pid-anna", {}); g.oudeWijziging("/", { "pid-anna": {}, x: {} }); g.oudeWijziging(`/pid-${i}`, {}); if (i % 100 === 0) await slaap(20); }
    await slaap(450);
    assert.deepEqual([c.gelezen, d.puts.length], [["pid-anna", "pid-anna"], puts], "one at once, one after the limit, nothing written");
    assert.ok(!d.puts.some(p => p.pad.includes("archief")));
    let n = Date.now();
    const vraag = inhoud => g.verwerkVerzoek("scherm-0001", kluis.sluit("verzoek/scherm-0001", "scherm-0001", ++n, inhoud));
    vraag({ archief: { "pid-anna": Date.now(), "pid-vreemd": Date.now(), "pid-ben": Date.now() - 3 * MIN } });
    await tot(() => d.lees(`profiles/${kluis.adres}/archief/pid-anna`), "archief");
    vraag({ archief: { "pid-anna": Date.now() } });
    await slaap(100);
    assert.deepEqual(d.puts.filter(p => p.pad.includes("archief")).map(p => p.pad.split("/").at(-1)), ["pid-anna"], "once, and no others");
    assert.deepEqual(kluis.open("archief/pid-anna", "server", d.lees(`profiles/${kluis.adres}/archief/pid-anna`)).logs.map(l => l.id), ["a"], "logs older than 90 days stay behind");
});

test("no nonce twice, also with more writers and after a restart; a number is on disk before it is sent", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nieuw-adres-")), c = chromes(), bestand = path.join(dir, "kluis.json"), ivs = [], laatste = {}, mis = [];
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let fout = false, klok = 1_800_000_000_000;
    const fetchImpl = async (url, { body }) => {
        const m = JSON.parse(body), tak = url.split(`${kluis.adres}/`)[1].split(".json")[0];
        if (JSON.parse(fs.readFileSync(bestand, "utf8")).nummers[tak] !== m.n) mis.push("not on disk");
        if (!(m.n > (laatste[tak] ?? 0))) mis.push("number went down");
        laatste[tak] = m.n; ivs.push(m.iv);
        return { ok: !fout, body: null };
    };
    for (let ronde = 0; ronde < 3; ronde++) {
        const g = createDoorgever({ sleutel: SLEUTEL, dbUrl: "http://db.invalid", bestand, lezer: c.lezer, vraagVerversing() {}, clock: () => klok, fetchImpl, herkansing: [1, 0], log: { error() {} } });
        for (let i = 0; i < 20; i++) { fout = i % 7 === 3; c.meet("pid-anna", i, klok); await g.leesChromes(); await g.rust(); }
        klok -= 60 * MIN;          // the clock of the server was put back
        g.close();
    }
    assert.deepEqual(mis, []);
    for (let i = 0; i < 2000; i++) ivs.push(kluis.sluit("verzoek/scherm-0001", "scherm-0001", 1, {}).iv, kluis.sluit("server/meta", "server", 1, {}).iv);
    assert.equal(new Set(ivs).size, ivs.length);
});

test("login: answers go only to the address the request came from; the overview goes to both", async () => {
    const kant = meta => { const k = { meta, n: 0, stuk: false, readMeta: async () => { if (k.stuk) throw new Error("weg"); return k.meta && { meta: structuredClone(k.meta) }; }, update: async fn => { fn(k.meta); k.n++; return true; } }; return k; };
    const oud = kant({ schema: 2, inlogVraag: { a: { n: 1 }, c: { n: 9 } } }), nieuw = kant({ schema: 2, inlogVraag: { b: { n: 2 }, c: { n: 3 } } }), samen = beideKanalen(oud, nieuw);
    assert.deepEqual((await samen.readMeta()).meta.inlogVraag, { a: { n: 1 }, b: { n: 2 }, c: { n: 3 } }, "on both: the new one counts");
    const antwoord = id => samen.update(m => { m.inlogAntwoord = { ...m.inlogAntwoord, [id]: { at: 1 } }; if (m.inlogVraag) delete m.inlogVraag[id]; });
    assert.ok(await antwoord("b"));
    assert.deepEqual([oud.n, oud.meta.inlogAntwoord, nieuw.meta.inlogAntwoord, nieuw.meta.inlogVraag], [0, undefined, { b: { at: 1 } }, { c: { n: 3 } }]);
    // The old one emptied while an attempt from there runs: unknown whether it was cancelled.
    const bewaard = oud.meta; oud.meta = null;
    assert.equal(await samen.readMeta(), null);
    oud.meta = bewaard;
    assert.ok(await antwoord("a"));
    assert.deepEqual([oud.meta.inlogAntwoord, Object.keys(nieuw.meta.inlogAntwoord)], [{ a: { at: 1 } }, ["b"]]);
    assert.ok(await samen.update(m => { m.inlogStand = { id: "s" }; }));
    assert.deepEqual([oud.meta.inlogStand, nieuw.meta.inlogStand], [{ id: "s" }, { id: "s" }]);
    oud.meta = null;
    assert.deepEqual((await samen.readMeta()).meta.inlogStand, { id: "s" });
    assert.ok(await antwoord("c"), "the new address works without the old one");
    oud.stuk = true;
    await assert.rejects(samen.readMeta());
});

test("login: a sealed message gets through once, not again after a restart", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nieuw-adres-")), id = nieuwId(), c = chromes();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const maak = () => createDoorgever({ sleutel: SLEUTEL, dbUrl: "http://db.invalid", bestand: path.join(dir, "kluis.json"), lezer: c.lezer, vraagVerversing() {}, fetchImpl: async () => ({ ok: true, body: null }) });
    const n = Date.now(), m = kluis.sluit("verzoek/scherm-0001", "scherm-0001", n, { inlogVraag: { [id]: await versleutel(SLEUTEL, id, "app", n, { type: "start" }), "geen id": {} } });
    let g = maak(), gewekt = 0;
    g.koppel({ app: { verwerk: async () => { gewekt++; } } });
    g.verwerkVerzoek("scherm-0001", m); g.verwerkVerzoek("scherm-0001", m);
    const { meta } = await g.kanaal.readMeta();
    assert.deepEqual([gewekt, Object.keys(meta.inlogVraag), (await ontsleutel(SLEUTEL, id, "app", meta.inlogVraag[id])).type], [1, [id], "start"]);
    await g.kanaal.update(x => { delete x.inlogVraag[id]; });
    assert.equal((await g.kanaal.readMeta()).meta.inlogVraag, undefined);
    g.close(); g = maak();
    g.koppel({ app: { verwerk: async () => { gewekt++; } } });
    g.verwerkVerzoek("scherm-0001", m);
    assert.deepEqual([gewekt, (await g.kanaal.readMeta()).meta.inlogVraag], [1, undefined]);
    g.close();
});

test("login through the new address: link, pasted code and result, with nothing at the old one but the overview", { timeout: 20000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nieuw-adres-")), c = chromes(), d = await database(t), id = nieuwId(), meters = [], codes = [];
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    const g = createDoorgever({ sleutel: SLEUTEL, dbUrl: d.url, bestand: path.join(dir, "kluis.json"), lezer: c.lezer, vraagVerversing() {} });
    const oud = { schema: 2 }, kanaalOud = { readMeta: async () => ({ meta: structuredClone(oud) }), update: async fn => { fn(oud); return true; } };
    const systeem = { stopEenheden: async () => {}, opSchijf() {}, meetEen: async () => ({ hash: accountHash("verzonnen") }), draai: (_, __, { gesprek }) => new Promise(klaar => gesprek("https://accounts.google.com/verzonnen", code => { codes.push(code); klaar({ code: 0, stdout: "", stderr: "" }); })) };
    const app = createInlogApp({ sleutel: SLEUTEL, systeem, instelling: { profielen: dir, programmas: { antigravity: path.resolve("nep") } }, gebruikt: path.join(dir, "gebruikt.json"),
        meters: { bijRonde() {}, stand: async () => ({ rijen: [] }), neemOp: async () => {}, vervang: async (fn, vooraf) => { await vooraf(); return fn(); } }, leesMeters: () => meters, bewaarMeter: (m, keur) => { keur([...meters], m); meters.push(m); return m; } });
    app.koppel(beideKanalen(kanaalOud, g.kanaal)); g.koppel({ app });
    g.start({ oudeStatus: `${d.url}/profiles/oud/status.json` });
    t.after(() => g.close());
    let n = Date.now();
    const stuur = async inhoud => { n++; d.zet(`profiles/${kluis.adres}/verzoek/scherm-0001`, kluis.sluit("verzoek/scherm-0001", "scherm-0001", n, { inlogVraag: { [id]: await versleutel(SLEUTEL, id, "app", n, inhoud) } })); };
    const meta = () => { const m = d.lees(`profiles/${kluis.adres}/server/meta`); return m && kluis.open("server/meta", "server", m); };
    const stap = naam => tot(async () => { const a = meta()?.inlogAntwoord?.[id], x = a && await ontsleutel(SLEUTEL, id, "server", a); return x?.stap === naam && x; }, naam);
    await stuur({ type: "start", naam: "ben", soort: "antigravity" });
    assert.equal((await stap("inloggen")).link, "https://accounts.google.com/verzonnen");
    await stuur({ type: "code", code: "proefcode" });
    await stap("gelukt");
    assert.deepEqual([codes, meters.map(m => m.account)], [["proefcode"], ["antigravity-ben"]]);
    await tot(async () => oud.inlogStand && meta().inlogStand?.id === oud.inlogStand.id, "overzicht");
    assert.deepEqual(Object.keys(oud).sort(), ["inlogStand", "schema"]);
    assert.ok(!fs.readFileSync(path.join(dir, "kluis.json"), "utf8").includes("verzonnen"), "the state on disk holds only sealed answers");
});

test("the address, the key and the database are in no line of the log", { timeout: 30000 }, async t => {
    const regels = [], echt = { log: console.log, error: console.error, warn: console.warn };
    for (const k of Object.keys(echt)) console[k] = (...a) => regels.push(a.map(x => x?.stack ?? String(x)).join(" "));
    t.after(() => Object.assign(console, echt));
    const f = await dienst(t);
    f.c.meet("pid-anna", 70);
    const s = await f.start();
    await tot(() => f.open("server/meta"), "stand");
    f.d.stuk = true; for (const st of f.d.stromen) st.res.destroy();
    s.stroom && f.c.meet("pid-anna", 60);
    f.vraag("scherm-0001", {});
    const g = laadDoorgever({ config: { nieuw_adres: true }, configPath: path.join(f.dir, "config.json"), secrets: { dbUrl: f.d.url }, lezer: f.c.lezer, vraagVerversing() {}, herkansing: [1, 0], log: console });
    await g.leesChromes(); await g.rust(); g.close();
    assert.ok(regels.includes("usage-api: nieuw adres: schrijven mislukt"));
    for (const fout of [["kluis.json", "{"], ["kluis.json", '{"v":1,"nummers":{"a":"1"}}'], ["inlog-sleutel", "kort"]]) {
        const map = fs.mkdtempSync(path.join(f.dir, "fout-"));
        fs.writeFileSync(path.join(map, "inlog-sleutel"), SLEUTEL); fs.writeFileSync(path.join(map, fout[0]), fout[1]);
        assert.equal(laadDoorgever({ config: { nieuw_adres: true }, configPath: path.join(map, "config.json"), secrets: { dbUrl: f.d.url }, lezer: f.c.lezer, log: console }), null);
        assert.equal(fs.readFileSync(path.join(map, fout[0]), "utf8"), fout[1], "a damaged file stays as it is");
    }
    const alles = [...regels, ...f.log].join("\n");
    for (const geheim of [kluis.adres, SLEUTEL, f.d.url, "profiles/"]) assert.ok(!alles.includes(geheim));
    const opOud = JSON.stringify(f.d.lees("profiles/oud")) + decrypt(f.d.lees("profiles/oud/meta").data, KEY);
    assert.ok(!opOud.includes(kluis.adres) && !opOud.includes(SLEUTEL), "nor at the old address");
    assert.ok(!fs.readFileSync(path.join(f.dir, "kluis.json"), "utf8").includes(kluis.adres));
});

test("screens at the old address hear of the new one once it is there; switched off, that goes away", { timeout: 30000 }, async t => {
    const f = await dienst(t);
    f.c.meet("pid-anna", 70);
    let eerst = null;
    const zet = f.d.zet;
    f.d.zet = (pad, x) => { zet(pad, x); if (pad === "profiles/oud/meta" && f.oudMeta().nieuwAdres) eerst ??= !!f.open("server/meta"); };
    await f.start();
    await tot(() => f.oudMeta().nieuwAdres === true, "sein");
    assert.equal(eerst, true, "not before the settings are at the new address");
    assert.deepEqual([f.oudMeta().dashboardConfig.labels, f.open("server/meta").nieuwAdres], [{ "pid-anna|chatgpt": "nep" }, undefined], "the rest of the old one stays as it is");
    await f.lopend.stop();
    const puts = f.d.puts.length, config = path.join(f.dir, "config.json");
    await f.start(); await tot(() => f.d.puts.length > puts, "weer gestart"); await slaap(300);
    assert.equal(f.d.puts.slice(puts).filter(p => p.pad === "profiles/oud/meta").length, 0, "already said");
    await f.lopend.stop();
    const c = { accounts: ACCOUNTS }, store = createStore(c, { dbUrl: f.d.url, binId: "oud", pairingKey: KEY }, { historyFile: path.join(f.dir, "h2.sqlite"), cacheFile: path.join(f.dir, "c2.json") });
    t.after(() => store.close());
    await startInlog({ config: c, configPath: config, secrets: { dbUrl: f.d.url, binId: "oud", pairingKey: KEY }, meters: store.meters, koppelingen: store.koppelingen, log: { log() {}, error() {} } });
    await tot(() => !("nieuwAdres" in f.oudMeta()), "weg");
});

test("off: nothing read from a Chrome, nothing written, no stream, no file, and the figures of the database", async t => {
    const f = await dienst(t, { aan: false });
    f.oud("status/pid-anna", { syncStatus: { chatgpt: { pctRemaining5h: 20, lastSynced: Date.now() } } });
    f.oud("meta", { schema: 2 });
    const s = await f.start();
    assert.equal(s.stroom, undefined);
    assert.equal((await s.get("/v1/usage")).accounts[0].vijf_uur.gebruikt_pct, 80);
    await slaap(200);
    assert.deepEqual([f.c.gelezen, Object.keys(f.d.boom.profiles), f.d.stromen.size, fs.existsSync(path.join(f.dir, "kluis.json")), fs.existsSync(path.join(f.dir, "tegels-nieuw.json"))], [[], ["oud"], 0, false, false]);
    fs.writeFileSync(path.join(f.dir, "sync.json"), "{}"); fs.writeFileSync(path.join(f.dir, "token"), "x");
    assert.equal(path.basename(loadAll(path.join(f.dir, "config.json")).cacheFile), "cache.json");
    fs.writeFileSync(path.join(f.dir, "config.json"), '{"nieuw_adres":true}');
    assert.equal(path.basename(loadAll(path.join(f.dir, "config.json")).cacheFile), "cache-nieuw.json", "the other cache holds figures from the old address");
});

test("reading a Chrome: other profile, strange values and no answer", async () => {
    const c = chromes(), nu = Date.now(), sync = c.opslag["pid-anna"].lt_users.u.syncStatus;
    c.meet("pid-anna", 70, nu + 10 * MIN); sync.claude = { pctRemaining: 5, lastSynced: nu }; sync.vreemd = { lastSynced: nu }; sync.zai = null; sync.gemini = { lastSynced: nu, x: "x".repeat(70000) }; sync.ended = { chatgpt: nu, vreemd: nu };
    c.opslag["pid-ben"].lt_profile_id = "pid-anders";
    const uit = await c.lezer.lees();
    assert.deepEqual(Object.keys(uit), ["pid-anna"]);
    assert.deepEqual(uit["pid-anna"], { label: "anna", syncStatus: { claude: { pctRemaining: 5, lastSynced: nu }, ended: { chatgpt: nu } }, pcOnline: true, lastSeen: nu, appVersion: "0.49.0" });
    assert.equal(await c.lezer.archief("pid-vreemd"), null);
    let dicht = 0;
    class Stil { constructor() { setTimeout(() => this.onopen(), 1); } send() {} close() { dicht++; } }
    const fetchImpl = async () => ({ json: async () => [{ type: "service_worker", url: "chrome-extension://dclbninbceiifmbadajdoljbjcjfmloc/x", webSocketDebuggerUrl: "ws://x" }] });
    await assert.rejects(evalInExtension(1, "1", { fetchImpl, WS: Stil, timeoutMs: 50 }), /in time/);
    assert.equal(dicht, 1, "the connection is closed");
});
