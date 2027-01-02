// node --test agent-api/test/personen.test.mjs
// An address per person (personen.mjs), in the whole service. Made-up names, keys, database, Chromes and login programs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createChromeLezer } from "../chrome-lezen.mjs";
import { nieuwId, ontsleutel, versleutel } from "../inlog-geheim.mjs";
import { startInlog } from "../inlog.mjs";
import { createKluis } from "../kluis.mjs";
import { accountHash } from "../meters.mjs";
import { createStore, encrypt } from "../server.mjs";
import { laadToegang, maakToegang } from "../toegang.mjs";
import { database } from "./nep-database.mjs";

const KEY = "LT-PROEF1", MIN = 60000, UUR = 60 * MIN, lang = { timeout: 30000 };
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat, ms = 8000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("duurt te lang: " + wat); await slaap(10); } }

// Anna is the admin. Bram is only in "samen". Everything else of Anna, and all of Dirk, is hidden from him.
const CHROMES = [{ naam: "anna", pid: "pid-a", debugpoort: 1 }, { naam: "bram", pid: "pid-b", debugpoort: 2 }, { naam: "geheimdirk", pid: "pid-geheim", debugpoort: 3 }];
const TOEGANG = {
    beheerder: "anna", personen: [{ id: "anna", naam: "Anna" }, { id: "bram", naam: "Bram" }],
    groepen: [{ id: "werk", naam: "GEHEIM werk", leden: ["anna"], accounts: ["a-gpt", "a-gemini", "a-codex"] },
        { id: "samen", naam: "Samen", leden: ["anna", "bram"], accounts: ["a-claude", "b-claude", "b-codex", "a-agy"] }],
    accounts: [
        { id: "a-claude", naam: "Anna", eigenaar: "anna", profiel: "pid-a", dienst: "claude" },
        { id: "a-gpt", naam: "GEHEIM gpt", eigenaar: "anna", profiel: "pid-a", dienst: "chatgpt", usage: "account7" },
        { id: "a-gemini", naam: "GEHEIM gemini", eigenaar: "anna", profiel: "pid-a", dienst: "gemini" },
        { id: "a-codex", naam: "GEHEIM codex", eigenaar: "anna", profiel: "meter-codex-geheim", dienst: "chatgpt" },
        { id: "b-claude", naam: "Bram", eigenaar: "bram", profiel: "pid-b", dienst: "claude" },
        { id: "b-codex", naam: "Bram", eigenaar: "bram", profiel: "meter-codex-bram", dienst: "chatgpt" },
        { id: "a-agy", naam: "Anna", eigenaar: "anna", profiel: "meter-antigravity-anna", dienst: "antigravity" }
    ]
};

// Every value that Bram may not see is one of a kind: text with GEHEIM, a percentage from 77.001, a time or count from "geheim".
function merken() {
    let nr = 0; const geheim = Date.now() - 90 * UUR;
    return { tekst: () => `GEHEIM ${++nr}`, pct: () => Number((77 + ++nr / 1000).toFixed(3)), tijd: () => geheim + ++nr, geheim,
        is: x => typeof x === "string" ? /geheim/i.test(x) : typeof x === "number" && ((x >= 77 && x < 78) || (x >= geheim && x < geheim + 10000)) };
}
const stand = (g, extra = {}) => ({ pctRemaining5h: g.pct(), pctRemainingWeekly: g.pct(), pctRemaining: g.pct(), pctRemainingMonthly: g.pct(), lastSynced: g.tijd(), reset5hAbsoluteTs: g.tijd(), resetWeeklyAbsoluteTs: g.tijd(),
    resetMonthlyAbsoluteTs: g.tijd(), resetSession: g.tekst(), resetWeekly: g.tekst(), tokensUsed: g.tijd(), messagesUsed: g.tijd(), plan: g.tekst(), account: `${g.tekst()}@example.invalid`, limitReached: false, source: "api",
    resetCredits: { count: g.tijd(), items: [{ title: g.tekst(), expiresAt: g.tijd() }] }, ...extra });
const dagen = g => [{ date: "2026-12-30", models: { [`geheim-${g.tijd()}`]: g.tijd() } }];
const gpt = g => stand(g, { modelUsage: { days: dagen(g), units: g.tekst(), checkedAt: g.tijd() }, modelUsageLog: { days: dagen(g), hours: [{ t: "2026-12-30T10:00:00Z", models: { geheim: g.tijd() } }], units: "tokens", source: "codex-log", account: "account7", checkedAt: g.tijd() },
    modelUsageLimitRises: [{ from: g.tijd(), to: g.tijd(), week: g.pct() }] });

function chromes() {
    const c = { stuk: new Set(), opslag: {}, gemeten: [], g: merken() }, { g } = c;
    const open = (over, extra) => ({ pctRemaining5h: over, pctRemainingWeekly: over, lastSynced: Date.now(), plan: "Max", source: "api", resetWeekly: "Mon 9:00", account: "login@example.invalid", usageBreakdown: { rows: [{ name: "Chats", pct: 40 }], checkedAt: 5 }, scopedWeekly: [{ name: "Opus", pctUsed: 12 }], ...extra });
    c.open = open;
    const zet = (pid, syncStatus) => { c.opslag[pid] = { lt_profile_id: pid, lt_current_user: "u", lt_last_heartbeat: g.tijd(), lt_sync_config: { x: 1 }, lt_users: { u: { syncStatus, logs: [{ id: g.tekst(), timestamp: Date.now() }], threads: [] } } }; };
    zet("pid-a", { claude: open(61, { summary: g.tekst() }), chatgpt: gpt(g), codex: stand(g), gemini: stand(g), zai: stand(g), ended: { gemini: g.tijd(), zai: g.tijd() } });
    zet("pid-b", { claude: open(41), gemini: stand(g), ended: { gemini: g.tijd() } });
    zet("pid-geheim", { claude: stand(g), chatgpt: gpt(g) });
    c.opslag["pid-b"].lt_users.u.logs[0].id = "log-b";
    c.lezer = createChromeLezer({ profielen: () => CHROMES, tussenMs: 1, evalIn: async (poort, code) => {
        const { pid } = CHROMES.find(p => p.debugpoort === poort);
        if (c.stuk.has(pid)) throw new Error("slaapt");
        return vm.runInNewContext(code, { triggerScrapeFromBackground: (dienst, config, id) => c.gemeten.push(`${id}/${dienst}/${config.x}`),
            chrome: { storage: { local: { get: (_, f) => f(structuredClone(c.opslag[pid])) } }, runtime: { getManifest: () => ({ version: "0.49.0" }) } } });
    } });
    return c;
}

const METERS = { "codex-geheim": "geheim@example.invalid", "codex-bram": "bram@example.invalid", "antigravity-anna": "anna@example.invalid" };
async function dienst(t, { toegang = TOEGANG, nieuw = true } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "personen-")); let f = null;
    // Before the database goes away, otherwise the service keeps trying to reach it.
    t.after(async () => { await f?.lopend?.stop(); await slaap(100); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    const d = await database(t), c = chromes(), log = [], pad = (...n) => path.join(dir, ...n);
    fs.mkdirSync(pad("profielen"));
    fs.writeFileSync(pad("inlog-sleutel"), Buffer.alloc(32, 7).toString("base64url"));
    if (toegang) maakToegang(dir, structuredClone(toegang));
    f = { dir, d, c, log, pad, gemeten: [], starts: [], wie: null, aan: true, lopend: null, draai: null };
    // The login program: shows a link, and ends when the test says so.
    const systeem = { stopEenheden: async () => {}, opSchijf() {}, async draai(meter, args, { gesprek }) {
        f.starts.push(meter.account);
        gesprek("https://auth.openai.com/verzonnen", () => {}); gesprek("AAAA-BBBBB", () => {});
        await new Promise((ok, fout) => { f.draai = ok; meter.signaal.addEventListener("abort", () => fout(new Error("stop"))); });
        return { code: 0, stdout: "", stderr: "" };
    }, meetEen: async () => ({ hash: accountHash(f.wie), dienst: "chatgpt", bron: "codex-cli", foutcode: null, limieten: [] }) };
    const meetEen = async m => {
        f.gemeten.push(m.account);
        const g = m.account.includes("geheim"), soort = m.soort === "codex" ? "chatgpt" : "antigravity", pct = g ? 22.875 : 30;      // 77.125 left
        return { account: m.account, dienst: soort, bron: soort === "chatgpt" ? "codex-cli" : "agy-cli", foutcode: null, limieten: (soort === "chatgpt" ? ["5u", "week"] : ["gemini:5u", "gemini:week"]).map(venster => ({ venster, gebruikt_pct: pct, reset_op: new Date(Date.now() + UUR).toISOString() })) };
    };
    const secrets = { dbUrl: d.url, binId: "oud", pairingKey: KEY };
    f.oud = (tak, x) => d.zet(`profiles/oud/${tak}`, { data: encrypt(JSON.stringify(x), KEY) });
    f.oud("meta", { schema: 2 });
    f.config = { accounts: [{ id: "account7", naam: "GEHEIM", dienst: "chatgpt", profiel: "pid-a" }], cache_s: 0, backup_map: pad("backup"), inlog_app: { profielen: pad("profielen"), eenheid: `personen-proef${process.pid}`, programmas: { codex: pad("x"), antigravity: pad("x") } },
        meters: Object.entries(METERS).map(([account, wie]) => ({ account, naam: account.split("-")[1], soort: account.split("-")[0], programma: pad("x"), profielmap: pad("profielen", account), aan: true, ...(account === "codex-bram" ? {} : { account_hash: accountHash(wie) }) })) };
    f.start = async () => {
        const config = { ...f.config, ...(nieuw ? { nieuw_adres: true } : {}), ...(f.aan === undefined ? {} : { toegang: f.aan }) };
        fs.writeFileSync(pad("config.json"), JSON.stringify(config));
        const store = createStore(config, secrets, { historyFile: pad("historie.sqlite"), cacheFile: pad("cache.json"), meetEen, ...(nieuw ? { lezer: c.lezer } : {}) });
        const regel = (...a) => log.push(a.join(" "));
        const stroom = await startInlog({ config, configPath: pad("config.json"), secrets, meters: store.meters, koppelingen: store.koppelingen, bijLezen: store.bijLezen, lezer: store.lezer, vraagVerversing: store.vraagVerversing, systeem,
            log: { log: regel, error: regel }, vraag: (soort, account) => store.limieten(soort, { now: Date.now(), maxMin: 15, account, dienst: null, venster: null, binnenUren: null }) });
        return f.lopend = { store, stop: async () => { stroom?.close(); await store.close(); f.lopend = null; } };
    };
    f.herstart = async () => { await f.lopend.stop(); await f.start(); };
    f.sleutel = id => fs.readFileSync(pad("personen", `${id}.sleutel`), "utf8");
    // The side of one person: opens what is at the address of that key, and asks.
    f.persoon = (id, sleutel = f.sleutel(id)) => {
        const kluis = createKluis(sleutel), basis = `profiles/${kluis.adres}`; let n = Date.now();
        const p = { kluis, sleutel, tak: tak => { const m = d.lees(`${basis}/${tak}`); return m && kluis.open(tak, "server", m); }, meta: () => p.tak("server/meta"),
            namen: () => Object.keys(d.lees(`${basis}/server/status`) ?? {}).sort(),
            // Everything that was ever written there, opened.
            alles: () => d.puts.filter(x => x.pad.startsWith(basis) && x.inhoud).map(x => { const tak = x.pad.slice(basis.length + 1); return [tak, kluis.open(tak, "server", x.inhoud)]; }),
            vraag: (inhoud, toestel = "scherm-0001") => d.zet(`${basis}/verzoek/${toestel}`, kluis.sluit(`verzoek/${toestel}`, toestel, n = Math.max(n + 1, Date.now()), inhoud)),
            logins: async () => { const s = p.meta()?.inlogStand; return s && (await ontsleutel(sleutel, s.id, "stand", s)).logins; },
            async login(start) {
                const poging = { id: nieuwId(), lees: async () => { const a = p.meta()?.inlogAntwoord?.[poging.id]; return a && ontsleutel(sleutel, poging.id, "server", a); },
                    stap: (...namen) => tot(async () => { const a = await poging.lees(); return a && namen.includes(a.stap) && a; }, namen.join("/")) };
                p.vraag({ inlogVraag: { [poging.id]: await versleutel(sleutel, poging.id, "app", Date.now(), { type: "start", ...start }) } });
                poging.eerste = await poging.stap("inloggen", "fout");
                return poging;
            } };
        return p;
    };
    f.toegang = () => laadToegang({ config: { toegang: true }, map: dir });
    f.seintje = () => { f.c.opslag["pid-a"].lt_users.u.syncStatus.claude.lastSynced = Date.now(); f.oud("status/pid-a", { nr: Math.random() }); };
    return f;
}
const waarden = x => x !== null && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => [k, ...waarden(v)]) : [x];
async function beide(f) {
    const anna = f.persoon("anna"), bram = f.persoon("bram");
    await tot(() => anna.meta()?.meterTegels?.["meter-codex-geheim"] && anna.namen().length === 5 && bram.meta()?.meterTegels?.["meter-codex-bram"] && bram.namen().length === 4, "eerste stand");
    return { anna, bram };
}
const BRAM = ["meter-antigravity-anna", "meter-codex-bram", "pid-a", "pid-b"];

test("lek: geen enkel verborgen gegeven komt ooit bij de tweede persoon", lang, async t => {
    const f = await dienst(t);
    await f.start();
    const { anna, bram } = await beide(f), nu = Date.now();
    // Everything somebody can do, by both, also for what is not theirs.
    for (const p of [anna, bram]) p.vraag({ ververs: nu, knop: true, toestel: { label: p === anna ? "GEHEIM pc" : "Telefoon" }, instellingen: { labels: { "pid-a|chatgpt": p === anna ? "GEHEIM naam" : "zelf" }, updatedAt: nu },
        archief: { "pid-a": nu, "pid-b": nu, "pid-geheim": nu, "meter-codex-geheim": nu } });
    await tot(() => anna.meta().meterAntwoordAt === nu && bram.meta().meterAntwoordAt === nu && bram.tak("archief/pid-b") && anna.tak("archief/pid-a"), "antwoord", 15000);
    await tot(() => anna.tak("server/status/meter-codex-geheim").syncStatus.chatgpt.pctRemaining5h === 77.1, "verborgen meter gemeten");
    for (const start of [{ account: "codex-geheim" }, { account: "bestaat-niet" }, { soort: "codex", naam: "geheim" }, { soort: "codex", naam: "nieuw" }, { soort: "x" }, { account: 5 }, {}]) assert.deepEqual((await bram.login(start)).eerste, { stap: "fout", fout: "onbekend" }, JSON.stringify(start));
    f.seintje(); await slaap(300);

    const alles = bram.alles(), { is } = f.c.g;
    assert.ok(alles.length > 10 && alles.every(([, x]) => x), "everything opens with the key of Bram");
    for (const [tak, x] of alles) for (const w of [tak, ...waarden(x)]) assert.ok(!is(w) && !String(w).includes("77.1"), `${tak}: ${w}`);
    for (const [, s] of alles.filter(([tak]) => tak.startsWith("server/status/pid-"))) assert.deepEqual(Object.keys(s.syncStatus), ["claude"]);
    // The logins in it are sealed once more.
    assert.deepEqual((await bram.logins()).map(l => l.account), ["codex-bram"]);
    assert.deepEqual([bram.namen(), bram.meta().profielen.toSorted(), Object.keys(bram.meta().meterTegels).sort()], [BRAM, BRAM, BRAM.slice(0, 2)], "names and how many there are");
    assert.equal(bram.tak("server/status/pid-a").lastSeen, bram.tak("server/status/pid-a").syncStatus.claude.lastSynced);
    for (const [tak, s] of alles.filter(([tak]) => tak.startsWith("server/status/"))) assert.deepEqual([s.appVersion, s.pcOnline, /^(Anna|Bram)$/.test(s.label)], [undefined, undefined, true], tak);
    assert.deepEqual([Object.values(bram.meta().clients).map(c => c.label), bram.meta().dashboardConfig.labels], [["Telefoon"], { "pid-a|chatgpt": "zelf" }], "own devices and settings");
    assert.deepEqual(alles.filter(([tak]) => tak.startsWith("archief")).map(([tak]) => tak), ["archief/pid-b"]);
    // The proof of the proof: with Anna the same marks are there.
    assert.ok(new Set(anna.alles().flatMap(([, x]) => waarden(x)).filter(is)).size > 60);
    // Two addresses that share nothing; neither key opens the other, and nothing of it is in the log.
    assert.notEqual(anna.kluis.adres, bram.kluis.adres);
    for (const [tak, m] of [["server/meta", f.d.lees(`profiles/${anna.kluis.adres}/server/meta`)]]) assert.equal(bram.kluis.open(tak, "server", m), null);
    for (const p of [anna, bram]) for (const geheim of [p.sleutel, p.kluis.adres]) assert.ok(!f.log.join("\n").includes(geheim));
});

test("de beheerder ziet alles wat het gedeelde adres geeft, op gewiste vrije tekst na", lang, async t => {
    const f = await dienst(t);
    await f.start();
    const { anna } = await beide(f), gedeeld = f.persoon("x", Buffer.alloc(32, 7).toString("base64url"));
    await tot(() => gedeeld.meta()?.meterTegels && anna.namen().every(n => gedeeld.tak(`server/status/${n}`)), "gedeeld");
    const zonder = ({ syncStatus: { ended, ...sync }, ...s }, diensten) => ({ ...s, ended: ended && Object.fromEntries(Object.entries(ended).filter(([d]) => diensten.includes(d))),
        sync: Object.fromEntries(diensten.filter(d => sync[d]).map(d => { const { summary, ...rest } = sync[d]; return [d, rest]; })) });
    for (const [plek, diensten] of [["pid-a", ["claude", "chatgpt", "codex", "gemini"]], ["meter-codex-geheim", ["chatgpt"]], ["meter-codex-bram", ["chatgpt"]], ["meter-antigravity-anna", ["antigravity"]]])
        assert.deepEqual(zonder(anna.tak(`server/status/${plek}`), diensten), zonder(gedeeld.tak(`server/status/${plek}`), diensten), plek);
    const a = anna.tak("server/status/pid-a");
    assert.deepEqual([a.syncStatus.claude.account, a.appVersion, a.label, a.syncStatus.zai], ["login@example.invalid", "0.49.0", "anna", undefined]);
    assert.equal(anna.tak("server/status/pid-b").syncStatus.claude.account, "login@example.invalid");
    assert.deepEqual(anna.meta().meterTegels, gedeeld.meta().meterTegels);
    assert.equal(anna.meta().meterKnop, true);
});

test("verversen meet alleen wat die persoon ziet", lang, async t => {
    const f = await dienst(t);
    await f.start();
    const { anna, bram } = await beide(f), nu = Date.now();
    bram.vraag({ ververs: nu });
    await tot(() => f.c.gemeten.length === 2, "Chromes");
    assert.deepEqual([f.c.gemeten.toSorted(), f.gemeten], [["pid-a/claude/1", "pid-b/claude/1"], []], "opening the app asks the Chromes, never the meters");
    bram.vraag({ ververs: nu + 1, knop: true });
    await tot(() => bram.meta().meterAntwoordAt === nu + 1, "meters");
    assert.deepEqual([f.gemeten.toSorted(), f.c.gemeten.length], [["antigravity-anna", "codex-bram"], 2], "and no second time within ten seconds");
    anna.vraag({ ververs: nu + 2, knop: true });
    await tot(() => anna.meta().meterAntwoordAt === nu + 2, "anna");
    assert.ok(f.gemeten.includes("codex-geheim") && f.c.gemeten.includes("pid-a/chatgpt/1") && !f.c.gemeten.some(m => m.includes("pid-geheim") || m.includes("zai") || m.includes("codex")));
    assert.equal(bram.meta().meterAntwoordAt, nu + 1);
});

test("inloggen: alleen de eigenaar, bij de start en bij het overnemen", lang, async t => {
    const f = await dienst(t), hash = a => JSON.parse(fs.readFileSync(f.pad("config.json"), "utf8")).meters.find(m => m.account === a).account_hash;
    await f.start();
    const { anna, bram } = await beide(f);
    // Visible for both, each of one owner. Being the admin gives no right.
    assert.deepEqual([(await bram.login({ account: "antigravity-anna" })).eerste.fout, (await anna.login({ account: "codex-bram" })).eerste.fout, f.starts], ["onbekend", "onbekend", []]);
    // The owner changes while the login runs.
    f.wie = "bram@example.invalid";
    const a = await bram.login({ account: "codex-bram" });
    assert.equal(a.eerste.code, "AAAA-BBBBB");
    assert.ok(!JSON.stringify(anna.meta()).includes(a.id), "an attempt is only at the address it came from");
    f.toegang().wijzig(d => { d.accounts.find(x => x.id === "b-codex").eigenaar = "anna"; });
    f.draai();
    assert.deepEqual([(await a.stap("gelukt", "fout")).fout, hash("codex-bram")], ["onbekend", undefined]);
    f.toegang().wijzig(d => { d.accounts.find(x => x.id === "b-codex").eigenaar = "bram"; });
    // The same login as a hidden account: nothing tells that it is there.
    f.wie = "geheim@example.invalid";
    const b = await bram.login({ account: "codex-bram" });
    f.draai();
    assert.deepEqual([await b.stap("gelukt", "fout"), hash("codex-bram")], [{ stap: "fout", fout: "onbekend" }, undefined]);
    f.wie = "bram@example.invalid";
    const c = await bram.login({ account: "codex-bram" });
    f.draai();
    await c.stap("gelukt");
    assert.equal(hash("codex-bram"), accountHash("bram@example.invalid"));
    assert.deepEqual((await anna.logins()).map(l => l.account).sort(), ["antigravity-anna", "codex-geheim"]);
});

test("rechten gelden bij de eerstvolgende verzending, ook na een herstart; kapot is stil", lang, async t => {
    const f = await dienst(t);
    await f.start();
    const { anna, bram } = await beide(f), puts = p => f.d.puts.filter(x => x.pad.startsWith(`profiles/${p.kluis.adres}`)).length;
    f.toegang().wijzig(d => { d.groepen[1].accounts = ["b-claude"]; });
    f.seintje();
    await tot(() => bram.namen().join() === "pid-b" && bram.meta().profielen.join() === "pid-b", "uit de groep");
    assert.deepEqual([bram.meta().meterTegels, bram.meta().meterKnop], [undefined, undefined]);
    // The history goes as soon as not everything in that Chrome is of this person, also when the Chrome itself stays visible.
    bram.vraag({ archief: { "pid-b": Date.now() } });
    await tot(() => bram.tak("archief/pid-b"), "archief");
    f.toegang().wijzig(d => { d.accounts.find(a => a.id === "b-claude").eigenaar = "anna"; });
    f.seintje();
    await tot(() => !bram.tak("archief/pid-b") && bram.namen().join() === "pid-b", "archief weg");
    // Broken: nothing goes out and nothing goes away, for everybody.
    const goed = fs.readFileSync(f.pad("toegang.json"), "utf8");
    fs.writeFileSync(f.pad("toegang.json"), "{");
    await slaap(200);
    const voor = [puts(anna), puts(bram)];
    f.seintje(); bram.vraag({ toestel: { label: "x" } }); await slaap(500);
    assert.deepEqual([puts(anna), puts(bram)], voor);
    await f.herstart(); f.seintje(); await slaap(500);
    assert.deepEqual([puts(anna), puts(bram), f.log.filter(r => r.includes("toegang: dicht")).length], [...voor, 2], "one line per start");
    fs.writeFileSync(f.pad("toegang.json"), goed);
    f.seintje();
    await tot(() => puts(anna) > voor[0], "hersteld");
    // No longer in the rules, while the service is off: the address is emptied at the start and a request does nothing.
    await f.lopend.stop();
    f.toegang().wijzig(d => { d.personen = [d.personen[0]]; d.groepen[1].leden = ["anna"]; for (const a of d.accounts) a.eigenaar = "anna"; });
    await f.start();
    await tot(() => !bram.namen().length && !bram.tak("archief/pid-b") && JSON.stringify(bram.meta()) === '{"schema":2,"profielen":[]}', "leeg");
    f.c.gemeten.length = 0;
    bram.vraag({ ververs: Date.now(), knop: true, toestel: { label: "y" } }); await slaap(300);
    assert.deepEqual([bram.meta(), f.c.gemeten], [{ schema: 2, profielen: [] }, []]);
});

test("ingetrokken terwijl er al iets klaarstond: dat gaat niet meer weg", lang, async t => {
    const f = await dienst(t);
    await f.start();
    const { bram } = await beide(f);
    // While a Chrome reads its history for Bram, and while a round of Bram is under way.
    const echt = f.c.lezer.archief; let door;
    f.c.lezer.archief = async pid => { const x = await echt(pid); await new Promise(r => { door = r; }); return x; };
    bram.vraag({ archief: { "pid-b": Date.now() } });
    await tot(() => door, "archief");
    let eerste = true; const zet = f.d.zet;
    f.d.zet = (pad, x) => {
        zet(pad, x);
        if (eerste && pad === `profiles/${bram.kluis.adres}/server/status/pid-a`) { eerste = false; f.toegang().wijzig(d => { d.groepen[1].leden = ["anna"]; }); }
    };
    f.c.opslag["pid-b"].lt_users.u.syncStatus.claude.pctRemaining5h = 13;
    await f.c.lezer.lees(["pid-b"]); f.seintje();
    await tot(() => !eerste, "ingetrokken"); door();
    await tot(() => !bram.namen().length, "leeg");
    const na = bram.alles(), laatste = na.findLastIndex(([tak]) => tak === "server/status/pid-a");
    assert.ok(!na.slice(laatste + 1).some(([tak]) => tak.startsWith("server/status/") || tak.startsWith("archief/")));
});

test("regels die kapot gaan tijdens het wissen: daarna gaat er niets meer weg", lang, async t => {
    const f = await dienst(t);
    await f.start();
    const { bram } = await beide(f), goed = fs.readFileSync(f.pad("toegang.json"), "utf8"), zet = f.d.zet; let weg = 0;
    f.d.zet = (pad, x) => {
        zet(pad, x);
        if (x === null && pad.startsWith(`profiles/${bram.kluis.adres}/server/status/`) && !weg++) fs.writeFileSync(f.pad("toegang.json"), "{");
    };
    f.toegang().wijzig(d => { d.groepen[1].leden = ["anna"]; });
    f.seintje();
    await tot(() => weg, "eerste gewist"); await slaap(400);
    assert.deepEqual([weg, bram.namen().length], [1, BRAM.length - 1]);
    fs.writeFileSync(f.pad("toegang.json"), goed.replace(/"nummer": \d+/, '"nummer": 9').replace(/("naam": "Samen",\s*"leden": \[\s*"anna"),\s*"bram"/, "$1"));
    f.seintje();
    await tot(() => !bram.namen().length, "na herstel verder");
});

test("sleutels blijven gelijk na een herstart, staan alleen in hun map en een kapotte raakt de anderen niet", lang, async t => {
    const f = await dienst(t);
    await f.start();
    const { anna, bram } = await beide(f);
    assert.deepEqual(fs.readdirSync(f.pad("personen")).filter(n => n.endsWith(".sleutel")), ["anna.sleutel", "bram.sleutel"]);
    assert.notEqual(anna.sleutel, bram.sleutel);
    if (process.platform !== "win32") assert.deepEqual([f.pad("personen"), f.pad("personen", "anna.sleutel"), f.pad("personen", "anna.json")].map(p => fs.statSync(p).mode & 0o777), [0o700, 0o600, 0o600]);
    await f.lopend.stop();
    fs.writeFileSync(f.pad("personen", "bram.json"), "{");
    const voor = [anna, bram].map(p => f.d.lees(`profiles/${p.kluis.adres}/server/meta`).n);
    await f.start();
    await tot(() => f.d.lees(`profiles/${anna.kluis.adres}/server/meta`).n > voor[0], "anna gaat door");
    assert.deepEqual([f.sleutel("anna"), f.sleutel("bram"), f.d.lees(`profiles/${bram.kluis.adres}/server/meta`).n], [anna.sleutel, bram.sleutel, voor[1]]);
});

test("uit: geen map, geen adres, geen stroom en precies dezelfde berichten", lang, async t => {
    for (const aan of [undefined, false]) {
        const f = Object.assign(await dienst(t), { aan }), gedeeld = f.persoon("x", Buffer.alloc(32, 7).toString("base64url"));
        await f.start();
        await tot(() => gedeeld.meta()?.meterTegels && f.d.stromen.size >= 3, "gedeeld");
        gedeeld.vraag({ ververs: Date.now(), knop: true });
        await tot(() => gedeeld.meta().meterAntwoordAt, "knop");
        assert.deepEqual([Object.keys(f.d.boom.profiles).sort(), f.d.stromen.size, fs.existsSync(f.pad("personen")), fs.existsSync(f.pad("tegels-personen.json")), f.c.gemeten], [["oud", gedeeld.kluis.adres].sort(), 3, false, false, []]);
        assert.deepEqual(gedeeld.meta().profielen.length, 6);
        await f.lopend.stop();
    }
    // Without nieuw_adres: one line, and nothing for persons.
    const f = await dienst(t, { nieuw: false });
    await f.start(); await slaap(200);
    assert.deepEqual([Object.keys(f.d.boom.profiles), fs.existsSync(f.pad("personen")), f.log.filter(r => r.includes("nieuw_adres")).length], [["oud"], false, 1]);
});

test("aan zonder toegang.json, of met een onduidelijke schakelaar: niemand krijgt iets", lang, async t => {
    const f = await dienst(t, { toegang: null }), gedeeld = f.persoon("x", Buffer.alloc(32, 7).toString("base64url"));
    await f.start();
    await tot(() => gedeeld.meta(), "gedeeld");
    assert.deepEqual([fs.readdirSync(f.pad("personen")), Object.keys(f.d.boom.profiles).length], [[], 2]);
    await f.lopend.stop();
    maakToegang(f.dir, structuredClone(TOEGANG)); f.aan = "ja";
    await f.start(); await slaap(300);
    assert.deepEqual([fs.readdirSync(f.pad("personen")), Object.keys(f.d.boom.profiles).length], [[], 2]);
});
