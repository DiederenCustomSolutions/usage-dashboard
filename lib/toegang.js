/* Access per person: opening an invite or a code for an own device, and what this device asks about the access itself.
   The form is in agent-api/README.md; the other side is agent-api/uitnodigen.mjs. The screens in Settings are in lib/leden.js.

   A link is <address of the app>#join=<43 characters>.<22 characters>: a one-time code with its own address and seal, and the
   fingerprint of the server key. The code alone gives nothing. This device makes a temporary key pair after a button, and the
   server seals the personal key for that pair, for the first device only. The pair is kept until that key is here, so a closed
   page goes on where it was. On an iPhone the installed app has its own storage: there the same link is pasted or scanned.
   Nothing of this shows until a link is opened or the server sends meta.toegang. Loaded before app.js. */
const TOEGANG_CODE = "lt_uitnodiging", TOEGANG_WEG = "lt_toegang_weg", TOEGANG_SERVER = "lt_kluis_server";   // lt_kluis…: goes with Unpair
const TOEGANG_MS = 2 * 60000, TOEGANG_NOG_EENS_MS = [15000, 35000, 70000];      // no answer: the same question again, and the end
const TOEGANG_FOUTEN = {
    verbinding: "No connection. Try again", stil: "Could not connect. Try again", weg: "This link no longer works", gebruikt: "Already used on another device",
    gesloten: "This link was used or withdrawn", verlopen: "This link has expired", vals: "This link is not from this dashboard", opslag: "Could not save. Try again",
    onbekend: "This is not possible any more", "oud-adres": "Close the old address first"
};
// mij: what the server says about this person, or null. los: the link, when this browser keeps nothing. wachters: { kijk, klaar }.
const toegang = { mij: null, los: null, wachters: new Set() };

let toegangDicht = false;      // the trial sets this while inviting is off

const toegangUit = tekst => (/#join=([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{22})$/.exec(String(tekst).trim()) || [])[1];
const toegangLink = code => `${welkomPagina()}#join=${code}`;
const toegangWillekeur = n => inlogB64(crypto.getRandomValues(new Uint8Array(n)));
// The link that waits here: { code, zelf, server, pub, priv, soort, tot, op }. zelf: a new key for this person, asked from this device.
function toegangWacht() { try { return JSON.parse(welkomLees(TOEGANG_CODE)) || toegang.los; } catch (e) { return toegang.los; } }
function toegangBewaar(p) { toegang.los = p; welkomZet(TOEGANG_CODE, p && JSON.stringify(p)); }

/* ---- the address of a code ---- */
async function toegangPaar() {
    const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    return { pub: inlogB64(new Uint8Array(await crypto.subtle.exportKey("raw", publicKey))), priv: await crypto.subtle.exportKey("jwk", privateKey) };
}
const toegangBezet = p => !!p?.zelf && Date.now() - p.op < 2 * TOEGANG_MS;      // the server takes a question for two minutes
const toegangDeur = p => kluisDeur(p.code.slice(0, 43));
// What is there, for this link and this device: { a } or { fout }.
async function toegangKeur(p, deur, bericht) {
    const a = bericht && await deur.open("server/meta", "server", bericht);
    if (!a || !["open", "gebruikt"].includes(a.stand) || typeof a.server !== "string") return { fout: !p.tot ? "weg" : Date.now() > p.tot ? "verlopen" : "gesloten" };
    const echt = p.server ? a.server === p.server : inlogB64(new Uint8Array(await crypto.subtle.digest("SHA-256", inlogBytes(a.server)))).slice(0, 22) === p.code.slice(44);
    return !echt ? { fout: "vals" } : a.stand === "gebruikt" && a.voor !== p.pub ? { fout: "gebruikt" } : { a };
}
async function toegangKijk(p, deur) {
    try {
        const r = await fetch(deur.url("server/meta"), { cache: "no-store", signal: AbortSignal.timeout(15000) });
        return r.ok ? await toegangKeur(p, deur, await r.json()) : { fout: "verbinding" };
    } catch (e) { return { fout: "verbinding" }; }
}
async function toegangStuur(p, deur, extra = {}) {
    const toestel = kluisToestel(), tak = `verzoek/${toestel}`;
    return kluisPut(deur, tak, await deur.sluit(tak, toestel, kluisNummer(Date.now()), { pub: p.pub, ...extra }));
}
// The answer for this device: { a } or { fout }. vraag: asks, and is asked again while it stays quiet; false when it did not go out.
function toegangAntwoord(p, deur, vraag) {
    return new Promise(klaar => {
        const es = new EventSource(deur.url("server/meta")), klokken = [], stop = uit => { klokken.forEach(clearTimeout); es.close(); klaar(uit); };
        klokken.push(setTimeout(() => stop({ fout: "stil" }), TOEGANG_MS), ...(vraag ? TOEGANG_NOG_EENS_MS.map(ms => setTimeout(vraag, ms)) : []));
        es.addEventListener("put", async e => {
            let b = null;
            try { b = JSON.parse(e.data); } catch (x) { return; }
            if (b.path !== "/") return;
            const k = await toegangKeur(p, deur, b.data).catch(() => ({}));
            // A new key for yourself starts with an empty address.
            if (k.fout ? !(p.zelf && !b.data) : k.a && k.a.stand === "gebruikt") stop(k);
        });
        // It did not go out: the code may have gone since it was opened here, which is not a matter of the connection.
        if (vraag) vraag().then(async ok => { if (!ok) stop({ fout: (await toegangKijk(p, deur)).fout || "verbinding" }); });
    });
}
// The personal key in the answer, or null.
async function toegangOpen(p, deur, a) {
    try {
        const ecdh = { name: "ECDH", namedCurve: "P-256" }, priv = await crypto.subtle.importKey("jwk", p.priv, ecdh, false, ["deriveBits"]);
        const geheim = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", inlogBytes(a.server), ecdh, false, []) }, priv, 256);
        const slot = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: inlogTekst(`usage-uitnodiging-v1|${deur.adres}|${a.voor}|${a.server}`) },
            await crypto.subtle.importKey("raw", geheim, "HKDF", false, ["deriveBits"]), 256);
        const uit = await (await kluisDeur(inlogB64(new Uint8Array(slot)))).open("sleutel", "server", a.sleutel);
        return uit && /^[A-Za-z0-9_-]{43}$/.test(uit.sleutel) ? uit : null;
    } catch (e) { return null; }
}
// Keeps the key, tells the server so, and starts again on the own address. Gives a reason when that did not work.
async function toegangNeem(p, deur, a) {
    const uit = await toegangOpen(p, deur, a);
    if (!uit) return "vals";
    // All of it is kept, or everything stays as it was.
    const alleen = kluisAlleen(), nieuw = [[INLOG_SLEUTEL, uit.sleutel], [TOEGANG_SERVER, a.server], [KLUIS_ALLEEN, "1"]], was = nieuw.map(([k]) => [k, kluisLees(k)]);
    if (!nieuw.every(([k, v]) => kluisZet(k, v) && kluisLees(k) === v)) { was.forEach(([k, v]) => kluisZet(k, v)); return "opslag"; }
    inlogUit();
    await toegangStuur(p, deur, { klaar: true });      // did not arrive: the code ends by itself
    toegangBewaar(null); welkomZet(TOEGANG_WEG, null);
    if (p.soort === "persoon") welkomZet(WELKOM, JSON.stringify({ stap: "account" }));
    if (alleen) state.dashboardConfig = null;     // of the access before this one: not to be offered here
    kluisOver();
}

/* ---- opening a link ---- */
// From the address bar, a field, the clipboard or the camera.
function toegangKrijg(code) {
    if (DB.isExtension) return;
    const nu = toegangWacht();
    if (toegangBezet(nu)) return welkomFout("Your new key is on its way");
    if (nu?.code !== code) toegangBewaar({ code });
    toegangVenster();
}
function toegangAdres() {
    const code = toegangUit(location.hash);
    if (!code) return;
    // Out of sight and out of the history of this tab. The browser may keep the visit itself: the code works once and ends by itself.
    history.replaceState(history.state, "", location.pathname + location.search);
    if (!toegangBezet(toegangWacht()) && toegangWacht()?.code !== code) toegangBewaar({ code });
}
// In the trial the installation comes first (v2/wizard.js); it opens this when it is done.
const toegangWizard = () => document.documentElement.classList.contains("wizard-aan") && document.body.classList.contains("koppelscherm");
// Inviting is off: says so and keeps nothing. Who pressed Join before that goes on.
function toegangWeiger() {
    const p = toegangWacht();
    if (!toegangDicht || !p || p.zelf || p.pub) return false;
    toegangBewaar(null);
    document.getElementById("uitnodiging-venster")?.remove();
    const v = document.createElement("dialog");
    v.id = "uitnodiging-venster";
    v.className = "inlog-venster";
    v.innerHTML = '<h3>Invites are not available yet</h3><div class="inlog-knoppen"><button type="button" class="inlog-knop hoofd">Close</button></div>';
    v.querySelector("button").addEventListener("click", () => v.remove());
    document.body.append(v);
    v.showModal();
    return true;
}
async function toegangVenster() {
    if (toegangWeiger()) return;
    const p = toegangWacht();
    if (!p || p.zelf || toegangWizard()) return;
    document.getElementById("uitnodiging-venster")?.remove();
    const v = document.createElement("dialog"), knop = (wat, tekst, soort = "") => `<button type="button" class="inlog-knop ${soort}" data-uitnodiging="${wat}">${tekst}</button>`;
    v.id = "uitnodiging-venster";
    v.className = "inlog-venster";
    v.setAttribute("aria-label", "Invite");
    const toon = (titel, tekst, ...knoppen) => { v.innerHTML = `<h3>${titel}</h3>${tekst}${knoppen.length ? `<div class="inlog-knoppen">${knoppen.join("")}</div>` : ""}`; v.querySelector(".hoofd")?.focus(); };
    const druk = tekst => toon(tekst, '<p role="status"><i class="fa-solid fa-spinner fa-spin"></i> One moment…</p>');
    const weg = () => { toegangBewaar(null); v.remove(); };
    const fout = code => ["verbinding", "stil", "opslag"].includes(code)
        ? toon("Not connected", `<p class="inlog-fout" role="alert">${TOEGANG_FOUTEN[code]}</p>`, knop("later", "Close"), knop("kijk", "Try again", "hoofd"))
        : toon(TOEGANG_FOUTEN[code] || TOEGANG_FOUTEN.weg, "<p>Ask for a new link</p>", knop("weg", "Close", "hoofd"));
    async function kijk() {
        druk("Opening the link");
        const deur = await toegangDeur(p), { a, fout: waarom } = await toegangKijk(p, deur);
        if (!v.isConnected) return;
        if (!a) return fout(waarom);
        if (a.stand === "gebruikt" || p.pub) return neem(deur, a);       // asked before: goes on
        Object.assign(p, { tot: a.tot, soort: a.soort });
        toegangBewaar(p);
        toon(a.soort === "persoon" ? `Join ${escapeHtmlSafe(a.groep || "")}` : "Add this device", `<p>Your name: <strong>${escapeHtmlSafe(a.naam || "")}</strong></p>${a.soort === "persoon" ? "<p>Members see your account name</p>" : ""}${isSyncClient() ? "<p>This replaces the access on this device</p>" : ""}`,
            knop("weg", "Cancel"), knop("ja", a.soort === "persoon" ? "Join" : "Add", "hoofd"));
    }
    async function neem(deur, a) {
        druk(p.soort === "toestel" ? "Adding this device" : "Joining");
        if (!p.pub) { Object.assign(p, await toegangPaar()); toegangBewaar(p); }
        const k = a?.stand === "gebruikt" ? { a } : await toegangAntwoord(p, deur, () => toegangStuur(p, deur));
        const waarom = k.fout || await toegangNeem(p, deur, k.a);
        if (waarom && v.isConnected) fout(waarom);
    }
    v.addEventListener("cancel", e => { e.preventDefault(); if (v.querySelector("[data-uitnodiging=weg]")) weg(); else if (v.querySelector("[data-uitnodiging=later]")) v.remove(); });
    v.addEventListener("click", async e => {
        const k = e.target.closest("[data-uitnodiging]"), wat = k?.dataset.uitnodiging;
        if (k) k.disabled = true;       // once: every press would make another pair of keys
        if (wat === "weg") weg();
        else if (wat === "later") v.remove();
        else if (wat === "kijk") kijk();
        else if (wat === "ja") neem(await toegangDeur(p));
    });
    document.body.append(v);
    v.showModal();
    kijk();
}
// One press on the start screen: what is in the field, or else what was copied.
async function toegangPlak() {
    const veld = document.getElementById("invite-input-url");
    let tekst = veld.value.trim();
    if (!tekst) try { tekst = await navigator.clipboard.readText(); } catch (e) { return veld.focus(); }
    veld.value = "";
    const code = toegangUit(tekst);
    if (code) toegangKrijg(code); else welkomFout("That is not an invite link.");
}
toegangAdres();
window.addEventListener("hashchange", () => { if (toegangUit(location.hash)) { toegangAdres(); toegangVenster(); } });
window.addEventListener("load", () => {
    if (DB.isExtension) return;
    document.getElementById("start-weg").hidden = !welkomLees(TOEGANG_WEG);
    document.getElementById("btn-open-invite").addEventListener("click", toegangPlak);
    if (toegangWacht()?.zelf) toegangZelfVerder(); else toegangVenster();
});
for (const soort of ["paste", "input"]) document.addEventListener(soort, e => {
    const code = toegangUit(soort === "paste" ? e.clipboardData?.getData("text/plain") || "" : e.target.type === "text" ? e.target.value : "");
    if (!code || DB.isExtension) return;
    if (soort === "paste") e.preventDefault(); else e.target.value = "";
    toegangKrijg(code);
});

/* ---- what the server says about this person ---- */
function toegangVerwerk(doc) {
    toegang.mij = (kluisAlleen() && doc.toegang) || null;
    if (toegang.mij && !kluisLees(TOEGANG_SERVER)) kluisZet(TOEGANG_SERVER, toegang.mij.server);
    for (const w of [...toegang.wachters]) if (w.kijk(doc)) { toegang.wachters.delete(w); w.klaar(true); }
    groepenNeem(toegang.mij ? toegang.mij.groepen : null);
    ledenTeken();
}
// True when a document comes in that fits, false when it takes too long.
function toegangTot(kijk, ms) {
    return new Promise(klaar => { const w = { kijk, klaar }; toegang.wachters.add(w); setTimeout(() => { if (toegang.wachters.delete(w)) klaar(false); }, ms); });
}
// Asks one thing about the access. null: done; else the reason.
async function toegangVraag(doe, rest = {}, id = toegangWillekeur(16)) {
    const begonnen = Date.now();
    let fout = null;
    const antwoord = d => { const a = d.toegangAntwoord && d.toegangAntwoord[id]; if (a) fout = a.fout || null; return !!a; };
    const stuur = () => kluisStuur({ toegang: { id, op: kluisNu(), doe, ...rest } }).then(() => true, () => false);
    let weg = await stuur();
    if (!weg) { await new Promise(r => setTimeout(r, 2000)); weg = await stuur(); }
    if (!weg) { delete kluis.mee.toegang; return "verbinding"; }
    let klaar = antwoord({ toegangAntwoord: (kluisMeta() || {}).toegangAntwoord });
    for (const ms of [...TOEGANG_NOG_EENS_MS, TOEGANG_MS]) {
        if (klaar || (klaar = await toegangTot(antwoord, Math.max(0, begonnen + ms - Date.now())))) break;
        if (ms !== TOEGANG_MS) await stuur();
    }
    delete kluis.mee.toegang;
    return klaar ? fout : "stil";
}

/* ---- a new key for this person, on this device ---- */
// Until the server refuses, it may still have done it. So the same question goes on, also after the page was closed.
async function toegangNieuweSleutel() {
    const nu = toegangWacht(), p = nu?.zelf ? nu : { zelf: true, id: toegangWillekeur(16), code: toegangWillekeur(32), server: kluisLees(TOEGANG_SERVER), ...await toegangPaar() };
    toegangBewaar({ ...p, op: Date.now() });
    // Refused: that is said at the old address. Done: only at the address of the code.
    const deur = await toegangDeur(p), k = await Promise.race([toegangAntwoord(p, deur),
        toegangVraag("sleutel", { code: p.code, pub: p.pub }, p.id).then(fout => (!fout || fout === "stil" ? new Promise(() => {}) : { fout }))]);
    if (k.a) return toegangNeem(p, deur, k.a);
    if (!["stil", "verbinding"].includes(k.fout)) toegangBewaar(null);
    return k.fout;
}
async function toegangZelfVerder() {
    const p = toegangWacht(), deur = await toegangDeur(p);
    let k = await toegangKijk(p, deur);
    if (k.fout === "verbinding") return;
    if (!k.a && await toegangLeeft() !== false && !toegangBezet(p)) return toegangBewaar(null);      // it never got there
    if (!k.a) k = await toegangAntwoord(p, deur);
    if (k.a) return toegangNeem(p, deur, k.a);
    if (await toegangLeeft() !== false) return;
    toegangBewaar(null);
    toegangLeeg();
}
// Is there anything at the own address? null: no connection, so not known.
async function toegangLeeft() {
    try {
        const r = await fetch((await kluisBinnen()).url("server/meta"), { cache: "no-store", signal: AbortSignal.timeout(15000) });
        return r.ok ? await r.json() !== null : null;
    } catch (e) { return null; }
}
// The address of this person is empty: removed, or a new key was made somewhere else. Nothing of it stays here.
async function toegangLeeg() {
    if (!kluisAlleen() || !kluisLees(TOEGANG_SERVER) || toegangWacht()?.zelf || await toegangLeeft() !== false) return;
    inlogVergeet(); welkomKlaar(); kluisVergeet();
    ["lt_users", "lt_groep", "ud_usage_model"].forEach(k => welkomZet(k, null));
    welkomZet(TOEGANG_WEG, "1");
    location.reload();
}
