/* The second, secret database address with strong encryption: the browser side of agent-api/kluis.mjs and doorgeven.mjs.
   The form (HKDF labels, AES-256-GCM, what is sealed along) is in agent-api/README.md; both sides open the same fixed
   examples in agent-api/test/kluis-voorbeelden.json.

   A device moves over by itself once it has the login key, the server says so in the old meta (nieuwAdres) and the
   server there answers a one-time question of this device. That sign is only a reason to look. From then on a lasting mark says "new
   only": the old pairing is gone from the storage and the cookie, and nothing reads or writes the old address any more.
   Also not without the key: then the app asks for the login link. Only Unpair removes the mark.

   Read: one stream on server/ (settings and figures together). A message counts when it opens and its number is not lower
   than the highest one seen, which survives a reload and holds for all tabs; else the last good one stays.
   Write: this device has one branch of its own, verzoek/<device>. Nobody else writes there, so there is nothing to merge.
   The address is as secret as the key: it goes in no log, error or text. Loaded before app.js. */
const KLUIS_ALLEEN = "lt_kluis_alleen", KLUIS_STAND = "lt_kluis:", KLUIS_VAN = "lt_kluis_van", KLUIS_EIGEN = "lt_kluis_eigen";
const KLUIS_WACHT = "lt_kluis_instellingen", KLUIS_AANBOD = "lt_kluis_aanbod", KLUIS_KLOK = "lt_kluis_klok";
const KLUIS_MIN = 60000, KLUIS_DAG = 24 * 60 * KLUIS_MIN, KLUIS_MAX = 3000000;
const KLUIS_ANTWOORD_MS = 15000, KLUIS_STIL_MS = 10 * KLUIS_MIN;     // waiting for the server before moving over
const KLUIS_ARCHIEF_MS = 30000;       // the server makes the history at most this often
const KLUIS_CONFIG = { kluis: true, enabled: true, provider: "firebase", binId: "-", pairingKey: "-" };   // what isSyncClient() gives

// open: branch -> { n, inhoud }, the last good messages. vers: the stream is connected and up to date.
const kluis = { deur: null, open: new Map(), geladen: null, rij: Promise.resolve(), es: null, vers: false, wachters: [], bijWijziging: null,
    vragen: new Map(), mee: {}, meeOp: 0, basis: null, gevraagdOp: 0, gekekenOp: 0, nee: null, archiefNodig: false, archiefGezien: false, archiefEs: null, archiefOp: 0, archiefKlok: null };

const kluisLees = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
// Once Unpair has begun nothing is stored any more: a message on its way would leave its number behind.
const kluisZet = (k, v) => { if (kluis.weg && v !== null) return false; try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch (e) { return false; } };
const kluisJson = k => { try { return JSON.parse(kluisLees(k)); } catch (e) { return null; } };
const kluisObject = x => !!x && typeof x === "object" && !Array.isArray(x);
// One tab at a time.
const kluisSlot = (naam, werk) => (navigator.locks ? navigator.locks.request(naam, werk) : Promise.resolve().then(werk));

/* ---- the mark ---- */
function kluisAlleen() {
    if (DB.isExtension) return false;
    if (kluisLees(KLUIS_ALLEEN)) return true;
    if (!CookieStorage.get(KLUIS_ALLEEN)) return false;      // some phones empty the storage and keep the cookie
    kluisZet(KLUIS_ALLEEN, "1");
    return true;
}
function kluisOver() {
    const eigen = kluisSchoon(state.dashboardConfig);
    if (!kluisZet(KLUIS_ALLEEN, "1") || kluisLees(KLUIS_ALLEEN) !== "1") return;     // cannot be kept: stay as it was
    if (Object.values(eigen).some(v => Object.keys(v).length)) kluisZet(KLUIS_AANBOD, JSON.stringify(eigen));
    kluisZet(KLUIS_WACHT, null);                   // was for another key
    inlogWacht(null);
    kluisRuimOp();
    location.reload();
}
// Also at every start: an old version in another tab may have put the pairing back.
function kluisRuimOp() {
    CookieStorage.set(KLUIS_ALLEEN, 1);
    kluisZet("lt_sync_client_config", null);
    CookieStorage.remove("lt_sync_client_config");
}
// Unpair.
function kluisVergeet() {
    kluis.weg = true;
    kluisSluit();
    if (kluis.archiefEs) kluis.archiefEs.close();
    try { Object.keys(localStorage).filter(k => k.startsWith("lt_kluis")).forEach(k => localStorage.removeItem(k)); } catch (e) {}
    CookieStorage.remove(KLUIS_ALLEEN);
}
// Another tab moved over, unpaired or got another key: nothing of before stays open here.
window.addEventListener("storage", e => {
    if (e.key === KLUIS_ALLEEN && e.newValue === null) kluis.weg = true;
    if (e.key === KLUIS_ALLEEN || (e.key === INLOG_SLEUTEL && kluisAlleen())) location.reload();
});

/* ---- encryption: same as agent-api/kluis.mjs ---- */
async function kluisDeur(sleutel) {
    const leidAf = async (ikm, doel, lengte) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: inlogTekst(`usage-data-v1:${doel}`) },
        await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), lengte * 8));
    const gegevens = await leidAf(inlogBytes(sleutel), "gegevens", 32), adres = inlogB64(await leidAf(gegevens, "adres", 24)), sleutels = new Map();
    const sleutelVan = tak => {
        if (!sleutels.has(tak)) sleutels.set(tak, leidAf(gegevens, `tak:${tak}`, 32).then(k => crypto.subtle.importKey("raw", k, "AES-GCM", false, ["encrypt", "decrypt"])));
        return sleutels.get(tak);
    };
    const zegel = (tak, s, n, iv) => ({ name: "AES-GCM", iv, additionalData: inlogTekst(JSON.stringify([1, `profiles/${adres}/${tak}`, s, n])) });
    return {
        sleutel, adres, url: tak => `${FIREBASE_DB_URL}/profiles/${adres}/${tak}.json`,
        kenmerk: inlogB64(await leidAf(gegevens, "kenmerk", 9)),     // tells whether what is stored belongs to this key
        async sluit(tak, s, n, inhoud) {
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const d = new Uint8Array(await crypto.subtle.encrypt(zegel(tak, s, n, iv), await sleutelVan(tak), inlogTekst(JSON.stringify(inhoud))));
            let tekst = "";
            for (let i = 0; i < d.length; i += 3000) tekst += inlogB64(d.subarray(i, i + 3000));      // 3000: no padding in between
            return { v: 1, s, n, iv: inlogB64(iv), d: tekst };
        },
        // null for anything that was not sealed for exactly this branch and writer.
        async open(tak, s, b) {
            try {
                if (b.v !== 1 || b.s !== s || !Number.isSafeInteger(b.n) || b.n < 1 || typeof b.d !== "string" || b.d.length > KLUIS_MAX || !/^[A-Za-z0-9_-]+$/.test(b.d) || !/^[A-Za-z0-9_-]{16}$/.test(b.iv)) return null;
                const inhoud = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(zegel(tak, s, b.n, inlogBytes(b.iv)), await sleutelVan(tak), inlogBytes(b.d))));
                return kluisObject(inhoud) ? inhoud : null;
            } catch (e) { return null; }
        }
    };
}
// What the server left at the address of this key: { deur, n }, n its number. "nee": nothing that opens. "fout": no connection.
// It can be old, or put back by somebody: only a reason to ask.
async function kluisKijk(sleutel) {
    try {
        const deur = await kluisDeur(sleutel), r = await fetch(deur.url("server/meta"), { cache: "no-store", signal: AbortSignal.timeout(15000) }), b = r.ok ? await r.json() : null;
        return b && await deur.open("server/meta", "server", b) ? { deur, n: b.n } : r.status >= 500 ? "fout" : "nee";
    } catch (e) { return "fout"; }
}
// True when the server gives back a random question of this moment: it is there now, and this device may write.
function kluisVraagServer({ deur, n: daar }) {
    return kluisSlot("lt_kluis_stuur", async () => {
        const toestel = kluisToestel(), tak = `verzoek/${toestel}`, vraag = inlogB64(crypto.getRandomValues(new Uint8Array(16))), nu = Date.now();
        // A clock that is more than a day ahead: the server would refuse that number.
        const n = kluisNummer(nu > daar + KLUIS_DAG ? daar + 1 : Math.max(nu, daar + 1)), b = await deur.sluit(tak, toestel, n, { toestel: { ...kluisWie(), vraag } });
        if (!await kluisPut(deur, tak, b)) return false;
        return new Promise(klaar => {
            const es = new EventSource(deur.url("server/meta")), stop = uit => { clearTimeout(klok); es.close(); klaar(uit); }, klok = setTimeout(() => stop(false), KLUIS_ANTWOORD_MS);
            es.addEventListener("put", async e => {
                try {
                    const { path, data } = JSON.parse(e.data), meta = path === "/" && await deur.open("server/meta", "server", data);
                    if (meta && meta.clients[toestel].vraag === vraag) stop(true);
                } catch (x) {}
            });
            es.addEventListener("cancel", () => stop(false));
            es.onerror = () => { if (es.readyState === EventSource.CLOSED) stop(false); };
        });
    });
}

/* ---- moving over ---- */
// Called with every document of the old address. Without the sign of the server nothing happens here.
async function kluisAanbod(doc) {
    const sleutel = inlogSleutel(), typt = el => !!el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && !!el.value;
    const bezig = () => !!inlog.poging || !!kluisLees(INLOG_POGING) || !!kluisLees(INLOG_STOP) || typt(document.activeElement);
    if (DB.isExtension || !doc.nieuwAdres || !sleutel || sleutel === kluis.nee || kluisAlleen() || bezig() || Date.now() - kluis.gekekenOp < 10000) return;
    kluis.gekekenOp = Date.now();
    const daar = await kluisKijk(sleutel);
    if (daar === "nee") kluis.nee = sleutel;      // not this key: no more looking until the next start of the app
    if (!daar.deur) return;
    kluis.gekekenOp = Date.now() + KLUIS_STIL_MS;        // no answer: not again for a while
    if (await kluisVraagServer(daar) && !bezig() && inlogSleutel() === sleutel && isSyncClient() && !kluisAlleen()) kluisOver();
}
// A pasted or scanned login link on a device that is on the new address already, or on one without any pairing.
async function kluisNieuweSleutel(sleutel, anders = "This login link does not work") {
    if (kluisAlleen() && sleutel === inlogSleutel()) return;
    const fout = tekst => showToast(`<i class="fa-solid fa-circle-exclamation" style="color:var(--accent-red)"></i> ${tekst}`), daar = await kluisKijk(sleutel);
    if (!daar.deur) return fout(daar === "fout" ? "No connection. Try again" : anders);
    if (!inlogVraag()) return;
    if (!await kluisVraagServer(daar)) return fout("No answer. Try again");
    inlogUit(); inlogVergeet();
    if (kluisZet(INLOG_SLEUTEL, sleutel)) kluisOver();
}

/* ---- what the server sent ---- */
// The door for the key on this device, with what was stored before.
function kluisBinnen() {
    const sleutel = inlogSleutel();
    if (!sleutel) return Promise.reject(new Error("Paste the login link"));
    if (!kluis.geladen || kluis.geladen.sleutel !== sleutel) {
        kluis.geladen = (async () => {
            const deur = await kluisDeur(sleutel), takken = Object.keys(localStorage).filter(k => k.startsWith(KLUIS_STAND));
            if (kluisLees(KLUIS_VAN) !== deur.kenmerk) { takken.forEach(k => kluisZet(k, null)); kluisZet(KLUIS_VAN, deur.kenmerk); }
            kluis.deur = deur; kluis.open.clear();
            for (const k of takken) await kluisUitOpslag(k.slice(KLUIS_STAND.length));
            return deur;
        })();
        kluis.geladen.sleutel = sleutel;
    }
    return kluis.geladen;
}
async function kluisUitOpslag(tak) {
    const b = kluisJson(KLUIS_STAND + tak);
    if (!b || !(b.n > ((kluis.open.get(tak) || {}).n || 0))) return;
    kluis.open.set(tak, { n: b.n, inhoud: b.d ? await kluis.deur.open(tak, "server", b) : null });
}
// True when this is the newest message of that branch.
async function kluisNeem(tak, b) {
    const inhoud = await kluis.deur.open(tak, "server", b);
    if (!inhoud) return false;
    return kluisSlot("lt_kluis", async () => {
        if (!kluisAlleen()) return false;               // unpaired meanwhile
        await kluisUitOpslag(tak);                      // another tab may be further
        const had = kluis.open.get(tak);
        if (had && (b.n < had.n || (b.n === had.n && had.inhoud))) return b.n === had.n;
        kluis.open.set(tak, { n: b.n, inhoud });
        if (tak.startsWith("archief/") || !kluisZet(KLUIS_STAND + tak, JSON.stringify(b))) kluisZet(KLUIS_STAND + tak, JSON.stringify({ n: b.n }));   // large: only the number
        return true;
    });
}
// [branch, message] for everything that an event of a stream holds in full.
function kluisTakken(onder, pad, data) {
    const delen = [onder, ...pad.split("/").filter(Boolean)], uit = [];
    (function loop(tak, x) {
        if (!kluisObject(x)) return;
        if (/^(server\/meta|server\/status\/[^/]+|archief\/[^/]+)$/.test(tak)) uit.push([tak, x]);
        else if (tak.split("/").length < 3) for (const k of Object.keys(x)) loop(`${tak}/${k}`, x[k]);
    })(delen.join("/"), data);
    return uit;
}
const kluisMeta = () => (kluis.open.get("server/meta") || {}).inhoud || null;

// bijEvent: the messages in it, and whether it was sent just now (not what was there when the stream opened). bijLeeg: there is nothing.
function kluisLuister(tak, bijEvent, bijFout, bijLeeg) {
    let begonnen = false;
    const es = new EventSource(kluis.deur.url(tak));
    for (const soort of ["put", "patch"]) es.addEventListener(soort, e => {
        let b = null;
        try { b = JSON.parse(e.data); } catch (x) { return; }
        if (!kluisObject(b) || typeof b.path !== "string") return;
        const nu = begonnen;
        begonnen = true;
        if (bijLeeg && b.path === "/" && b.data === null) return bijLeeg();
        kluis.rij = kluis.rij.then(async () => { if (es.readyState !== EventSource.CLOSED) await bijEvent(kluisTakken(tak, b.path, b.data), nu); }).catch(() => {});
    });
    es.onopen = () => { begonnen = false; };
    es.onerror = () => { if (bijFout) bijFout(es); };       // connects again by itself; no details, they can hold the address
    es.addEventListener("cancel", () => { es.close(); es.onerror(); });
    return es;
}
const kluisMeld = fout => kluis.wachters.splice(0).forEach(w => w(fout));
function kluisSluit() { if (kluis.es) kluis.es.close(); kluis.es = null; kluis.vers = false; }
function kluisStroom(bijWijziging) {
    let wacht = null;
    kluis.bijWijziging = () => { clearTimeout(wacht); wacht = setTimeout(bijWijziging, 150); };
    kluisVerbind();
    return { close: kluisSluit };
}
async function kluisVerbind() {
    if (kluis.es || kluis.verbindt) return;
    kluis.verbindt = true;
    try {
        await kluisBinnen();
        if (navigator.onLine === false) return kluisMeld(new Error("No connection"));     // the event "online" starts it again
        kluis.es = kluisLuister("server", async (takken, nu) => {
            let nieuw = false;
            for (const [tak, b] of takken) {
                const had = (kluis.open.get(tak) || {}).n, goed = await kluisNeem(tak, b);
                if ((kluis.open.get(tak) || {}).n !== had) { nieuw = true; if (nu) kluisKlokVer(b.n); }
                // Up to date once the settings are the newest there are; an old copy of the database is not.
                if (tak === "server/meta" && goed) { if (!kluis.vers) { kluis.vers = true; nieuw = true; kluisAlsnog(); } kluisBijMeta(); kluisHaalArchief(); }
            }
            if (kluis.vers) kluisMeld();
            else kluisMeld(new Error("No new figures"));
            if (nieuw && kluis.bijWijziging) kluis.bijWijziging();
        }, es => { if (kluis.es !== es) return; kluis.vers = false; if (es.readyState === EventSource.CLOSED) kluis.es = null; kluisMeld(new Error("No connection")); }, toegangLeeg);
    } catch (e) { kluisMeld(e); } finally { kluis.verbindt = false; }
}
// The document for the app, from memory. Rejects while there is no connection; the last good figures then stay.
function kluisStaat() {
    return new Promise((klaar, fout) => {
        if (kluis.vers) return klaar();
        const klok = setTimeout(() => fout(new Error("No connection")), 15000);
        kluis.wachters.push(e => { clearTimeout(klok); if (e) fout(e); else klaar(); });
        kluisVerbind();
    }).then(kluisDoc);
}
function kluisDoc() {
    const meta = kluisMeta();
    if (!meta) return null;
    const profielen = {};
    for (const naam of Array.isArray(meta.profielen) ? meta.profielen : []) {
        const status = (kluis.open.get(`server/status/${naam}`) || {}).inhoud;
        if (status) profielen[naam] = status;
    }
    return {
        profiles: placeMeterTiles(profielen, meta.meterTegels), dashboardConfig: kluisInstellingen(), clients: meta.clients || {},
        refreshRequested: false, meterAnsweredAt: meterNumber(meta.meterAntwoordAt) || 0,
        inlogAntwoord: meta.inlogAntwoord || {}, inlogStand: meta.inlogStand, inlogGelezen: true, toegang: meta.toegang, toegangAntwoord: meta.toegangAntwoord, _schema: CS2_SCHEMA
    };
}

/* ---- what this device asks ---- */
// The time of the server: a clock that is wrong here would make it ignore settings and the refresh button.
const kluisNu = () => Math.max(Date.now() + (Number(kluisLees(KLUIS_KLOK)) || 0), ...[...kluis.open.values()].map(x => x.n));
function kluisToestel() {
    const id = pwaDeviceId();
    if (/^[A-Za-z0-9_-]{8,64}$/.test(id) && id !== "dev-unknown") return id;
    const nieuw = "dev-" + inlogB64(crypto.getRandomValues(new Uint8Array(9)));
    kluisZet("lt_pwa_device_id", nieuw);
    return nieuw;
}
// The number of the next message of this device. nu: the time of the server as far as known.
function kluisNummer(nu) {
    const vorig = Number(kluisLees(KLUIS_EIGEN)) || 0, n = Math.max((vorig > nu + KLUIS_DAG ? 0 : vorig) + 1, nu);
    kluisZet(KLUIS_EIGEN, String(n));
    return n;
}
const kluisWie = () => ({ label: pwaDeviceLabel(), appVersion: APP_VERSION, ...(pwaDeviceName() ? { name: pwaDeviceName() } : {}) });
const kluisPut = (deur, tak, b) => fetch(deur.url(tak) + "?print=silent", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b), signal: AbortSignal.timeout(15000) }).then(r => r.ok, () => false);
// vraag: { ververs, knop, weg, archief, inlogVraag, toegang }, all optional. The next message takes the place of this one, so what the
// server may not have seen yet goes along: its settings, and for a short time the rest. The name of this device always does.
async function kluisStuur(vraag = {}) {
    const deur = await kluisBinnen(), toestel = kluisToestel(), tak = `verzoek/${toestel}`;
    const { inlogVraag, ...rest } = vraag;
    for (const [id, b] of Object.entries(inlogVraag || {})) kluis.vragen.set(id, { b, op: Date.now() });
    if (Date.now() - kluis.meeOp > KLUIS_MIN) kluis.mee = {};
    if (Object.keys(rest).length) {
        kluis.mee = { ...kluis.mee, ...rest, ...(rest.archief ? { archief: { ...kluis.mee.archief, ...rest.archief } } : {}) };
        kluis.meeOp = Date.now();
    }
    return kluisSlot("lt_kluis_stuur", async () => {
        for (const [id, { op }] of kluis.vragen) if (Date.now() - op > 2 * KLUIS_MIN) kluis.vragen.delete(id);
        const n = kluisNummer(kluisNu()), wacht = kluisJson(KLUIS_WACHT);
        const b = await deur.sluit(tak, toestel, n, { ...kluis.mee, toestel: kluisWie(),
            ...(wacht ? { instellingen: wacht } : {}), ...(kluis.vragen.size ? { inlogVraag: Object.fromEntries([...kluis.vragen].map(([id, v]) => [id, v.b])) } : {}) });
        kluis.gevraagdOp = Date.now(); kluis.vorigGezien = kluisGezien();
        if (!await kluisPut(deur, tak, b)) throw new Error("No connection");
        return { ok: true };
    });
}
const kluisGezien = () => (((kluisMeta() || {}).clients || {})[kluisToestel()] || {}).lastSeen;
const kluisAlsnog = () => { if (kluisLees(KLUIS_WACHT)) kluisStuur().catch(() => {}); };    // again at the next connection
// The server noted this device just now, so that is its time. Far from ours: what it ignored for that goes again, once.
function kluisBijMeta() {
    const wacht = kluisJson(KLUIS_WACHT), daar = (kluisMeta().dashboardConfig || {}).updatedAt, gezien = kluisGezien();
    if (wacht && daar >= wacht.updatedAt) kluisZet(KLUIS_WACHT, null);
    if (kluisMeta().dashboardConfig) kluisZet(KLUIS_AANBOD, null);
    if (!gezien || gezien === kluis.vorigGezien || Date.now() - kluis.gevraagdOp > 15000) return;
    const { ververs, knop } = kluis.mee;
    kluis.gevraagdOp = 0; kluis.mee = {}; kluis.vragen.clear();      // it has them
    kluisKlok(gezien - Date.now(), ververs ? { ververs, knop } : {});
}
// More than a day ahead: the server refuses everything, so there is no such note. Any message of this moment then tells.
function kluisKlokVer(n) { if (Date.now() + (Number(kluisLees(KLUIS_KLOK)) || 0) - n > KLUIS_DAG) kluisKlok(n - Date.now(), kluis.mee); }
function kluisKlok(verschil, vraag) {
    const was = Number(kluisLees(KLUIS_KLOK)) || 0, is = Math.abs(verschil) > KLUIS_MIN ? verschil : 0, wacht = kluisJson(KLUIS_WACHT);
    if (Math.abs(is - was) < KLUIS_MIN) return;
    kluisZet(KLUIS_KLOK, String(is));
    if (wacht) kluisBewaar(wacht);
    if (!wacht && !Object.keys(vraag).length) return;
    const at = kluisNu();
    if (vraag.ververs && kluis.basis && kluis.basis.meterAskedAt) kluis.basis.meterAskedAt = at;
    kluisStuur({ ...vraag, ...(vraag.ververs ? { ververs: at } : {}), ...(vraag.archief ? { archief: Object.fromEntries(Object.keys(vraag.archief).map(p => [p, at])) } : {}) }).catch(() => {});
}
// Only the button makes the meters measure. basis: what startFastPollingForRemoteSync compares the answer with.
function kluisVervers(basis, knop) {
    const ververs = kluisNu();
    if (knop && (kluisMeta() || {}).meterKnop && meterTileShown()) basis.meterAskedAt = ververs;
    kluis.basis = basis;
    return kluisStuur({ ververs, ...(knop ? { knop: true } : {}) });
}

/* ---- settings: names of tiles, hidden and added tiles, services that are off ---- */
// Only what the server takes.
function kluisSchoon(c) {
    const uit = {};
    for (const [veld, soort] of [["providersOff", "boolean"], ["blocks", "string"], ["labels", "string"]])
        uit[veld] = Object.fromEntries(Object.entries((c || {})[veld] || {}).filter(([, w]) => typeof w === soort));
    return uit;
}
// Of the server, or those of this screen that it does not have yet.
function kluisInstellingen() {
    const daar = (kluisMeta() || {}).dashboardConfig, wacht = kluisJson(KLUIS_WACHT);
    return wacht && !(daar && daar.updatedAt >= wacht.updatedAt) ? wacht : daar || kluisJson(KLUIS_AANBOD) || undefined;
}
function kluisBewaar(c) {
    const daar = ((kluisMeta() || {}).dashboardConfig || {}).updatedAt || 0;
    kluisZet(KLUIS_WACHT, JSON.stringify({ ...kluisSchoon(c), updatedAt: Math.max(kluisNu(), daar + 1) }));
}
// Every change on this screen. While it still has to choose, a change stays here: the rest would go along unasked.
function kluisWijzig(c) {
    if (kluisLees(KLUIS_AANBOD)) return kluisZet(KLUIS_AANBOD, JSON.stringify(kluisSchoon(c)));
    kluisBewaar(c);
    kluisStuur().catch(() => showToast(`<i class="fa-solid fa-circle-exclamation"></i> Not saved yet. No connection`));
}

/* ---- measuring history: about 400 KB, so only when something that shows it comes into view ---- */
function kluisArchief(nogEens) {
    if (nogEens ? !kluis.archiefGezien : kluis.archiefGezien) return;
    kluis.archiefGezien = kluis.archiefNodig = true;
    if (kluis.vers) kluisHaalArchief();
}
async function kluisHaalArchief() {
    const pids = ((kluisMeta() || {}).profielen || []).filter(p => !p.startsWith("meter-"));
    if (!kluis.archiefNodig || !pids.length || Date.now() - kluis.archiefOp < KLUIS_ARCHIEF_MS) return;
    kluis.archiefNodig = false; kluis.archiefOp = Date.now();
    if (!kluis.archiefEs) kluis.archiefEs = kluisLuister("archief", async takken => {
        for (const [tak, b] of takken) {
            const a = await kluisNeem(tak, b) && kluis.open.get(tak).inhoud;
            if (a) _archiveCache[tak.slice(8)] = { logs: Array.isArray(a.logs) ? a.logs : [], threads: Array.isArray(a.threads) ? a.threads : [] };
        }
        if (takken.length && kluis.bijWijziging) kluis.bijWijziging();
    });
    clearTimeout(kluis.archiefKlok);
    kluis.archiefKlok = setTimeout(() => { kluis.archiefEs.close(); kluis.archiefEs = null; }, KLUIS_ARCHIEF_MS);
    const at = kluisNu();
    kluisStuur({ archief: Object.fromEntries(pids.map(p => [p, at])) }).catch(() => {});
}

/* ---- screen: only when something has to be done ---- */
function kluisTeken() {
    const balk = document.getElementById("kluis-balk");
    if (!balk) return;
    const wat = !kluisAlleen() ? "" : !inlogSleutel() ? "sleutel" : kluisLees(KLUIS_AANBOD) && kluis.vers && !(kluisMeta() || {}).dashboardConfig ? "aanbod" : "";
    if (balk.dataset.wat === wat) return;            // keeps what is being typed
    balk.dataset.wat = wat;
    balk.hidden = !wat;
    balk.innerHTML = wat === "sleutel"
        ? `<strong>Paste the login link</strong><input type="text" id="kluis-plak" aria-label="Login link" autocomplete="off" autocapitalize="none" spellcheck="false"><button type="button" class="inlog-knop" id="btn-kluis-scan"><i class="fa-solid fa-qrcode"></i> Scan</button>`
        : wat ? `<strong>Use this screen’s settings on all devices?</strong><button type="button" class="inlog-knop" data-kluis="leeg">No, start empty</button><button type="button" class="inlog-knop hoofd" data-kluis="neem">Use</button>` : "";
}
document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-kluis], #btn-kluis-scan");
    if (!t) return;
    if (t.id === "btn-kluis-scan") return openQRScanner();
    const eigen = kluisJson(KLUIS_AANBOD);
    kluisZet(KLUIS_AANBOD, null);
    if (t.dataset.kluis === "neem" && eigen) kluisWijzig(eigen);
    kluisTeken();
    loadCloudUserData();
});

// At the start of the app, on a device with the mark.
function kluisBegin() {
    kluisRuimOp();
    kluisTeken();
    if (!inlogSleutel()) return;
    // Until the first answer: the last good figures, each with its own measuring time.
    kluisBinnen().then(() => { const doc = kluisDoc(); if (doc && !kluis.vers) kluisToon(doc); }).catch(() => {});
    if (!window.IntersectionObserver) return kluisArchief();
    const kijk = new IntersectionObserver(wie => { if (wie.some(w => w.isIntersecting)) { kijk.disconnect(); kluisArchief(); } });
    ["tab-analytics", "log-feed-list", "card-claude", "card-chatgpt"].map(id => document.getElementById(id)).filter(Boolean).forEach(el => kijk.observe(el));
}
function kluisToon(doc) {
    state.dashboardConfig = normalizeDashboardConfig(doc.dashboardConfig);
    state.cloudProfiles = doc.profiles;
    state.syncStatus = aggregateProfileSyncStatus(doc.profiles);
    updateUI();
}
