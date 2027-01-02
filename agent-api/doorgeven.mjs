// Passes everything that screens show on to a second, secret database address with strong encryption (kluis.mjs).
// On with nieuw_adres in config.json, off by default; then nothing in this file runs.
//
//   server/meta            what was meta: settings, devices, tile list, login answers, and which profiles exist
//   server/status/<name>   figures of one measuring Chrome, or the tile of a meter
//   archief/<pid>          measuring history, only after a screen asked for it
//   verzoek/<device>       written by that one device: refresh, settings, login, archive
//
// One writer per branch. The server never reads its own branches back: its state is in kluis.json next to config.json,
// with the highest number per branch, stored before a message goes out, and the highest number seen per device. So a
// database that is put back, also while the service was off, changes nothing here.
// The old address is only a signal here: which measuring Chrome wrote something. What it says is never used.
// No timers: the streams are the trigger. A signal within the limit of chrome-lezen.mjs gives one read when it has passed.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createKluis } from "./kluis.mjs";
import { ID_RE, leesSleutel } from "./inlog-geheim.mjs";
import { LIJSTVELD } from "./tegels.mjs";

const SCHRIJVER = "server", STATUS = "server/status/", META = "server/meta";
const VRAAG_RE = /^[A-Za-z0-9_-]{16,32}$/;
const TOESTEL_RE = /^[A-Za-z0-9_-]{8,64}$/, TEGEL_RE = /^meter-[A-Za-z0-9_-]+$/;
const MIN = 60000, DAG = 24 * 60 * MIN;
const VERZOEK_MAX_MS = 2 * MIN, TOESTEL_MAX_MS = 7 * DAG, MAX_TOESTELLEN = 20, MAX_VRAGEN = 10;
const MAX_VERZOEK = 100_000, MAX_INSTELLINGEN = 32_000, MAX_STROOM = 16_000_000;
const ARCHIEF_TUSSEN_MS = 30000, ALLES_TUSSEN_MS = 10000;
const HERKANSING_MS = [500, 2000, 5000, 0];   // after a short network failure
const slaap = ms => new Promise(resolve => setTimeout(resolve, ms));
const isObject = x => !!x && typeof x === "object" && !Array.isArray(x);
const kort = (x, max) => typeof x === "string" && x.trim() ? x.trim().slice(0, max) : undefined;

// The state on disk. No file: first use. A file that is not right: throws, because then numbers could go back.
function leesStaat(bestand, now) {
    let tekst;
    try { tekst = fs.readFileSync(bestand, "utf8"); } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return { v: 1, nummers: {}, gezien: {}, vloer: Math.max(1, now - 5 * MIN), meta: {}, tegels: {} };   // no request from before counts
    }
    const s = JSON.parse(tekst), getallen = o => isObject(o) && Object.values(o).every(n => Number.isSafeInteger(n) && n > 0);
    if (s?.v !== 1 || !getallen(s.nummers) || !getallen(s.gezien) || !Number.isSafeInteger(s.vloer) || !isObject(s.meta) || !isObject(s.tegels)) throw new Error("staat");
    return s;
}
function bewaarStaat(bestand, staat) {
    const deel = `${bestand}.${randomBytes(4).toString("hex")}.deel`;
    try { fs.writeFileSync(deel, JSON.stringify(staat), { mode: 0o600, flush: true }); fs.renameSync(deel, bestand); }
    catch (error) { try { fs.rmSync(deel, { force: true }); } catch { /* only waste */ } throw error; }
}

// Only what the app knows, each value of the kind it should be.
function instellingenUit(x, now) {
    if (!isObject(x) || !Number.isSafeInteger(x.updatedAt) || x.updatedAt > now + 5 * MIN) return null;
    const soorten = { providersOff: "boolean", blocks: "string", labels: "string" }, uit = { updatedAt: x.updatedAt };
    for (const [veld, soort] of Object.entries(soorten)) {
        if (x[veld] !== undefined && !(isObject(x[veld]) && Object.values(x[veld]).every(w => typeof w === soort))) return null;
        uit[veld] = x[veld] ?? {};
    }
    return JSON.stringify(uit).length <= MAX_INSTELLINGEN ? uit : null;
}

// Every event of a Firebase stream: pad and data. Reconnects with a growing pause after a drop. Nothing about the address
// leaves this function: an error of fetch can hold it, so no error is passed on.
export function luister(url, bijBericht, { fetchImpl = fetch, pauze = 2000 } = {}) {
    const ctrl = new AbortController(), eerste = pauze;
    (async () => {
        while (!ctrl.signal.aborted) {
            const begin = Date.now();
            try {
                const r = await fetchImpl(url, { headers: { Accept: "text/event-stream" }, signal: ctrl.signal });
                if (!r.ok) { await r.body?.cancel(); throw new Error("http"); }
                const dec = new TextDecoder();
                let buf = "";
                for await (const chunk of r.body) {
                    buf += dec.decode(chunk, { stream: true });
                    if (buf.length > MAX_STROOM) throw new Error("size");
                    let i;
                    while ((i = buf.indexOf("\n\n")) >= 0) {
                        const ev = buf.slice(0, i); buf = buf.slice(i + 2);
                        const soort = /^event:\s*(put|patch)\s*$/m.exec(ev)?.[1], data = /^data:(.*)$/m.exec(ev)?.[1];
                        if (!soort) continue;
                        let bericht = null;
                        try { bericht = JSON.parse(data); } catch { /* not for us */ }
                        if (typeof bericht?.path === "string") await Promise.resolve().then(() => bijBericht(bericht.path, bericht.data)).catch(() => {});
                    }
                }
            } catch { /* again below */ }
            if (ctrl.signal.aborted) return;
            if (Date.now() - begin > MIN) pauze = eerste;
            await slaap(pauze);
            pauze = Math.min(pauze * 2, MIN);
        }
    })();
    return { close: () => ctrl.abort() };
}
// [name, value] for every child that an event touches; the value only when the event holds all of it.
export function kinderen(pad, data) {
    const [naam, ...rest] = pad.split("/").filter(Boolean);
    if (naam !== undefined) return [[naam, rest.length ? undefined : data]];
    return isObject(data) ? Object.entries(data).map(([k, v]) => k.includes("/") ? [k.split("/")[0], undefined] : [k, v]) : [];
}

// lezer: chrome-lezen.mjs. vraagVerversing(now): asks the measuring Chromes to measure.
// eigen: for the address of one person (personen.mjs); null for the shared one. Then lezer gives only what that person may see,
//   mag() reads the rules again and says whether anything may go out at all, lid() whether the person is still in them,
//   meta() the fields of meta that depend on them, archief(pid) whether that history may be there, and opdracht(x) gets what
//   this person asks about the access itself (uitnodigen.mjs).
export function createDoorgever({ sleutel, dbUrl, bestand, lezer, vraagVerversing, eigen = null, clock = Date.now, fetchImpl = fetch, herkansing = HERKANSING_MS, log = console }) {
    const kluis = createKluis(sleutel), basis = `${dbUrl.replace(/\/$/, "")}/profiles/${kluis.adres}/`;
    let staat = leesStaat(bestand, clock());
    bewaarStaat(bestand, staat);            // cannot be stored: the route stays off
    const vragen = new Map();               // login messages of the screens; only in memory, so a restart starts nothing
    const verstuurd = new Map(), gewist = new Set();
    const archieven = new Map(), ververst = new Map();      // device -> its last refresh: a next message can hold it again
    let tegels = null, app = null, bijGelukt = null, rij = Promise.resolve(), nogEens = false, gemeld = false, allesOp = -Infinity, dicht = false;
    const onderweg = new Set();

    // First on disk, then in memory: what could not be stored did not happen.
    function wijzig(fn) { const nieuw = structuredClone(staat); fn(nieuw); bewaarStaat(bestand, nieuw); staat = nieuw; }

    function zet(tak, inhoud) {
        if (eigen && dicht) return Promise.reject(new Error("dicht"));     // the address may be empty already
        const werk = schrijf(tak, inhoud).finally(() => onderweg.delete(werk));
        onderweg.add(werk);
        return werk;
    }
    async function schrijf(tak, inhoud) {
        const signal = AbortSignal.timeout(15000);
        let body = "null";
        if (inhoud !== null) {
            const n = Math.max((staat.nummers[tak] ?? 0) + 1, clock());
            wijzig(s => { s.nummers[tak] = n; });
            body = JSON.stringify(kluis.sluit(tak, SCHRIJVER, n, inhoud));
        }
        const r = await fetchImpl(`${basis}${tak}.json?print=silent`, { method: "PUT", headers: { "Content-Type": "application/json" }, body, signal });
        await r.body?.cancel();
        if (!r.ok) throw new Error("http");
    }

    function beeld() {
        const namen = [...new Set([...lezer.pids(), ...Object.keys(staat.tegels)])];
        const { meterRefreshAt, ...meta } = staat.meta;
        return { namen, meta: eigen && !eigen.lid() ? { schema: 2, profielen: [] } : { schema: 2, ...meta, ...eigen?.meta(), profielen: namen } };
    }
    function inhouden() {
        const { meta } = beeld();
        return [...Object.entries(lezer.standen()).map(([pid, s]) => [STATUS + pid, JSON.stringify(s)]),
            ...Object.entries(staat.tegels).map(([naam, tekst]) => [STATUS + naam, tekst]), [META, JSON.stringify(meta)]];
    }
    async function ronde() {
        if (eigen && !eigen.mag()) return;
        const { namen } = beeld();
        for (const [tak, eerst] of inhouden()) {
            // For a person: by the rules of this very moment, nothing waits between here and the sending.
            const tekst = !eigen ? eerst : eigen.mag() ? new Map(inhouden()).get(tak) : undefined;
            if (tekst === undefined || verstuurd.get(tak) === tekst) continue;
            verstuurd.delete(tak);
            await zet(tak, JSON.parse(tekst));
            verstuurd.set(tak, tekst); gewist.delete(tak);
        }
        // After the list, so a screen never misses something that the list still names. Their number stays.
        for (const tak of Object.keys(staat.nummers)) {
            const [, naam] = /^(?:server\/status|archief)\/(.+)$/.exec(tak) ?? [];
            if (eigen && !eigen.mag()) return;            // not known who may see what: also nothing goes away
            const blijft = !eigen ? namen.includes(naam) : tak.startsWith("archief/") ? eigen.archief(naam) : beeld().namen.includes(naam);
            if (naam === undefined || blijft || gewist.has(tak)) continue;
            await zet(tak, null);
            gewist.add(tak); verstuurd.delete(tak); archieven.delete(naam);
        }
    }
    // One at a time; what comes meanwhile goes along in the next round. Not sent: again at the next change.
    function stuur() {
        if (nogEens || dicht) return rij;
        nogEens = true;
        return rij = rij.then(async () => {
            nogEens = false;
            for (const pauze of herkansing) {
                if (dicht) return;
                if (await ronde().then(() => true, () => false)) { gemeld = false; bijGelukt?.(); return; }
                if (pauze) await slaap(pauze);
            }
            if (!gemeld) log.error("usage-api: nieuw adres: schrijven mislukt");
            gemeld = true;
        });
    }

    async function leesChromes(pids) { await lezer.lees(pids); await stuur(); }
    lezer.bijStand(() => { stuur(); });      // also when the API read it
    // Gives the names that the event touched, for the tiles at the old address.
    function oudeWijziging(pad, data) {
        const namen = kinderen(pad, data).map(([naam]) => naam), bekend = lezer.pids();
        for (const naam of namen) if (bekend.includes(naam) && !dicht) lezer.straks(naam).catch(() => {});
        return namen;
    }

    async function stuurArchief(pid) {
        const a = archieven.get(pid) ?? { op: -Infinity, tekst: null, bezig: false };
        archieven.set(pid, a);
        if (a.bezig || clock() - a.op < ARCHIEF_TUSSEN_MS || !lezer.pids().includes(pid)) return;
        a.bezig = true;
        try {
            const inhoud = await lezer.archief(pid), tekst = inhoud && JSON.stringify(inhoud);
            if (tekst && tekst !== a.tekst) { await zet(`archief/${pid}`, inhoud); a.tekst = tekst; gewist.delete(`archief/${pid}`); }
            a.op = clock();
        } catch { /* the next request tries again */ } finally { a.bezig = false; }
    }

    // One request of one device. Its number is stored before anything happens, so it counts once, also after a restart.
    function verwerkVerzoek(toestel, bericht) {
        if (eigen && !(eigen.mag() && eigen.lid())) return;
        const now = clock();
        if (!TOESTEL_RE.test(toestel) || !(bericht?.n > (staat.gezien[toestel] ?? staat.vloer)) || bericht.n > now + DAG) return;
        const inhoud = kluis.open(`verzoek/${toestel}`, toestel, bericht, MAX_VERZOEK);
        if (!inhoud) return;
        const vers = at => Number.isSafeInteger(at) && Math.abs(now - at) <= VERZOEK_MAX_MS;
        const instellingen = instellingenUit(inhoud.instellingen, now), ververs = vers(inhoud.ververs) && ververst.get(toestel) !== inhoud.ververs, knop = ververs && inhoud.knop === true;
        wijzig(s => {
            s.gezien[toestel] = bericht.n;
            const clients = { ...s.meta.clients };
            if (isObject(inhoud.toestel)) {
                const { label, name, appVersion, vraag } = inhoud.toestel;
                clients[toestel] = JSON.parse(JSON.stringify({ label: kort(label, 40) ?? "Browser", name: kort(name, 40), appVersion: kort(appVersion, 20), lastSeen: now,
                    vraag: typeof vraag === "string" && VRAAG_RE.test(vraag) ? vraag : undefined }));      // given back: proves to that screen that the server is there now
            }
            if (typeof inhoud.weg === "string") delete clients[inhoud.weg];
            s.meta.clients = Object.fromEntries(Object.entries(clients).filter(([, c]) => now - c.lastSeen <= TOESTEL_MAX_MS).sort(([, a], [, b]) => b.lastSeen - a.lastSeen).slice(0, MAX_TOESTELLEN));
            // A forgotten device leaves its number behind as the lower limit for every unknown one.
            for (const [id, n] of Object.entries(s.gezien).sort(([, a], [, b]) => b - a).slice(MAX_TOESTELLEN * 2)) { delete s.gezien[id]; s.vloer = Math.max(s.vloer, n); }
            if (instellingen && instellingen.updatedAt > (s.meta.dashboardConfig?.updatedAt ?? 0)) s.meta.dashboardConfig = instellingen;
            if (knop) s.meta.meterRefreshAt = inhoud.ververs;        // opening the app asks the Chromes, never the meters
        });
        if (isObject(inhoud.inlogVraag)) {
            for (const [id, vraag] of Object.entries(inhoud.inlogVraag).slice(0, MAX_VRAGEN)) if (ID_RE.test(id) && isObject(vraag)) { vragen.delete(id); vragen.set(id, vraag); }
            for (const id of [...vragen.keys()].slice(0, -MAX_VRAGEN)) vragen.delete(id);
            app?.verwerk().catch(() => {});
        }
        if (eigen && isObject(inhoud.toegang)) eigen.opdracht(inhoud.toegang, toestel);
        if (isObject(inhoud.archief)) for (const [pid, at] of Object.entries(inhoud.archief).slice(0, 50)) if (vers(at)) stuurArchief(pid);
        if (ververs) {
            ververst.set(toestel, inhoud.ververs);
            // The button also repairs what somebody removed or put back at the address.
            if (now - allesOp >= ALLES_TUSSEN_MS) { allesOp = now; verstuurd.clear(); gewist.clear(); for (const a of archieven.values()) a.tekst = null; }
            Promise.resolve(vraagVerversing(now)).catch(() => {});
            if (knop) tegels?.verwerk().catch(() => {});
        }
        stuur();
    }

    // The same four functions as the channel of the old address (inlog.mjs), on the state of the server itself.
    const kanaal = {
        readMeta: async () => ({ meta: structuredClone({ schema: 2, ...staat.meta, ...(vragen.size ? { inlogVraag: Object.fromEntries(vragen) } : {}) }) }),
        async update(fn) {
            const { meta } = await kanaal.readMeta();
            fn(meta);
            const { inlogVraag = {}, schema, ...rest } = meta;
            wijzig(s => { s.meta = rest; });
            for (const id of [...vragen.keys()]) if (!Object.hasOwn(inlogVraag, id)) vragen.delete(id);
            stuur();
            return true;
        },
        leesStatus: async () => new Map(Object.entries(staat.tegels)),
        async zetStatus(naam, status) {
            if (!TEGEL_RE.test(naam)) throw new Error("naam");
            wijzig(s => { if (status) s.tegels[naam] = JSON.stringify(status); else delete s.tegels[naam]; });
            stuur();
        }
    };

    const stromen = [];
    return {
        kanaal, verwerkVerzoek, oudeWijziging, leesChromes, stuur,
        // bijGelukt: called when everything is at the new address.
        koppel(delen) { ({ tegels = null, app = null, bijGelukt = null } = delen); },
        // oudeStatus: address of the old status branch, not for a person. bijNamen: gets the names an event there touched.
        start({ oudeStatus, bijNamen } = {}) {
            if (oudeStatus) stromen.push(luister(oudeStatus, (pad, data) => { bijNamen?.(oudeWijziging(pad, data)); }, { fetchImpl }));
            stromen.push(luister(`${basis}verzoek.json`, (pad, data) => { for (const [toestel, bericht] of kinderen(pad, data)) if (bericht) { try { verwerkVerzoek(toestel, bericht); } catch { log.error("usage-api: nieuw adres: bewaren mislukt"); } } }, { fetchImpl }));
            leesChromes().catch(() => {});
        },
        close() { dicht = true; stromen.forEach(s => s.close()); },
        // For good: after this nothing of here arrives at the address any more.
        async sluitAf() { this.close(); await Promise.allSettled([...onderweg]); },
        rust: () => rij
    };
}

// The login through the app works from both addresses. An attempt belongs to the address its request came from and is only
// answered there; the overview of the logins goes to both. The new address wins if an id is on both.
export function beideKanalen(oud, nieuw, clock = Date.now) {
    const herkomst = new Map();   // attempt id -> { k, op, open }; open: its request is still there
    const noteer = ({ inlogVraag = {}, inlogAntwoord = {} }, k) => {
        for (const id of new Set([...Object.keys(inlogVraag), ...Object.keys(inlogAntwoord)]))
            if (k === nieuw || herkomst.get(id)?.k !== nieuw) herkomst.set(id, { k, op: clock(), open: Object.hasOwn(inlogVraag, id) });
    };
    const van = (lijst, k) => Object.fromEntries(Object.entries(lijst ?? {}).filter(([id]) => herkomst.get(id)?.k === k));

    async function readMeta() {
        // Old not readable: throws, as it always did. Old emptied: the new one goes on without it, unless an attempt from
        // there is running: whether that one was cancelled is then unknown.
        const [o, n] = await Promise.all([oud.readMeta(), nieuw.readMeta()]);
        for (const [id, { op }] of herkomst) if (clock() - op > 2 * 60 * MIN) herkomst.delete(id);
        if (!o && [...herkomst.values()].some(h => h.k === oud && h.open && clock() - h.op < 20 * MIN)) return null;
        const metaOud = o?.meta ?? {}, { meta } = n;
        noteer(meta, nieuw); noteer(metaOud, oud);
        return { meta: { ...meta, inlogStand: !o || JSON.stringify(metaOud.inlogStand) === JSON.stringify(meta.inlogStand) ? meta.inlogStand : undefined,
            inlogVraag: { ...van(metaOud.inlogVraag, oud), ...van(meta.inlogVraag, nieuw) }, inlogAntwoord: { ...van(metaOud.inlogAntwoord, oud), ...van(meta.inlogAntwoord, nieuw) } } };
    }
    // fn on each side by itself; what belongs to the other side is taken out, and nothing is written when nothing changed.
    async function opEen(k, fn) {
        const pas = m => {
            const had = Object.keys(m.inlogAntwoord ?? {});
            fn(m);
            for (const id of Object.keys(m.inlogAntwoord ?? {})) if (!had.includes(id) && herkomst.has(id) && herkomst.get(id).k !== k) delete m.inlogAntwoord[id];
            if (m.inlogAntwoord && !Object.keys(m.inlogAntwoord).length) delete m.inlogAntwoord;
        };
        const meta = (await k.readMeta())?.meta, voor = meta ?? {}, na = structuredClone(voor);
        pas(na);
        const goed = JSON.stringify(na) === JSON.stringify(voor) || (!!meta && await k.update(pas));
        if (goed) for (const id of Object.keys(voor.inlogVraag ?? {})) if (!na.inlogVraag?.[id] && herkomst.get(id)?.k === k) herkomst.get(id).open = false;
        return goed;
    }
    async function update(fn) {
        const goed = await opEen(nieuw, fn);
        return await opEen(oud, fn) && goed;
    }
    return { readMeta, update };
}

// Without the setting null. Not usable (one line in the log): also null; the figures then still come from DevTools only.
export function laadDoorgever({ config, configPath, secrets, lezer, vraagVerversing, log = console, ...rest }) {
    if (config.nieuw_adres !== true) return null;
    const naast = naam => path.resolve(path.dirname(configPath), naam);
    try {
        return createDoorgever({ sleutel: leesSleutel(naast(config.inlog_app?.sleutel_bestand ?? "inlog-sleutel")), dbUrl: secrets.dbUrl, bestand: naast("kluis.json"), lezer, vraagVerversing, log, ...rest });
    } catch { log.error("usage-api: nieuw_adres is niet goed ingesteld en staat uit"); return null; }
}
