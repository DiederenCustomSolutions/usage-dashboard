// Usage service for AI agents: reads plus append-only central ingestion.
// GET /v1/usage uses a read token; POST /v1/inname uses a token per pc.
// Which account an agent takes is decided
// on the agents side (agents-infra), not here. Reads the same encrypted
// status nodes the dashboard reads. Only POST /v1/meting measures itself (meters.mjs). A request is the trigger:
// stale data asks the measuring Chromes for a refresh (like the dashboard's refresh
// button) and the answer comes from cache right away. No timers.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { pcVoorToken } from "./inname-token.mjs";
import { utcTijd } from "./utc-tijd.mjs";
import { createMeters } from "./meters.mjs";
import { BRONNEN, leesBronnen, meterCijfers } from "./bronnen.mjs";
import { createChromeLezer } from "./chrome-lezen.mjs";
import { leesNietInAbonnement, trendPeriode, verloopOk } from "./stand.mjs";

const HOME = os.homedir();
const DEFAULT_BACKUP_MAP = path.join(HOME, ".local", "share", "usage-api", "backup");
export const DEFAULT_CONFIG_PATH = process.env.USAGE_API_CONFIG || path.join(HOME, ".config", "usage-api", "config.json");

// Same XOR + base64 scheme as CryptoSync in app.js / background.js.
export function decrypt(base64Str, key) {
    const data = Buffer.from(base64Str, "base64"), k = Buffer.from(key, "utf8");
    for (let i = 0; i < data.length; i++) data[i] ^= k[i % k.length];
    return data.toString("utf8");
}
export function encrypt(text, key) {
    const data = Buffer.from(text, "utf8"), k = Buffer.from(key, "utf8");
    for (let i = 0; i < data.length; i++) data[i] ^= k[i % k.length];
    return data.toString("base64");
}

const iso = (ms) => (typeof ms === "number" && ms > 0 ? new Date(ms).toISOString() : null);
const used = (remaining) => (typeof remaining === "number" ? Math.max(0, Math.min(100, Math.round(100 - remaining))) : null);

// One account from the decrypted profile status. Field names follow syncStatus as the
// extension writes it (claude: pctRemaining = session; chatgpt: pctRemaining5h).
export function buildAccount(def, profile, { now, readOk, staleMin }) {
    const sync = (profile && profile.syncStatus && profile.syncStatus[def.dienst]) || null;
    const base = { id: def.id, naam: def.naam, eigenaar: def.eigenaar, dienst: def.dienst, abonnement: def.abonnement };
    if (!sync) return { ...base, vijf_uur: null, week: null, bron: null, laatst_gezien: null, betrouwbaar: false };
    const five = def.dienst === "claude"
        ? { pct: sync.pctRemaining, reset: sync.resetSessionAbsoluteTs }
        : { pct: sync.pctRemaining5h, reset: sync.reset5hAbsoluteTs };
    const seen = sync.lastSynced || 0;
    return {
        ...base,
        vijf_uur: used(five.pct) === null ? null : { gebruikt_pct: used(five.pct), reset: iso(five.reset) },
        week: used(sync.pctRemainingWeekly) === null ? null : { gebruikt_pct: used(sync.pctRemainingWeekly), reset: iso(sync.resetWeeklyAbsoluteTs) },
        bron: sync.source === "api" ? "api" : (sync.estimated ? "schatting" : "scraped"),
        laatst_gezien: iso(seen),
        betrouwbaar: !!readOk && seen > 0 && now - seen <= staleMin * 60000
    };
}

export function buildUsage(profiles, config, { now = Date.now(), readOk = true, readAt = now } = {}) {
    const staleMin = config.betrouwbaar_max_min ?? 15;
    return {
        gemeten_op: iso(readAt),
        accounts: config.accounts.map(def => buildAccount(def, (profiles || {})[def.profiel], { now, readOk, staleMin }))
    };
}

// ---------------------------------------------------------------------------
// An account whose meter leads, in the same form. quota: its answer of /v1/quota. onbetrouwbaar_omdat is extra: nothing
// else fills in here, so an unreliable figure says why.
export function buildMeterAccount(def, quota, { now, staleMin }) {
    const { vensters, op, bron, reden } = meterCijfers(quota, { now, maxMin: staleMin });
    const venster = (...namen) => {
        const v = namen.map(naam => vensters[naam]).find(Boolean);
        return v ? { gebruikt_pct: used(100 - v.pct), reset: v.reset } : null;
    };
    return {
        id: def.id, naam: def.naam, eigenaar: def.eigenaar, dienst: def.dienst, abonnement: def.abonnement,
        vijf_uur: venster("5u", "gemini:5u"), week: venster("week", "gemini:week"),
        bron, laatst_gezien: op, betrouwbaar: reden === null, onbetrouwbaar_omdat: reden
    };
}

// ---------------------------------------------------------------------------
// Data access: one GET of the status collection, short timeout, cached on disk.

// SQLite is synchronous: keep all disk access off the HTTP thread. Messages are
// processed in order, so a history query also waits for previously queued writes.
function createHistory(historyFile, config, backupMap, koppelingen) {
    const unavailable = () => ({ metingen: [], fout: "geen historie" });
    let worker = null, disabled = !historyFile, nextId = 0;
    let stopping = Promise.resolve();
    const pending = new Map();
    const { zonder, fouten } = leesNietInAbonnement(config.accounts, Date.now());
    for (const fout of fouten) console.error(`usage-api: config: ${fout}`);
    function fail(error) {
        if (disabled) return;
        disabled = true;
        console.error(`usage-api: geen historie: ${String(error?.message || error).replace(/[\r\n]+/g, " ")}`);
        for (const resolve of pending.values()) resolve(unavailable());
        pending.clear();
        if (worker) { stopping = worker.terminate().catch(() => {}); worker = null; }
    }
    function start() {
        if (disabled) return false;
        if (worker) return true;
        try {
            worker = new Worker(new URL("./historie-worker.mjs", import.meta.url), {
                workerData: { bestand: historyFile, backupMap: backupMap ?? config.backup_map, accounts: config.accounts, zonder, koppelingen }, stderr: true
            });
            // Failures are reported explicitly; do not forward experimental
            // SQLite warnings or duplicate worker diagnostics to stderr.
            worker.stderr.resume();
            worker.on("message", message => {
                if (message.waarschuwing) { console.error(message.waarschuwing); return; }
                if (message.fout) return fail(message.fout);
                pending.get(message.id)?.(message.result);
                pending.delete(message.id);
                if (!pending.size) worker?.unref();
            });
            worker.on("error", fail);
            worker.on("exit", () => fail("historieworker gestopt"));
            worker.unref();
            return true;
        } catch (error) { fail(error); return false; }
    }
    function request(message) {
        if (!start()) return Promise.resolve(unavailable());
        return new Promise(resolve => {
            const id = ++nextId;
            pending.set(id, resolve);
            try { worker.ref(); worker.postMessage({ ...message, id }); }
            catch (error) { fail(error); }
        });
    }
    start();
    return {
        record({ profiles, readAt }) {
            if (!start()) return;
            try {
                const rows = config.accounts.map(def => {
                    const account = buildAccount(def, profiles[def.profiel], { now: readAt, readOk: true, staleMin: config.betrouwbaar_max_min ?? 15 });
                    const credits = def.dienst === "chatgpt" ? profiles[def.profiel]?.syncStatus?.chatgpt?.resetCredits : null;
                    return {
                        gelezen_op: iso(readAt), account: def.id, dienst: def.dienst,
                        laatst_gezien: account.laatst_gezien,
                        vijf_uur_pct: account.vijf_uur?.gebruikt_pct ?? null,
                        vijf_uur_reset: account.vijf_uur?.reset ?? null,
                        week_pct: account.week?.gebruikt_pct ?? null,
                        week_reset: account.week?.reset ?? null, bron: account.bron,
                        reset_tegoeden: Number.isInteger(credits?.count) ? credits.count : null,
                        reset_tegoeden_json: Array.isArray(credits?.items) ? JSON.stringify(credits.items) : null
                    };
                }).filter(row => row.laatst_gezien);
                // Subscription ended (402 in the extension); null again once it is measured without that mark.
                const beeindigd = config.accounts.filter(def => profiles[def.profiel]?.syncStatus)
                    .map(def => ({ id: def.id, op: iso(profiles[def.profiel].syncStatus.ended?.[def.dienst]) }));
                worker.postMessage({ type: "bewaar", rows, beeindigd });
            } catch (error) { fail(error); }
        },
        verloop: (options = {}) => request({ type: "verloop", ...options }),
        verbruik: (options) => request({ type: "verbruik", ...options }),
        klussen: (options = {}) => request({ type: "klussen", ...options }),
        limieten: (soort, opties) => request({ type: "limieten", soort, opties }),
        inname: (options) => request({ type: "inname", ...options }),
        meterstand: (pc) => request({ type: "meterstand", pc }),
        async close() {
            if (!worker || disabled) { await stopping; return; }
            await request({ type: "close" });
            disabled = true;
            const closing = worker;
            worker = null;
            if (closing) stopping = closing.terminate().catch(() => {});
            await stopping;
        }
    };
}

export function createStore(config, secrets, { fetchImpl = fetch, cacheFile, historyFile, backupMap, clock, meetEen,
    lezer = config.nieuw_adres === true ? createChromeLezer() : null } = {}) {
    const db = secrets.dbUrl.replace(/\/$/, "");
    const url = sub => `${db}/profiles/${secrets.binId}/${sub}.json`;
    let cache = null; // { profiles, readAt }
    let cacheWriteFailed = false;
    let lastRefreshAsk = 0;
    const { lijst: koppelingen, fouten } = leesBronnen(config);
    for (const fout of fouten) console.error(`usage-api: config: ${fout}`);
    const opMeter = koppelingen.filter(k => k.bron === "meter");
    const viaChrome = config.accounts.filter(def => !opMeter.some(k => k.account === def.id));
    const history = createHistory(historyFile, config, backupMap, koppelingen);
    const meters = createMeters(config.meters, history, { clock, meetEen });
    if (cacheFile) { try { cache = JSON.parse(fs.readFileSync(cacheFile, "utf8")); } catch (e) { cache = null; } }

    async function getJson(u, timeoutMs, headers = {}) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const r = await fetchImpl(u, { signal: ctrl.signal, headers, cache: "no-store" });
            if (!r.ok) throw new Error("http " + r.status);
            return { body: await r.json(), etag: r.headers.get("etag") };
        } finally { clearTimeout(t); }
    }

    let gelezen = null;           // inlog.mjs: which names are in the status, after every read
    async function readProfiles() {
        const { body } = await getJson(url("status"), config.leestijd_ms ?? 1500);
        gelezen?.(Object.keys(body || {}));
        const profiles = {};
        for (const [pid, node] of Object.entries(body || {})) {
            if (node && node.data) { try { profiles[pid] = JSON.parse(decrypt(node.data, secrets.pairingKey)); } catch (e) { /* unreadable node */ } }
        }
        if (!Object.keys(profiles).length) throw new Error("no readable profiles");
        return profiles;
    }

    async function readAndStore(now) {
        const profiles = await readProfiles();
        bewaar(profiles, now ?? Date.now());
        return profiles;
    }
    function bewaar(profiles, readAt) {
        cache = { profiles, readAt };
        history.record(cache);
        if (cacheFile) {
            try {
                fs.writeFileSync(cacheFile, JSON.stringify(cache), { mode: 0o600 });
                cacheWriteFailed = false;
            } catch (error) {
                if (!cacheWriteFailed) console.error(`usage-api: cache schrijven mislukt (${error.code || "onbekend"})`);
                cacheWriteFailed = true;
            }
        }
    }
    // nieuw_adres: straight from the measuring Chromes, never from the old address. Their last state is kept in one place,
    // chrome-lezen.mjs, so the API can never be behind the screens, whoever read it.
    const wachters = new Set();   // ?ververs=1, waiting for a new figure
    if (lezer) {
        try { lezer.begin(cache?.profiles); } catch { /* the list of profiles cannot be read: every question says so */ }
        lezer.bijStand(() => { bewaar(lezer.standen(), lezer.gelezenOp()); for (const fn of wachters) fn(); });
    }
    async function leesChromes() {
        try {
            const profiles = await lezer.lees();
            cache = Object.keys(profiles).length ? { profiles, readAt: lezer.gelezenOp() || cache?.readAt || Date.now() } : null;
            return lezer.bereikt();
        } catch (e) { return false; }
    }

    // Same request the dashboard's refresh button makes: meta.refreshRequested(At).
    // Only when meta decrypts to a real object, so a wrong key can never wipe it.
    async function askRefresh(now, minS = config.ververs_vraag_min_s ?? 120) {
        if (now - lastRefreshAsk < minS * 1000) return;
        lastRefreshAsk = now;
        try {
            const { body, etag } = await getJson(url("meta"), 3000, { "X-Firebase-ETag": "true" });
            if (!body || !body.data) return;
            const meta = JSON.parse(decrypt(body.data, secrets.pairingKey));
            if (!meta || typeof meta !== "object" || !Object.keys(meta).length) return;
            meta.refreshRequested = true; meta.refreshRequestedAt = now;
            await fetchImpl(url("meta"), {
                method: "PUT", headers: { "Content-Type": "application/json", ...(etag ? { "if-match": etag } : {}) },
                body: JSON.stringify({ data: encrypt(JSON.stringify(meta), secrets.pairingKey) })
            });
        } catch (e) { /* the next request asks again */ }
    }

    const measurementsOf = profiles => viaChrome.map(def =>
        profiles[def.profiel]?.syncStatus?.[def.dienst]?.lastSynced || 0);

    // ?ververs=1 (een knop, zoals Ververs in de werklijst): nu meten en kort wachten op de nieuwe meting.
    // Alleen op die aanvraag; geen timer. Begrensd: hooguit ververs_wacht_s, lezen elke ververs_lees_ms.
    // With nieuw_adres the signal that a Chrome wrote something ends the wait; only at the end one look without it.
    async function freshChromes(now) {
        await lezer.lees();
        const before = measurementsOf(lezer.standen());
        const newer = () => measurementsOf(lezer.standen()).some((timestamp, index) => timestamp > before[index]);
        await new Promise(klaar => {
            const stop = () => { clearTimeout(timer); wachters.delete(kijk); klaar(); }, kijk = () => { if (newer()) stop(); };
            const timer = setTimeout(stop, (config.ververs_wacht_s ?? 15) * 1000);
            wachters.add(kijk);
            askRefresh(now, config.ververs_knop_min_s ?? 10);
        });
        if (!newer()) await lezer.lees();
        return newer();
    }
    async function fresh(now) {
        if (lezer) return freshChromes(now).catch(() => false);
        let before;
        try {
            before = measurementsOf(await readAndStore());
        } catch (e) { return false; }
        await askRefresh(now, config.ververs_knop_min_s ?? 10);
        const until = Date.now() + (config.ververs_wacht_s ?? 15) * 1000;
        while (Date.now() < until) {
            await new Promise(r => setTimeout(r, config.ververs_lees_ms ?? 1500));
            try {
                const measurements = measurementsOf(await readAndStore());
                if (measurements.some((timestamp, index) => timestamp > before[index])) return true;
            } catch (e) { /* volgende ronde */ }
        }
        return false;
    }

    // The same button for the accounts on their meter: only those are measured, within the limits of meters.mjs. What takes
    // longer than the wait goes on and is there at the next question.
    let laatsteMeting = -Infinity;
    async function meetNu() {
        // A failed measurement has no five minutes: the same limit as the button in the app.
        const nu = (clock ?? Date.now)();
        if (nu - laatsteMeting < 120000) return false;
        laatsteMeting = nu;
        const wacht = new Promise(r => setTimeout(r, (config.ververs_wacht_s ?? 15) * 1000, null).unref());
        const uit = (await Promise.race([meters.meet(opMeter.map(k => k.meter)), wacht]))?.meters;
        return !!uit && uit.length === opMeter.length && uit.every(m => m.uitkomst !== "mislukt") && uit.some(m => m.uitkomst === "gemeten");
    }
    async function ververs1(now) {
        const wegen = [...(viaChrome.length || !opMeter.length ? [fresh(now)] : []), ...(opMeter.length ? [meetNu()] : [])];
        return (await Promise.all(wegen)).every(Boolean);
    }

    async function usage(now = Date.now(), { ververs = false } = {}) {
        const begonnen = Date.now();
        let readOk = true, ververst = null;
        if (ververs) { ververst = await ververs1(now); }
        if (lezer) { readOk = await leesChromes(); }     // no time of its own: the limit is in chrome-lezen.mjs
        else if (!ververs && (!cache || now - cache.readAt > (config.cache_s ?? 20) * 1000)) {
            try {
                await readAndStore(now);
            } catch (e) { readOk = false; }
        }
        const result = buildUsage(cache ? cache.profiles : {}, config, { now, readOk, readAt: cache ? cache.readAt : now });
        if (!readOk && (viaChrome.length || !opMeter.length)) result.fout = `${lezer ? "meet-Chromes" : "database"} niet bereikbaar; ${cache ? "laatste bekende waarden" : "nog geen waarden"}`;
        if (ververst !== null) result.ververst = ververst;
        const chromeStand = result.accounts.filter(a => viaChrome.some(def => def.id === a.id));
        for (const { account } of opMeter) {
            const i = result.accounts.findIndex(a => a.id === account), nu = now + Date.now() - begonnen;
            const quota = await history.limieten("quota", { now: nu, maxMin: config.betrouwbaar_max_min ?? 15, account, dienst: null, venster: null });
            result.accounts[i] = buildMeterAccount(config.accounts[i], quota.accounts?.[0], { now: nu, staleMin: config.betrouwbaar_max_min ?? 15 });
        }
        const newest = Math.max(0, ...chromeStand.map(a => (a.laatst_gezien ? Date.parse(a.laatst_gezien) : 0)));
        if (readOk && (viaChrome.length || !opMeter.length) && now - newest > (config.ververs_na_min ?? 5) * 60000) askRefresh(now); // not awaited
        return result;
    }
    return { usage, verloop: history.verloop, verbruik: history.verbruik, klussen: history.klussen, limieten: history.limieten, inname: history.inname, meet: () => meters.meet(), meters, koppelingen, bijLezen: fn => { gelezen = fn; }, lezer, vraagVerversing: now => askRefresh(now, config.ververs_knop_min_s ?? 10), close: history.close };
}

// ---------------------------------------------------------------------------
// HTTP

// Client address check: "127.0.0.1", "100.64.0.0/10" etc. (IPv4, also as ::ffff:a.b.c.d).
export function clientAllowed(remote, allowed) {
    if (!allowed || !allowed.length) return true;
    const ip = String(remote || "").replace(/^::ffff:/, "");
    if (ip === "::1") return allowed.includes("127.0.0.1") || allowed.includes("127.0.0.0/8");
    const num = s => s.split(".").reduce((n, p) => n * 256 + Number(p), 0);
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return false;
    return allowed.some(rule => {
        const [base, bits = "32"] = rule.split("/");
        const mask = Number(bits) === 0 ? 0 : 2 ** 32 - 2 ** (32 - Number(bits));
        return (num(ip) & mask) >>> 0 === (num(base) & mask) >>> 0;
    });
}

function tokenOk(header, token) {
    const m = /^Bearer\s+(.+)$/i.exec(header || "");
    if (!m) return false;
    const a = Buffer.from(m[1].trim()), b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const RONDE_PROTOCOL = 3;
const PRIJS_PROTOCOL = 4;
const LIMIET_PROTOCOL = 5;
const MAX_KLOKVERSCHIL_MS = 5 * 60000;

const tekst = (value, pattern) => typeof value === "string" && pattern.test(value);
const optioneel = (value, ok) => value === undefined || value === null || ok(value);
// Not later than the server clock (plus a small margin): one future time would stay "newest" for ever.
const gemeten = (value, now) => utcTijd(value) !== null && Date.parse(value) <= now + MAX_KLOKVERSCHIL_MS;
const NAAM = /^[\w:.-]{1,64}$/;
// Limit rows straight from a meter; a key, code or name only, never free text.
const limietTabellen = {
    limieten: (row, now) => tekst(row.dienst, NAAM) && tekst(row.venster, NAAM) && tekst(row.bron, NAAM)
        && Number.isFinite(row.gebruikt_pct) && row.gebruikt_pct >= 0 && row.gebruikt_pct <= 100
        && gemeten(row.gemeten_op, now) && optioneel(row.reset_op, value => utcTijd(value) !== null),
    tegoeden: (row, now) => tekst(row.bron, NAAM) && gemeten(row.gemeten_op, now)
        && Number.isSafeInteger(row.aantal) && row.aantal >= 0
        && optioneel(row.items, value => Array.isArray(value) && value.length <= 100
            && value.every(item => optioneel(item?.expiresAt, tijd => verloopOk(tijd, Date.parse(row.gemeten_op))))),
    meterstand: (row, now) => gemeten(row.laatst_geprobeerd, now) && optioneel(row.laatst_gelukt, value => gemeten(value, now))
        && optioneel(row.foutcode, value => tekst(value, NAAM))
};

// Bounded streaming: Content-Length is only an early check, never trusted as a limit.
async function readInname(req, now) {
    const limit = 8 * 1024 * 1024;
    if (Number(req.headers["content-length"]) > limit) { req.resume(); return { status: 413 }; }
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > limit) { req.resume(); return { status: 413 }; }
        chunks.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { return { status: 400 }; }
    const limits = typeof body?.tabel === "string" && Object.hasOwn(limietTabellen, body.tabel) ? limietTabellen[body.tabel] : null;
    const probe = body?.tabel === "klussen" && Array.isArray(body.rijen) && body.rijen.length === 0;
    // Protocol 5 only means something for the limit tables and the probe; elsewhere nothing changes.
    const protocol = body?.protocol === LIMIET_PROTOCOL && (limits || probe) ? LIMIET_PROTOCOL
        : body?.protocol === PRIJS_PROTOCOL ? PRIJS_PROTOCOL
        : body?.protocol === RONDE_PROTOCOL ? RONDE_PROTOCOL : 2;
    if (body?.protocol === protocol && body.tabel === "klussen"
        && Array.isArray(body.rijen) && body.rijen.length === 0 && body.positie === 0) {
        return { peiling: true, protocol };
    }
    const rounds = body?.tabel === "klus_rondes";
    if (limits) {
        const valid = body.protocol === LIMIET_PROTOCOL && Array.isArray(body.rijen) && body.rijen.length >= 1 && body.rijen.length <= 5000
            && body.rijen.every(row => row && typeof row === "object" && !Array.isArray(row) && tekst(row.account, NAAM) && limits(row, now))
            && (body.positie === undefined || (Number.isSafeInteger(body.positie) && body.positie >= 0));
        return valid ? { body, protocol } : { status: 400 };
    }
    if (!body || !["berichten", "codex", "klussen", "codex_verwijderd", "klus_rondes"].includes(body.tabel)
        || (body.tabel === "codex_verwijderd" && body.protocol !== protocol)
        || (rounds && body.protocol !== RONDE_PROTOCOL)
        || !Array.isArray(body.rijen) || body.rijen.length < 1 || body.rijen.length > 5000
        || body.rijen.some(row => {
            if (!row || typeof row !== "object" || Array.isArray(row)) return true;
            const id = rounds ? row.klus_id : row.id;
            return typeof id !== "string" || !id.trim()
                || (rounds && (!Number.isSafeInteger(row.ronde) || row.ronde < 1));
        })
        || (body.positie !== undefined && (!Number.isSafeInteger(body.positie) || body.positie < 0))) return { status: 400 };
    return { body, protocol };
}

const isoTimestamp = value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value));
const utcDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

// Read-only answers from the limit tables. Returns { fout } for a bad question, else { antwoord }.
async function limietAntwoord(u, now, store, maxMin) {
    const soort = u.pathname.slice(4), vraag = naam => u.searchParams.get(naam);
    const toegestaan = { quota: ["account", "dienst", "venster", "bron"], pace: ["account", "dienst", "venster", "bron"],
        resets: ["account", "binnen_uren", "bron"], trend: ["account", "venster", "van", "tot", "per", "bron"] }[soort];
    // A misspelled filter would silently give everything.
    const vreemd = [...u.searchParams.keys()].some(naam => !toegestaan.includes(naam));
    if (vreemd) return { fout: `gebruik alleen ${toegestaan.join(", ")}` };
    for (const naam of ["account", "dienst", "venster"]) {
        if (vraag(naam) !== null && !NAAM.test(vraag(naam))) return { fout: `${naam} is ongeldig` };
    }
    // Without it the leading source of the account; with it the other one can be compared.
    const bron = vraag("bron");
    if (bron !== null && !BRONNEN.includes(bron)) return { fout: "bron moet chrome of meter zijn" };
    const account = vraag("account");
    if (soort === "trend") {
        const venster = vraag("venster") ?? "week", per = vraag("per") ?? "dag";
        if (account === null) return { fout: "account is verplicht" };
        if (!["uur", "dag", "week"].includes(per)) return { fout: "per moet uur, dag of week zijn" };
        const tot = vraag("tot") ?? new Date(now).toISOString().slice(0, 10);
        if (!utcDay(tot)) return { fout: "van en tot moeten geldige UTC-dagen zijn (JJJJ-MM-DD)" };
        const van = vraag("van") ?? new Date(Date.parse(tot) - 6 * 86400e3).toISOString().slice(0, 10);
        if (!utcDay(van) || van > tot) return { fout: "van en tot moeten geldige UTC-dagen zijn, van niet na tot" };
        if (Date.parse(tot) - Date.parse(van) >= 400 * 86400e3) return { fout: "te lange periode; maximaal 400 dagen inclusief" };
        const { begin, eind, vakken } = trendPeriode({ van, tot, per });
        if (vakken > 750) return { fout: "te lange periode; maximaal 750 perioden (31 dagen per uur)" };
        return { antwoord: await store.limieten("trend", { now, maxMin, account, venster, per, begin, eind, bron }) };
    }
    const uren = vraag("binnen_uren");
    if (uren !== null && !/^\d{1,5}$/.test(uren)) return { fout: "binnen_uren moet een geheel getal zijn" };
    return { antwoord: await store.limieten(soort, { now, maxMin, account, bron, dienst: vraag("dienst"), venster: vraag("venster"),
        binnenUren: uren === null ? null : Number(uren) }) };
}

async function laatsteBackup(backupMap) {
    let entries;
    try { entries = await fs.promises.readdir(backupMap, { withFileTypes: true }); }
    catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
        entries = [];
    }
    return entries.filter(e => e.isFile() && /^usage-\d{4}-\d{2}-\d{2}\.sqlite$/.test(e.name))
        .map(e => e.name).sort().at(-1);
}

async function sendBackup(res, backupMap, send) {
    const latest = await laatsteBackup(backupMap);
    if (!latest) return send(404, { fout: "geen back-up" });
    const stream = fs.createReadStream(path.join(backupMap, latest));
    // Open before sending headers, so an unreadable file still gives a JSON error.
    await once(stream, "open");
    res.writeHead(200, { "Content-Type": "application/gzip", "Cache-Control": "no-store", "X-Backup-Datum": latest.slice(6, 16) });
    await pipeline(stream, createGzip(), res);
}

export function createServer({ config, token, store, innameFile = config.inname_bestand,
    backupMap = config.backup_map ?? DEFAULT_BACKUP_MAP, clock = () => Date.now() }) {
    let inname = { pcs: {} }, innameMtime = -Infinity;
    function reloadInname() {
        if (!innameFile) return;
        try {
            const mtime = fs.statSync(innameFile).mtimeMs;
            if (mtime > innameMtime) {
                inname = JSON.parse(fs.readFileSync(innameFile, "utf8"));
                innameMtime = mtime;
            }
        } catch { inname = { pcs: {} }; innameMtime = -Infinity; }
    }
    reloadInname();
    return http.createServer(async (req, res) => {
        const send = (code, obj) => {
            res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
            res.end(JSON.stringify(obj));
        };
        try {
            const u = new URL(req.url, "http://localhost");
            if (!clientAllowed(req.socket.remoteAddress, config.toegestaan)) return send(403, { fout: "niet vanaf dit adres" });
            if (!["GET", "POST"].includes(req.method)) return send(405, { fout: "alleen GET/POST" });
            if (req.method === "POST") {
                if (u.pathname === "/v1/meting") {
                    req.resume();
                    if (!tokenOk(req.headers.authorization, token)) return send(401, { fout: "token ontbreekt of klopt niet" });
                    const result = await store.meet();
                    return send(result.fout ? 503 : 200, result);
                }
                if (u.pathname !== "/v1/inname") return send(405, { fout: "POST alleen op /v1/inname en /v1/meting" });
                reloadInname();
                const pc = pcVoorToken(req.headers.authorization, inname);
                if (!pc) return send(401, { fout: "token ontbreekt of klopt niet" });
                const { body, status, peiling, protocol } = await readInname(req, clock());
                if (status) return send(status, { fout: status === 413 ? "body te groot" : "ongeldige inname" });
                if (peiling) {
                    const latest = await laatsteBackup(backupMap).catch(() => null);
                    return send(200, { ok: true, protocol, nieuw: 0, backup: latest?.slice(6, 16) ?? null });
                }
                const { tabel, rijen, positie = null } = body;
                const result = await store.inname?.({ tabel, pc, positie, rijen, protocol: body.protocol === protocol ? protocol : undefined });
                if (!result || result.fout) return send(503, { fout: "historie niet beschikbaar" });
                if (result.ongeldig) return send(400, { fout: "ongeldige inname" });
                return send(200, { ok: true, protocol, tabel, ontvangen: rijen.length, nieuw: result.nieuw, positie, backup: result.backup,
                    ...(protocol === PRIJS_PROTOCOL && tabel === "codex" ? { prijs_bevestigd: result.prijs_bevestigd } : {}),
                    ...(result.prijs_tokenverschil?.length ? { prijs_tokenverschil: result.prijs_tokenverschil } : {}) });
            }
            if (!tokenOk(req.headers.authorization, token)) return send(401, { fout: "token ontbreekt of klopt niet" });
            const now = clock();
            if (u.pathname === "/v1/usage") return send(200, await store.usage(now, { ververs: u.searchParams.get("ververs") === "1" }));
            if (u.pathname === "/v1/backup") return await sendBackup(res, backupMap, send);
            if (u.pathname === "/v1/verbruik") {
                const tot = u.searchParams.get("tot") ?? new Date(now).toISOString().slice(0, 10);
                if (!utcDay(tot)) return send(400, { fout: "van en tot moeten geldige UTC-dagen zijn (JJJJ-MM-DD)" });
                const van = u.searchParams.get("van") ?? new Date(Date.parse(tot) - 6 * 86400e3).toISOString().slice(0, 10);
                if (!utcDay(van) || van > tot || (Date.parse(tot) - Date.parse(van)) / 86400e3 >= 400) {
                    return send(400, { fout: "ongeldige periode; gebruik UTC-dagen en maximaal 400 dagen inclusief" });
                }
                const groep = [...new Set((u.searchParams.get("groep") ?? "dag,account").split(","))];
                if (groep.some(field => !["dag", "uur", "account", "model", "klus", "sessie"].includes(field))) return send(400, { fout: "groep moet dag, uur, account, model, klus of sessie bevatten" });
                const uurstartRaw = u.searchParams.get("uurstart");
                const uurstartMs = uurstartRaw === null ? null : Date.parse(uurstartRaw);
                if (uurstartRaw !== null && (!groep.includes("uur") || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(uurstartRaw) || !Number.isFinite(uurstartMs))) {
                    return send(400, { fout: "uurstart moet een ISO-tijdstip zijn en hoort bij groep uur" });
                }
                const bron = u.searchParams.get("bron");
                if (bron !== null && !["claude", "codex"].includes(bron)) return send(400, { fout: "bron moet claude of codex zijn" });
                const result = await store.verbruik({ van, tot, groep, bron, uurstart: uurstartMs === null ? null : new Date(uurstartMs).toISOString() });
                if (result.fout) return send(503, { fout: "historie niet beschikbaar" });
                return send(200, { van, tot, groep, rijen: result.rijen });
            }
            if (["/v1/quota", "/v1/pace", "/v1/resets", "/v1/trend"].includes(u.pathname)) {
                const { fout, antwoord } = await limietAntwoord(u, now, store, config.betrouwbaar_max_min ?? 15);
                if (fout) return send(400, { fout });
                if (antwoord.rekenfout) return send(500, { fout: "interne fout" });
                return antwoord.fout ? send(503, { fout: "historie niet beschikbaar" }) : send(200, antwoord);
            }
            if (u.pathname === "/v1/klussen") {
                const since = u.searchParams.get("sinds");
                const limit = u.searchParams.get("max");
                const max = limit === null ? 100 : Number(limit);
                if (limit !== null && (!/^\d+$/.test(limit) || !Number.isSafeInteger(max) || max < 1 || max > 1000)) return send(400, { fout: "max moet een geheel getal van 1 tot 1000 zijn" });
                if (since !== null && (!isoTimestamp(since) || !utcDay(since.slice(0, 10)))) return send(400, { fout: "sinds moet een ISO-tijdstip met tijdzone zijn" });
                const result = await store.klussen({ sinds: since === null ? null : new Date(since).toISOString(), max });
                if (result.fout) return send(503, { fout: "historie niet beschikbaar" });
                return send(200, result);
            }
            if (u.pathname === "/v1/verloop") {
                const account = u.searchParams.get("account");
                const since = u.searchParams.get("sinds");
                const limit = u.searchParams.get("max");
                const max = limit === null ? 500 : Number(limit);
                if (limit !== null && (!/^\d+$/.test(limit) || !Number.isSafeInteger(max) || max < 1)) return send(400, { fout: "max moet een positief geheel getal zijn" });
                if (since !== null && !isoTimestamp(since)) return send(400, { fout: "sinds moet een ISO-tijdstip met tijdzone zijn" });
                return send(200, await store.verloop({ account, sinds: since === null ? null : new Date(since).toISOString(), max, bron: u.searchParams.get("bron") }));
            }
            return send(404, { fout: "onbekend pad; gebruik /v1/usage, /v1/verloop, /v1/verbruik, /v1/klussen, /v1/quota, /v1/pace, /v1/resets, /v1/trend, /v1/backup, POST /v1/inname, POST /v1/meting" });
        } catch (e) {
            if (res.headersSent) res.destroy();
            else if (!res.destroyed) send(500, { fout: "interne fout" });
        }
    });
}

export function loadAll(configPath = DEFAULT_CONFIG_PATH) {
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const dir = path.dirname(configPath);
    const resolve = p => (path.isAbsolute(p) ? p : path.join(dir, p));
    const secrets = JSON.parse(fs.readFileSync(resolve(config.sync_bestand || "sync.json"), "utf8"));
    const token = fs.readFileSync(resolve(config.token_bestand || "token"), "utf8").trim();
    return {
        config, secrets, token, // Its own cache with nieuw_adres: the other one holds figures from the old address.
        cacheFile: resolve(config.nieuw_adres === true ? "cache-nieuw.json" : config.cache_bestand || "cache.json"),
        historyFile: resolve(config.historie_bestand || "historie.sqlite"),
        backupMap: config.backup_map ? resolve(config.backup_map) : DEFAULT_BACKUP_MAP,
        innameFile: resolve(config.inname_bestand || "inname.json")
    };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const { config, secrets, token, cacheFile, historyFile, backupMap, innameFile } = loadAll();
    const store = createStore(config, secrets, { cacheFile, historyFile, backupMap });
    // One listener; with 0.0.0.0 the toegestaan list limits clients (loopback + tailnet), so
    // the service does not depend on Tailscale being up before it starts.
    const host = config.adres || "127.0.0.1", port = config.poort || 8787;
    createServer({ config, token, store, innameFile, backupMap }).listen(port, host, () => console.log(`usage-api listening on http://${host}:${port}`));
    // Logging in on request (inlog.mjs decides what is on). Not awaited: inlog.mjs imports this file, so both would wait for each other forever.
    import("./inlog.mjs").then(m => m.startInlog({ config, configPath: DEFAULT_CONFIG_PATH, secrets, meters: store.meters, koppelingen: store.koppelingen, bijLezen: store.bijLezen, lezer: store.lezer, vraagVerversing: store.vraagVerversing,
        vraag: (soort, account) => store.limieten(soort, { now: Date.now(), account, dienst: null, venster: null }) }))
        .catch(() => console.error("usage-api: inloggen kon niet starten; meten gaat door"));
}
