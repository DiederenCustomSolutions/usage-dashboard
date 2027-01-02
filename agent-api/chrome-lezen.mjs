// Reads the figures of the measuring Chromes straight from their extension, over DevTools on this pc (ext-cdp.mjs).
// Used for the screens, the history, the API and the MCP once nieuw_adres is on: nothing from the old address counts
// any more. Which profiles there are, and their names, comes from profielen.json. Never a click or a restart; the one
// thing it can ask is that the extension measures certain services now, as its own refresh does (meet, for personen.mjs).
import { evalInExtension } from "./ext-cdp.mjs";
import { loadProfielen } from "./profielen.mjs";

const DIENSTEN = ["claude", "chatgpt", "zai", "gemini", "antigravity", "codex"];
const MAX_VOORUIT_MS = 5 * 60000, MAX_DIENST = 64 * 1024, MAX_ARCHIEF = 1024 * 1024;
const LOGS_DAGEN = 90, LOGS_MAX = 2000;         // as in background.js
const isObject = x => !!x && typeof x === "object" && !Array.isArray(x);

const vraagCode = (kies = "() => ({})") => `new Promise(r => chrome.storage.local.get(["lt_users", "lt_current_user", "lt_profile_id", "lt_last_heartbeat"], x => {
    const u = (x.lt_users || {})[x.lt_current_user] || {};
    r(JSON.stringify({ pid: x.lt_profile_id, sync: u.syncStatus, hartslag: x.lt_last_heartbeat, versie: chrome.runtime.getManifest().version, ...(${kies})(u) }));
}))`;
const STATUS = vraagCode();
const ARCHIEF = vraagCode(`u => ({ logs: (u.logs || []).filter(l => l && l.timestamp >= Date.now() - ${LOGS_DAGEN} * 86400000).slice(-${LOGS_MAX}), threads: u.threads || [] })`);

const MEET_TUSSEN_MS = 10000;
const meetCode = diensten => `new Promise(r => chrome.storage.local.get(["lt_sync_config", "lt_profile_id", "lt_profile_label"], x => {
    for (const d of ${JSON.stringify(diensten)}) triggerScrapeFromBackground(d, x.lt_sync_config, x.lt_profile_id, x.lt_profile_label || "Profile");
    r(true);
}))`;

// Only known services, with a time that can be right.
export function maakStatus(ruw, profiel, now) {
    const syncStatus = {}, kan = ms => Number.isFinite(ms) && ms > 0 && ms <= now + MAX_VOORUIT_MS;
    for (const dienst of DIENSTEN) {
        const s = ruw.sync?.[dienst];
        if (isObject(s) && (s.lastSynced == null || kan(s.lastSynced)) && JSON.stringify(s).length <= MAX_DIENST) syncStatus[dienst] = s;
    }
    const ended = Object.entries(isObject(ruw.sync?.ended) ? ruw.sync.ended : {}).filter(([dienst, op]) => DIENSTEN.includes(dienst) && kan(op));
    if (ended.length) syncStatus.ended = Object.fromEntries(ended);
    return { label: profiel.label ?? profiel.naam, syncStatus, pcOnline: true,
        lastSeen: Math.max(0, ...[ruw.hartslag, ...Object.values(syncStatus).map(s => s.lastSynced)].filter(kan)),
        ...(/^\d+(\.\d+){1,3}$/.test(ruw.versie ?? "") ? { appVersion: ruw.versie } : {}) };
}

// The one and only state of the measuring Chromes: the screens, the API, the history and the MCP all take it from here.
// A Chrome is read at most once per tussenMs, whoever asks, how often and how many at a time; within that limit everybody
// gets the last state with its own measuring time. Failed reads count too.
export function createChromeLezer({ profielen = () => loadProfielen().profielen, evalIn = evalInExtension, clock = Date.now, leestijd_ms = 3000, tussenMs = 10000 } = {}) {
    const chromes = new Map();    // pid -> { status, op: start of the last read, gelezenOp: last good one, goed, lopend, straks }
    const luisteraars = [], gemeten = new Map();
    const bekend = () => profielen().filter(p => p.pid);
    const pids = () => bekend().map(p => p.pid);
    const van = pid => { if (!chromes.has(pid)) chromes.set(pid, { status: null, op: -Infinity, gelezenOp: 0, goed: false, lopend: null, straks: null }); return chromes.get(pid); };
    const wacht = c => { c.op = Math.min(c.op, clock()); return Math.max(0, c.op + tussenMs - clock()); };   // the clock can be put back

    // Every read goes through here. Rejects when the Chrome did not answer; its last state then stays.
    function vraag(profiel, code) {
        const c = van(profiel.pid);
        c.op = clock();
        return c.lopend = (async () => {
            try {
                const ruw = JSON.parse(await evalIn(profiel.debugpoort, code, { timeoutMs: leestijd_ms }));
                if (ruw.pid !== profiel.pid) throw new Error("other profile");
                const status = maakStatus(ruw, profiel, clock()), anders = JSON.stringify(status) !== JSON.stringify(c.status);
                Object.assign(c, { status, goed: true, gelezenOp: clock() });
                if (anders) for (const fn of luisteraars) { try { fn(profiel.pid); } catch { /* the others still get it */ } }
                return ruw;
            } catch (error) { c.goed = false; throw error; } finally { c.lopend = null; }
        })();
    }
    // pid -> last state, for every known Chrome that ever answered.
    const standen = wie => Object.fromEntries(pids().filter(pid => (!wie || wie.includes(pid)) && chromes.get(pid)?.status).map(pid => [pid, chromes.get(pid).status]));
    async function lees(wie) {
        await Promise.all(bekend().filter(p => !wie || wie.includes(p.pid)).map(async p => {
            const c = van(p.pid);
            if (c.lopend || !wacht(c)) await (c.lopend ?? vraag(p, STATUS)).catch(() => {});
        }));
        return standen(wie);
    }
    // Resolves when this Chrome may be read.
    async function beurt(pid) {
        const c = van(pid);
        while (c.lopend || wacht(c)) await (c.lopend?.catch(() => {}) ?? new Promise(r => setTimeout(r, wacht(c)).unref?.()));
    }
    // One read as soon as the limit allows it; more signals meanwhile give no more reads.
    function straks(pid) {
        const c = van(pid);
        return c.straks ??= beurt(pid).then(() => { c.straks = null; return lees([pid]); });
    }
    // The measuring history of one Chrome, or null. It is a read like any other, and brings the figures along.
    async function archief(pid) {
        const profiel = bekend().find(p => p.pid === pid);
        if (!profiel) return null;
        for (const c = van(pid); c.lopend || wacht(c);) await beurt(pid);
        const { logs, threads } = await vraag(profiel, ARCHIEF);
        if (!Array.isArray(logs) || !Array.isArray(threads) || JSON.stringify([logs, threads]).length > MAX_ARCHIEF) return null;
        return { logs, threads };
    }
    // Measures these services of one Chrome now, each at most once per MEET_TUSSEN_MS. The new figure comes by the usual signal.
    async function meet(pid, diensten) {
        const profiel = bekend().find(p => p.pid === pid), nu = clock();
        const wie = diensten.filter(d => DIENSTEN.includes(d) && !(Math.abs(nu - gemeten.get(`${pid}/${d}`)) < MEET_TUSSEN_MS));
        if (!profiel || !wie.length) return;
        for (const d of wie) gemeten.set(`${pid}/${d}`, nu);
        await evalIn(profiel.debugpoort, meetCode(wie), { timeoutMs: leestijd_ms });
    }
    return {
        meet, pids, lees, straks, archief, standen,
        // What was known before a restart (the cache of the API), until the Chrome answers.
        begin(oud) { for (const pid of pids()) if (isObject(oud?.[pid]?.syncStatus)) van(pid).status ??= oud[pid]; },
        bereikt: () => pids().some(pid => chromes.get(pid)?.goed),
        gelezenOp: () => Math.max(0, ...pids().map(pid => chromes.get(pid)?.gelezenOp ?? 0)),
        bijStand(fn) { luisteraars.push(fn); }
    };
}
