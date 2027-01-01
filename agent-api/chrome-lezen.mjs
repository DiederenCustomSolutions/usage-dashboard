// Reads the figures of the measuring Chromes straight from their extension, over DevTools on this pc (ext-cdp.mjs).
// Used for the screens, the history, the API and the MCP once nieuw_adres is on: nothing from the old address counts
// any more. Which profiles there are, and their names, comes from profielen.json. Read only; never a click or a restart.
import { evalInExtension } from "./ext-cdp.mjs";
import { loadProfielen } from "./profielen.mjs";

const DIENSTEN = ["claude", "chatgpt", "zai", "gemini", "antigravity", "codex"];
const MAX_VOORUIT_MS = 5 * 60000, MAX_DIENST = 64 * 1024, MAX_ARCHIEF = 1024 * 1024;
const LOGS_DAGEN = 90, LOGS_MAX = 2000;         // as in background.js
const isObject = x => !!x && typeof x === "object" && !Array.isArray(x);

const vraagCode = kies => `new Promise(r => chrome.storage.local.get(["lt_users", "lt_current_user", "lt_profile_id", "lt_last_heartbeat"], x => {
    const u = (x.lt_users || {})[x.lt_current_user] || {};
    r(JSON.stringify({ pid: x.lt_profile_id, ...(${kies})(u, x) }));
}))`;
const STATUS = vraagCode(`(u, x) => ({ sync: u.syncStatus, hartslag: x.lt_last_heartbeat, versie: chrome.runtime.getManifest().version })`);
const ARCHIEF = vraagCode(`u => ({ logs: (u.logs || []).filter(l => l && l.timestamp >= Date.now() - ${LOGS_DAGEN} * 86400000).slice(-${LOGS_MAX}), threads: u.threads || [] })`);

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

export function createChromeLezer({ profielen = () => loadProfielen().profielen, evalIn = evalInExtension, clock = Date.now, leestijd_ms = 3000 } = {}) {
    const lopend = new Map();     // one read per Chrome at a time
    const bekend = () => profielen().filter(p => p.pid);

    async function vraag(profiel, code) {
        const ruw = JSON.parse(await evalIn(profiel.debugpoort, code, { timeoutMs: leestijd_ms }));
        if (ruw.pid !== profiel.pid) throw new Error("other profile");
        return ruw;
    }
    function leesEen(profiel) {
        if (!lopend.has(profiel.pid)) lopend.set(profiel.pid, vraag(profiel, STATUS).then(ruw => maakStatus(ruw, profiel, clock())).finally(() => lopend.delete(profiel.pid)));
        return lopend.get(profiel.pid);
    }
    // pid -> status, only of the Chromes that answered.
    async function lees(pids) {
        const wie = bekend().filter(p => !pids || pids.includes(p.pid));
        const uit = await Promise.all(wie.map(p => leesEen(p).then(status => [p.pid, status], () => null)));
        return Object.fromEntries(uit.filter(Boolean));
    }
    // The measuring history of one Chrome, or null.
    async function archief(pid) {
        const profiel = bekend().find(p => p.pid === pid);
        if (!profiel) return null;
        const { logs, threads } = await vraag(profiel, ARCHIEF);
        if (!Array.isArray(logs) || !Array.isArray(threads) || JSON.stringify([logs, threads]).length > MAX_ARCHIEF) return null;
        return { logs, threads };
    }
    return { pids: () => bekend().map(p => p.pid), lees, archief };
}
