// The whole service with made-up names, keys, database, Chromes and login programs, for the tests of an address per person.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createChromeLezer } from "../chrome-lezen.mjs";
import { nieuwId, ontsleutel, versleutel } from "../inlog-geheim.mjs";
import { startInlog } from "../inlog.mjs";
import { createKluis } from "../kluis.mjs";
import { accountHash } from "../meters.mjs";
import { createStore, encrypt } from "../server.mjs";
import { laadToegang, maakToegang } from "../toegang.mjs";
import { database } from "./nep-database.mjs";

const KEY = "LT-PROEF1"; export const MIN = 60000, UUR = 60 * MIN, lang = { timeout: 30000 };
export const slaap = ms => new Promise(r => setTimeout(r, ms));
export async function tot(fn, wat, ms = 8000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("duurt te lang: " + wat); await slaap(10); } }

// Anna is the admin. Bram is only in "samen". Everything else of Anna, and all of Dirk, is hidden from him.
export const CHROMES = [{ naam: "anna", pid: "pid-a", debugpoort: 1 }, { naam: "bram", pid: "pid-b", debugpoort: 2 }, { naam: "geheimdirk", pid: "pid-geheim", debugpoort: 3 }];
export const TOEGANG = {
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
export function merken() {
    let nr = 0; const geheim = Date.now() - 90 * UUR;
    return { tekst: () => `GEHEIM ${++nr}`, pct: () => Number((77 + ++nr / 1000).toFixed(3)), tijd: () => geheim + ++nr, geheim,
        is: x => typeof x === "string" ? /geheim/i.test(x) : typeof x === "number" && ((x >= 77 && x < 78) || (x >= geheim && x < geheim + 10000)) };
}
export const stand = (g, extra = {}) => ({ pctRemaining5h: g.pct(), pctRemainingWeekly: g.pct(), pctRemaining: g.pct(), pctRemainingMonthly: g.pct(), lastSynced: g.tijd(), reset5hAbsoluteTs: g.tijd(), resetWeeklyAbsoluteTs: g.tijd(),
    resetMonthlyAbsoluteTs: g.tijd(), resetSession: g.tekst(), resetWeekly: g.tekst(), tokensUsed: g.tijd(), messagesUsed: g.tijd(), plan: g.tekst(), account: `${g.tekst()}@example.invalid`, limitReached: false, source: "api",
    resetCredits: { count: g.tijd(), items: [{ title: g.tekst(), expiresAt: g.tijd() }] }, ...extra });
export const dagen = g => [{ date: "2026-12-30", models: { [`geheim-${g.tijd()}`]: g.tijd() } }];
export const gpt = g => stand(g, { modelUsage: { days: dagen(g), units: g.tekst(), checkedAt: g.tijd() }, modelUsageLog: { days: dagen(g), hours: [{ t: "2026-12-30T10:00:00Z", models: { geheim: g.tijd() } }], units: "tokens", source: "codex-log", account: "account7", checkedAt: g.tijd() },
    modelUsageLimitRises: [{ from: g.tijd(), to: g.tijd(), week: g.pct() }] });

export function chromes() {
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

export const METERS = { "codex-geheim": "geheim@example.invalid", "codex-bram": "bram@example.invalid", "antigravity-anna": "anna@example.invalid" };
export async function dienst(t, { toegang = TOEGANG, nieuw = true } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "personen-")); let f = null;
    // Before the database goes away, otherwise the service keeps trying to reach it.
    t.after(async () => { await f?.lopend?.stop(); await slaap(100); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    const d = await database(t), c = chromes(), log = [], pad = (...n) => path.join(dir, ...n);
    fs.mkdirSync(pad("profielen"));
    fs.writeFileSync(pad("inlog-sleutel"), Buffer.alloc(32, 7).toString("base64url"));
    if (toegang) maakToegang(dir, structuredClone(toegang));
    f = { dir, d, c, log, pad, gemeten: [], starts: [], wie: null, aan: true, lopend: null, draai: null, gestopt: 0, extra: {} };
    // The login program: shows a link, and ends when the test says so.
    const systeem = { stopEenheden: async () => { f.gestopt++; }, opSchijf() {}, async draai(meter, args, { gesprek }) {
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
        const config = { ...f.config, ...f.extra, ...(nieuw ? { nieuw_adres: true } : {}), ...(f.aan === undefined ? {} : { toegang: f.aan }) };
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
export const waarden = x => x !== null && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => [k, ...waarden(v)]) : [x];
export async function beide(f) {
    const anna = f.persoon("anna"), bram = f.persoon("bram");
    await tot(() => anna.meta()?.meterTegels?.["meter-codex-geheim"] && anna.namen().length === 5 && bram.meta()?.meterTegels?.["meter-codex-bram"] && bram.namen().length === 4, "eerste stand");
    return { anna, bram };
}
export const BRAM = ["meter-antigravity-anna", "meter-codex-bram", "pid-a", "pid-b"];
