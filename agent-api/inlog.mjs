// Login links on request (v0.34.0). A dashboard tile of a logged-out account writes
// meta.loginRequests[<pid>] = { at }; this service sees it through ONE open stream on meta
// (push, no timer, no polling), starts usage-inloglink for that profile's measuring Chrome
// and writes meta.loginLinks[<pid>] = { url, at, until } back. All encrypted with the pairing
// key like the rest of meta. A tailnet link only works inside the tailnet; a profile marked extern
// gets a public Funnel link (https, see usage-inloglink). Never logs the link.
// v0.35.0: also meta.addRequests[<id>] = { name, at } ("Add measuring profile"): runs
// usage-gebruiker-toevoegen and answers in meta.addResults[<id>]. Names and pids come from
// profielen.json (profielen.mjs), not from config.
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decrypt, encrypt } from "./server.mjs";
import { laadInlogApp, opruimer } from "./inlog-app.mjs";
import { beideKanalen, laadDoorgever } from "./doorgeven.mjs";
import { laadPersonen } from "./personen.mjs";
import { KNOPVELDEN, LIJSTVELD, createTegels } from "./tegels.mjs";
import { loadProfielen, byPid, setField, defaultFile, NAAM_RE } from "./profielen.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LINK_RE = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?\/[0-9a-f]{32,}$/;

// Runs a command whose last output line is a login link. Rejects with the exit code, never with output.
export function runForLink(command, args, { exec = execFile, timeout = 30000 } = {}) {
    return new Promise((resolve, reject) => {
        exec(command, args, { timeout }, (err, stdout) => {
            const url = String(stdout || "").trim().split("\n").pop();
            if (err || !LINK_RE.test(url)) return reject(Object.assign(new Error("command failed"), { code: err && typeof err.code === "number" ? err.code : 1 }));
            resolve(url);
        });
    });
}
// `usage-inloglink <name> <min>`
export const runInlogLink = (name, minutes, { command = path.join(HERE, "usage-inloglink"), ...o } = {}) => runForLink(command, [name, String(minutes)], o);
// `usage-gebruiker-toevoegen <name> --min <min>`: starts a Chrome, so it may take a while.
export const runAddUser = (name, minutes, { command = path.join(HERE, "usage-gebruiker-toevoegen"), ...o } = {}) =>
    runForLink(command, [name, "--min", String(minutes)], { timeout: 150000, ...o });

// Profiles whose pid is not known yet (just added): ask their Chrome now, on demand.
export async function resolvePids(file = defaultFile()) {
    const { readProfileId } = await import("./ext-cdp.mjs");
    for (const p of loadProfielen(file).profielen.filter(p => !p.pid)) {
        const pid = await readProfileId(p.debugpoort).catch(() => null);
        if (pid) setField(file, p.naam, "pid", pid);
    }
}

export function createLoginService(config, secrets, { fetchImpl = fetch, run = runInlogLink, runAdd = runAddUser, clock = () => Date.now(),
    profielen = () => loadProfielen(), resolve = () => resolvePids(), app = null, chrome = false, bijMeta = null } = {}) {
    const db = secrets.dbUrl.replace(/\/$/, "");
    const metaUrl = `${db}/profiles/${secrets.binId}/meta.json`;
    const minutes = config.inlog_min ?? 30;
    const maxAgeMs = (config.inlog_verzoek_max_min ?? 5) * 60000;
    let busy = false, again = false;

    async function readMeta() {
        const r = await fetchImpl(metaUrl, { headers: { "X-Firebase-ETag": "true" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error("http " + r.status);
        const body = await r.json();
        if (!body || !body.data) return null;
        const meta = JSON.parse(decrypt(body.data, secrets.pairingKey));
        // Only a real object: a wrong key must never wipe meta.
        if (!meta || typeof meta !== "object" || !Object.keys(meta).length) return null;
        return { meta, etag: r.headers.get("etag") };
    }

    async function writeMeta(meta, etag) {
        const r = await fetchImpl(metaUrl, {
            method: "PUT", headers: { "Content-Type": "application/json", ...(etag ? { "if-match": etag } : {}) },
            body: JSON.stringify({ data: encrypt(JSON.stringify(meta), secrets.pairingKey) }), signal: AbortSignal.timeout(15000)
        });
        if (r.status === 412) return false;
        if (!r.ok) throw new Error("http " + r.status);
        return true;
    }

    // The tiles of the meters as they are in the database: key -> text, empty when it cannot be read.
    async function leesStatus() {
        const r = await fetchImpl(`${db}/profiles/${secrets.binId}/status.json`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error("http " + r.status);
        const tekst = node => { try { return decrypt(node.data, secrets.pairingKey); } catch { return ""; } };
        return new Map(Object.entries(await r.json() || {}).filter(([sleutel]) => sleutel.startsWith("meter-")).map(([sleutel, node]) => [sleutel, tekst(node)]));
    }

    // The status of one profile, or null to remove it. Only this service writes these (tegels.mjs), so no ETag.
    async function zetStatus(sleutel, status) {
        const r = await fetchImpl(`${db}/profiles/${secrets.binId}/status/${encodeURIComponent(sleutel)}.json`, {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(status && { data: encrypt(JSON.stringify(status), secrets.pairingKey) }), signal: AbortSignal.timeout(15000)
        });
        if (!r.ok) throw new Error("http " + r.status);
    }

    // Read-modify-write on meta with the ETag, so other writers (extension, dashboard) are not overwritten.
    async function update(mutator, attempts = 4) {
        for (let i = 0; i < attempts; i++) {
            const cur = await readMeta();
            if (!cur) return false;
            mutator(cur.meta);
            if (await writeMeta(cur.meta, cur.etag)) return true;
        }
        return false;
    }

    async function handle(pid, req) {
        const now = clock();
        let p = byPid(profielen(), pid);
        if (!p) { await Promise.resolve(resolve()).catch(() => {}); p = byPid(profielen(), pid); }
        const name = p && p.naam;
        let link;
        if (!name) link = { error: "no measuring Chrome for this profile", at: now };
        else {
            try { link = { url: await run(name, minutes), at: now, until: now + minutes * 60000 }; }
            catch (e) { link = { error: "could not start the login link", at: now }; }
        }
        await update(m => {
            if (m.loginRequests && m.loginRequests[pid] && m.loginRequests[pid].at === req.at) delete m.loginRequests[pid];
            m.loginLinks = { ...(m.loginLinks || {}), [pid]: link };
        });
    }

    const ADD_ERRORS = { 2: "invalid name", 3: "name already exists" };
    async function handleAdd(id, req) {
        const now = clock();
        let result;
        if (typeof req.name !== "string" || !NAAM_RE.test(req.name)) result = { error: "invalid name", at: now };
        else {
            try {
                const url = await runAdd(req.name, minutes);
                const pub = url.startsWith("https:");
                result = { name: req.name, url, at: now, until: now + (pub ? Math.min(minutes, 60) : minutes) * 60000, public: pub };
            } catch (e) { result = { name: req.name, error: ADD_ERRORS[e && e.code] || "could not add the profile", at: now }; }
        }
        await update(m => {
            if (m.addRequests && m.addRequests[id] && m.addRequests[id].at === req.at) delete m.addRequests[id];
            const keep = Object.entries(m.addResults || {}).filter(([, r]) => r && now - r.at < 86400000);
            m.addResults = { ...Object.fromEntries(keep), [id]: result };
        });
    }

    // Logins through the app (inlog-app.mjs) have their own pass: a slow request below must not hold up a code.
    app?.koppel({ readMeta, update });

    // One pass over meta: handles every open request. Safe to call on every stream event.
    async function check() {
        if (!chrome) return;
        if (busy) { again = true; return; }
        busy = true;
        try {
            do {
                again = false;
                const cur = await readMeta().catch(() => null);
                // The app shows the buttons of this route only when the service says that it is on.
                if (cur && cur.meta.chromeInlog !== true) await update(m => { m.chromeInlog = true; }).catch(() => {});
                for (const [field, work] of [["loginRequests", handle], ["addRequests", handleAdd]]) {
                    for (const [key, req] of Object.entries((cur && cur.meta[field]) || {})) {
                        if (!req || typeof req.at !== "number") continue;
                        if (Math.abs(clock() - req.at) > maxAgeMs) {      // stale (e.g. from before a restart) or far ahead: drop it
                            await update(m => { if (m[field]) delete m[field][key]; }).catch(() => {});
                            continue;
                        }
                        await work(key, req).catch(() => {});
                    }
                }
            } while (again);
        } finally { busy = false; }
    }

    // The one stream on meta. Reconnects with a growing pause after a drop; no other timer.
    function startStream({ onState } = {}) {
        const ctrl = new AbortController();
        (async () => {
            let pause = 2000;
            while (!ctrl.signal.aborted) {
                try {
                    const r = await fetchImpl(metaUrl, { headers: { Accept: "text/event-stream" }, signal: ctrl.signal });
                    if (!r.ok) throw new Error("http " + r.status);
                    pause = 2000;
                    if (onState) onState("connected");
                    const dec = new TextDecoder();
                    let buf = "";
                    for await (const chunk of r.body) {
                        buf += dec.decode(chunk, { stream: true });
                        let i;
                        while ((i = buf.indexOf("\n\n")) >= 0) {
                            const ev = buf.slice(0, i); buf = buf.slice(i + 2);
                            if (/^event:\s*(put|patch)/m.test(ev)) { check().catch(() => {}); app?.verwerk().catch(() => {}); bijMeta?.(); }
                        }
                    }
                } catch (e) { if (ctrl.signal.aborted) return; }
                if (onState) onState("reconnecting");
                await new Promise(res => setTimeout(res, pause));
                pause = Math.min(pause * 2, 60000);
            }
        })();
        return { close: () => ctrl.abort() };
    }

    return { check, startStream, kanaal: { readMeta, update, leesStatus, zetStatus } };
}

// Called once when the service starts. Fixed order: first decide here, without the database, what is allowed; only then
// open the stream, and only when something is. A request is never read before that. Measuring does not depend on any of this.
export async function startInlog({ config, configPath, secrets, meters, koppelingen = [], vraag, bijLezen, lezer = null, vraagVerversing, log = console, systeem }) {
    let chrome = false;           // the Chrome routes (loginRequests, addRequests): only with their own setting, off by default
    try { chrome = config.chrome_inlog === true && loadProfielen().profielen.length > 0; } catch { log.error("usage-api: profielen.json is niet leesbaar; inloggen via Chrome staat uit"); }
    const app = laadInlogApp({ config, configPath, meters });
    let tegels = null;            // the refresh button for the meters; does nothing while no meter is on
    const dienst = createLoginService(config, secrets, { app, chrome, bijMeta: () => { tegels.verwerk().catch(() => {}); } });
    tegels = createTegels({ meters, koppelingen, vraag, kanaal: dienst.kanaal, vraagMinS: config.ververs_vraag_min_s ?? 120,
        bestand: path.join(path.dirname(configPath), "tegels.json") });
    // The second address (doorgeven.mjs); null without nieuw_adres, and then everything below is as it was.
    const nieuw = lezer && laadDoorgever({ config, configPath, secrets, lezer, vraagVerversing, log });
    const tegelsNieuw = nieuw && createTegels({ meters, koppelingen, vraag, kanaal: nieuw.kanaal, vraagMinS: config.ververs_vraag_min_s ?? 120,
        bestand: path.join(path.dirname(configPath), "tegels-nieuw.json") });
    if (nieuw) { app?.koppel(beideKanalen(dienst.kanaal, nieuw.kanaal)); nieuw.koppel({ tegels: tegelsNieuw, app, bijGelukt: vertel }); }
    // An address per person (personen.mjs); null without the setting toegang.
    const personen = laadPersonen({ config, configPath, secrets, lezer: nieuw && lezer, meters, koppelingen, vraag, log, systeem });
    // Once per start: tells the screens at the old address that they can look at the new one (lib/kluis.js).
    let verteld = false;
    async function vertel() {
        if (verteld) return;
        verteld = true;
        try {
            const meta = (await dienst.kanaal.readMeta())?.meta;
            verteld = !!meta && (meta.nieuwAdres === true || await dienst.kanaal.update(m => { m.nieuwAdres = true; }));
        } catch { verteld = false; }              // again after the next message
    }
    const knop = meters.aan().length > 0;
    await app?.begin();
    await personen?.begin();         // before any stream: it stops logins that are left from before
    tegels.begin();
    // What is off leaves nothing in meta, so the app does not show it either.
    const uit = [...(app ? [] : ["inlogStand", "inlogVraag", "inlogAntwoord"]), ...(chrome ? [] : ["chromeInlog"]), ...(knop ? [] : KNOPVELDEN), ...(knop || koppelingen.some(k => k.bron === "meter") ? [] : [LIJSTVELD]), ...(nieuw ? [] : ["nieuwAdres"])];
    const veeg = opruimer(meters, dienst.kanaal, uit);
    // Without a stream: what could not be cleaned goes when the API has read the database for a question.
    const gezien = sleutels => { tegels.gezien(sleutels); veeg?.(); };
    bijLezen?.(gezien);
    const stroom = chrome || app || knop ? dienst.startStream({ onState: st => log.log(`login stream ${st}`) }) : undefined;
    if (!nieuw) return stroom;
    opruimer(meters, nieuw.kanaal, uit);
    tegelsNieuw.begin();
    tegelsNieuw.verwerk().catch(() => {});       // the switch for the button; the old address does this at its first event
    // With nieuw_adres the API does not read the old status any more, so the stream on it tells which names are there.
    nieuw.start({ oudeStatus: `${secrets.dbUrl.replace(/\/$/, "")}/profiles/${secrets.binId}/status.json`, bijNamen: gezien });
    personen?.start();
    return { close() { stroom?.close(); nieuw.close(); personen?.close(); } };
}
