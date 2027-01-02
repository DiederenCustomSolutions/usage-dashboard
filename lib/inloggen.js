/* Logging in to an account from the app, without a terminal. The server (agent-api/inlog-app.mjs) runs the official
   login of Codex or Antigravity; this shows its link and code and passes a pasted code on. Never asks for a password.
   Messages travel through meta (the existing stream) as AES-256-GCM with a key per attempt, derived from the login
   key. That key arrives as the text usage-login:?<pairing>#lk=<key>, pasted or scanned inside the app. It is no web
   address on purpose: a browser would keep it in its history and share that with other devices.
   Loaded before app.js; uses its helpers only when something is clicked or received. */
const INLOG_SLEUTEL = "lt_inlog_sleutel", INLOG_POGING = "lt_inlog_poging", INLOG_STOP = "lt_inlog_stop", INLOG_NIEUW = "lt_inlog_nieuw", INLOG_JA = "lt_inlog_ja";
const INLOG_ANTWOORD_MS = 45000;      // no answer from the server to a start or a code
const INLOG_NAAM_RE = /^[a-z][a-z0-9-]{1,23}$/;
// Only the official pages; anything else is not shown as a link.
const INLOG_LINK_RE = /^https:\/\/(auth\.openai\.com|accounts\.google\.com)\//;
// Claude later: set beschikbaar here and add it to DIENSTEN in agent-api/inlog-app.mjs.
const INLOG_DIENSTEN = {
    codex: { naam: "Codex", van: "ChatGPT account", tegel: "chatgpt", beschikbaar: true },
    antigravity: { naam: "Antigravity", van: "Google account", tegel: "antigravity", beschikbaar: true },
    claude: { naam: "Claude", van: "", tegel: "claude", beschikbaar: false }
};
// One for every reason in agent-api/inlog-app.mjs (checked by its test); verbinding, server and sleutel also come from here.
const INLOG_FOUTEN = {
    naam: "Use 2–24 letters, digits or -", bestaat: "Name already exists", bezig: "Another login is still running",
    code: "Code not accepted. Get a new one", verlopen: "Time is up. Try again", geannuleerd: "Login was cancelled",
    account: "Wrong account. Use the original one", dubbel: "Account was already added", onbekend: "This account no longer exists",
    dienst: "Service is not set up on the server", programma: "The login program stopped. Try again",
    apparaatcode: "Enable device code login in ChatGPT", controle: "Could not check the account. Try again",
    opslag: "Could not save. Check the server disk", afgebroken: "The server restarted. Try again",
    gewijzigd: "Account settings changed. Try again", config: "Check config.json on the server",
    verbinding: "No connection. Try again", server: "Server does not respond", sleutel: "Paste the login link in Settings"
};

// poging: { id, n, gezien, wie, tot } and what the server said last: stap (start, inloggen, controle, gelukt, fout), link,
// code, fout. Own to this side: wacht (a message is on its way) and storing (it did not arrive; the attempt itself goes on).
// nieuweSleutel: a key that still has to be asked about. mag: this server has a use for the key (login or lib/kluis.js).
const inlog = { nieuweSleutel: null, poging: null, logins: [], standOp: 0, aan: false, mag: false, klok: null, getoond: "", rij: Promise.resolve() };
const inlogKlaar = p => ["gelukt", "fout"].includes(p.stap);

/* ---- login key ---- */
const inlogUitLink = tekst => (/^usage-login:(?:\?[^#\s]*)?#lk=([A-Za-z0-9_-]{43})$/.exec(String(tekst).trim()) || [])[1];
// Every pasted or scanned login key goes through here. The device does not have the key yet: inlogVraagSleutel asks, once
// the server says that logging in is on. Until then it waits in this tab, also when the page reloads (naHerladen: only after
// that). The key belongs to the pairing: a replaced pairing takes the old key along. gevraagd: the invite already asked.
function inlogNeemSleutel(url, nieuweKoppeling, naHerladen, koppelt = naHerladen, gevraagd = false) {
    const nieuw = inlogUitLink(url);
    if (nieuweKoppeling) { inlogUit(); inlogVergeet(); }
    if (nieuw || koppelt) inlogWacht(nieuw, gevraagd);        // pairing without a key: what waited came from another link
    inlog.nieuweSleutel = naHerladen ? null : nieuw || inlogWachtend();
    return !!nieuw;
}
function inlogWachtend() { try { return sessionStorage.getItem(INLOG_NIEUW); } catch (e) { return null; } }
function inlogWacht(sleutel, ja) { try { for (const [naam, waarde] of [[INLOG_NIEUW, sleutel], [INLOG_JA, ja && sleutel]]) if (waarde) sessionStorage.setItem(naam, waarde); else sessionStorage.removeItem(naam); } catch (e) {} }
function inlogAlGevraagd(sleutel) { try { return sessionStorage.getItem(INLOG_JA) === sleutel; } catch (e) { return false; } }
const inlogVraag = () => confirm([inlogSleutel() ? "Replace the login key?" : "Add the login key?", "This device can then log in to accounts.", "Continue only if you made this link yourself."].join("\n"));
// Stores the key, as kluisNieuweSleutel does. Always asks, also for the first one; for an invite its own window did.
function inlogVraagSleutel() {
    const nieuw = inlog.nieuweSleutel, gevraagd = nieuw && inlogAlGevraagd(nieuw);
    inlog.nieuweSleutel = null;
    if (nieuw) inlogWacht(null);
    if (!inlog.mag || !nieuw || nieuw === inlogSleutel() || !(gevraagd || inlogVraag())) return;
    inlogUit(); inlogVergeet();                     // what is open was sent with the old key
    try { localStorage.setItem(INLOG_SLEUTEL, nieuw); } catch (e) { return; }
    if (!gevraagd) showToast(`<i class="fa-solid fa-key"></i> Login key added.`);
}
function inlogSleutel() { try { return localStorage.getItem(INLOG_SLEUTEL); } catch (e) { return null; } }
function inlogVergeet() { try { localStorage.removeItem(INLOG_SLEUTEL); localStorage.removeItem(INLOG_POGING); localStorage.removeItem(INLOG_STOP); } catch (e) {} inlogWacht(null); }
// Pasted anywhere in the app: the key never shows in a field and leaves the clipboard.
document.addEventListener("paste", e => {
    const tekst = e.clipboardData ? e.clipboardData.getData("text/plain").trim() : "";
    if (!inlogUitLink(tekst) || DB.isExtension) return;
    e.preventDefault();
    navigator.clipboard?.writeText("").catch(() => {});
    handleQRResult(tekst);
});
// Some phone keyboards put text in without a paste.
document.addEventListener("input", e => {
    if (!["inlog-plak", "kluis-plak"].includes(e.target.id) || !inlogUitLink(e.target.value)) return;
    const tekst = e.target.value.trim();
    e.target.value = "";
    handleQRResult(tekst);
});
// #login-key (no secret, used by the shortcut on the pc): to the field for the login link, also on a device without a pairing.
function inlogNaarVeld() {
    const gekoppeld = isSyncClient(), vraagt = document.getElementById("kluis-plak");
    if (location.hash !== "#login-key" || (gekoppeld && !inlog.mag && !vraagt)) return;
    history.replaceState(history.state, "", location.pathname + location.search);
    const veld = vraagt || document.getElementById(gekoppeld ? "inlog-plak" : "pairing-input-url");
    if (vraagt) document.querySelector('[data-tab="tab-dashboard"]').click();
    else if (gekoppeld) document.querySelector('[data-tab="tab-settings"]').click();
    else veld.closest("details").open = true;
    veld.scrollIntoView({ block: "center" });
    veld.focus();
}
window.addEventListener("load", inlogNaarVeld);
window.addEventListener("hashchange", inlogNaarVeld);

/* ---- encryption: same as agent-api/inlog-geheim.mjs ---- */
const inlogTekst = s => new TextEncoder().encode(s);
const inlogB64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const inlogBytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

async function inlogSleutelVoor(id, richting) {
    const basis = await crypto.subtle.importKey("raw", inlogBytes(inlogSleutel()), "HKDF", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: inlogTekst(id), info: inlogTekst(`usage-inlog-v1:${richting}`) },
        basis, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function inlogVersleutel(id, richting, n, inhoud) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const d = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: inlogTekst(`${richting}|${id}|${n}`) },
        await inlogSleutelVoor(id, richting), inlogTekst(JSON.stringify(inhoud)));
    return { n, iv: inlogB64(iv), d: inlogB64(new Uint8Array(d)) };
}
async function inlogOntsleutel(id, richting, bericht) {
    try {
        const open = await crypto.subtle.decrypt({ name: "AES-GCM", iv: inlogBytes(bericht.iv), additionalData: inlogTekst(`${richting}|${id}|${bericht.n}`) },
            await inlogSleutelVoor(id, richting), inlogBytes(bericht.d));
        return JSON.parse(new TextDecoder().decode(open));
    } catch (e) { return null; }
}

/* ---- one attempt ---- */
// The phone may close the app while the login page is open: the attempt (no link, no code) survives that.
function inlogOnthoud() {
    const p = inlog.poging;
    try {
        if (p && p.id && !inlogKlaar(p)) localStorage.setItem(INLOG_POGING, JSON.stringify({ id: p.id, n: p.n, wie: p.wie, tot: p.tot }));
        else localStorage.removeItem(INLOG_POGING);
    } catch (e) {}
}

function inlogZet(wijziging) {
    if (!inlog.poging) return;
    Object.assign(inlog.poging, wijziging);
    inlogOnthoud();
    inlogGrens();
    inlogTeken();
}

// One time limit per attempt, no polling: for the next answer, or for the attempt itself.
function inlogGrens() {
    clearTimeout(inlog.klok);
    const p = inlog.poging;
    if (!p || !p.id || inlogKlaar(p)) return;
    const over = Math.max(0, p.tot + 15000 - Date.now()), opAntwoord = (p.stap === "start" || p.wacht) && !p.storing && over > INLOG_ANTWOORD_MS;
    inlog.klok = setTimeout(() => {
        if (inlog.poging !== p) return;
        if (opAntwoord) return inlogZet({ storing: "server", wacht: false });
        inlogStop(p);
        inlogZet({ stap: "fout", fout: "verlopen", storing: null, wacht: false });
    }, opAntwoord ? INLOG_ANTWOORD_MS : over);
}

// All messages go out one after the other, so a retried start never overtakes a later cancel.
const inlogRij = werk => (inlog.rij = inlog.rij.catch(() => {}).then(werk));
async function inlogSchrijf(id, n, inhoud) {
    const bericht = await inlogVersleutel(id, "app", n, inhoud);
    if (kluisAlleen()) {
        if (!inlog.aan) throw new Error("read");
        return kluisStuur({ inlogVraag: { [id]: bericht } });
    }
    const res = await cs2UpdateEnc(isSyncClient(), "meta", m => {
        if (!m.inlogStand) throw new Error("read");     // not readable, or switched off: never write over the rest
        m.inlogVraag = { ...(m.inlogVraag || {}), [id]: bericht };
        return m;
    });
    if (!res || !res.ok) throw new Error("write");
}

// Cancels that the server has not received yet: { id: n }. Kept until written, and always sent before anything else.
function inlogStops() { try { return JSON.parse(localStorage.getItem(INLOG_STOP)) || {}; } catch (e) { return {}; } }
function inlogZetStops(stops) { try { if (Object.keys(stops).length) localStorage.setItem(INLOG_STOP, JSON.stringify(stops)); else localStorage.removeItem(INLOG_STOP); } catch (e) {} }
async function inlogStuurStops() {
    for (const [id, n] of Object.entries(inlogStops())) {
        await inlogSchrijf(id, Math.max(n + 1, Date.now()), { type: "stop" });
        const stops = inlogStops();
        delete stops[id];
        inlogZetStops(stops);
    }
}
function inlogStop(p) {
    inlogZetStops({ ...inlogStops(), [p.id]: p.n });
    inlogRij(inlogStuurStops).catch(() => {});      // again at the next change in the stream
}

async function inlogStuur(p, inhoud) {
    try {
        await inlogRij(async () => {
            await inlogStuurStops();
            if (inlog.poging !== p) return;          // closed in the meantime
            p.n = Math.max(p.n + 1, Date.now());
            inlogOnthoud();
            await inlogSchrijf(p.id, p.n, inhoud);
        });
    } catch (e) { if (inlog.poging === p && !inlogKlaar(p)) inlogZet({ storing: "verbinding", wacht: false }); }
}
const inlogVraagStart = p => inlogStuur(p, { type: "start", ...(p.wie.account ? { account: p.wie.account } : toegang.mij ? { soort: p.wie.soort, ...(p.wie.groep ? { groep: p.wie.groep } : {}) } : { naam: p.wie.naam, soort: p.wie.soort }) });

// wie: { naam, soort } for a new user, { soort, groep } with access per person (the server gives the name), { account, naam, soort } to log in again.
function inlogStart(wie) {
    const p = inlog.poging = { id: inlogB64(crypto.getRandomValues(new Uint8Array(16))), n: 0, gezien: 0, wie, tot: Date.now() + 16 * 60000 };
    inlogZet({ stap: "start" });
    inlogVraagStart(p);
}

// After a message that did not arrive: the same attempt goes on where the server is, never a second one.
function inlogVerder() {
    const p = inlog.poging;
    inlogZet({ storing: null });
    if (p.stap === "start") inlogVraagStart(p);      // the server starts an id only once
    loadCloudUserData();
}

function inlogSluit() {
    const p = inlog.poging;
    clearTimeout(inlog.klok);
    inlog.poging = null;
    if (p && p.id && !inlogKlaar(p)) inlogStop(p);
    inlogOnthoud();
    inlogTeken();
    // A new account is in no group yet: show it.
    if (p?.stap === "gelukt" && !p.wie.account && actieveGroep()) kiesWeergave(null);
    welkomNaLogin(p);
}

/* ---- profile menu ---- */
// With this on, "Add user" is the only choice in the menu. The Chrome route is still needed for services without a
// login here, so its buttons and panels move to Settings, and back when this goes off.
function inlogMenu(aan) {
    const knop = document.getElementById("btn-inlog-nieuw"), vak = document.getElementById("settings-chrome");
    if (!knop || !vak || vak.hidden === !aan) return;
    const zet = (plaats, ...ids) => ids.map(id => document.getElementById(id)).filter(Boolean).forEach(plaats);
    const boven = ["btn-open-add-profile", "btn-open-onboarding-sidebar"], onder = ["btn-open-add-measuring", "add-measuring-panel", "add-profile-panel"];
    knop.style.display = aan ? "" : "none";
    vak.hidden = !aan;
    if (aan) zet(el => vak.append(el), ...boven, ...onder);
    else { zet(el => knop.before(el), ...boven); zet(el => knop.parentElement.append(el), ...onder); }
}

/* ---- from the stream: called for every read of meta ---- */
// Switched off at the server: nothing of it stays on the screen, and nothing is written any more.
function inlogUit() {
    inlog.standOp = 0;
    if (inlog.logins.length) { inlog.logins = []; renderMultiProfileCards(); }
    if (inlog.poging) { clearTimeout(inlog.klok); inlog.poging = null; inlogTeken(); }
    try { localStorage.removeItem(INLOG_POGING); localStorage.removeItem(INLOG_STOP); } catch (e) {}
}
async function inlogVerwerk(doc) {
    if (!doc.inlogGelezen) return;
    inlog.aan = !!doc.inlogStand;
    inlog.mag = inlog.aan || !!doc.nieuwAdres || kluisAlleen();
    inlogMenu(inlog.aan && (!toegang.mij || toegang.mij.groepen.length > 0));
    document.getElementById("inlog-koppel").hidden = !inlog.mag;
    inlogNaarVeld();
    if (!inlog.aan) inlogUit();
    inlogVraagSleutel();
    if (inlog.aan && inlogSleutel() && !inlog.poging) inlogHervat();      // before the next step: an attempt goes on first
    welkomVerder();
    if (!inlog.aan || !inlogSleutel()) return;
    if (Object.keys(inlogStops()).length) inlogRij(inlogStuurStops).catch(() => {});

    if (doc.inlogStand.n > inlog.standOp) {
        const stand = await inlogOntsleutel(doc.inlogStand.id, "stand", doc.inlogStand);
        if (stand && Array.isArray(stand.logins) && doc.inlogStand.n > inlog.standOp) {
            inlog.standOp = doc.inlogStand.n;
            inlog.logins = stand.logins;
            renderMultiProfileCards();     // also draws the small tiles
        }
    }
    const p = inlog.poging, bericht = p && doc.inlogAntwoord && doc.inlogAntwoord[p.id];
    if (!bericht || inlogKlaar(p) || !(bericht.n > p.gezien)) return;
    const a = await inlogOntsleutel(p.id, "server", bericht);
    if (!a || inlog.poging !== p || !(bericht.n > p.gezien)) return;
    p.gezien = bericht.n;
    if (a.stap === "inloggen") {
        if (!INLOG_LINK_RE.test(a.link || "")) return;
        inlogZet({ stap: "inloggen", link: a.link, code: a.code, plakken: !!a.plakken, tot: a.tot, storing: null, wacht: false });
    } else inlogZet({ stap: a.stap, fout: a.fout, link: null, code: null, storing: null, wacht: false });
}

function inlogHervat() {
    let oud = null;
    try { oud = JSON.parse(localStorage.getItem(INLOG_POGING)); } catch (e) {}
    if (!oud || !oud.id) return;
    if (!(oud.tot > Date.now())) { try { localStorage.removeItem(INLOG_POGING); } catch (e) {} return; }
    inlog.poging = { ...oud, gezien: 0 };
    inlogZet({ stap: "start" });
}

/* ---- screen ---- */
const inlogKnop = (actie, tekst, soort = "") => `<button type="button" class="inlog-knop ${soort}" data-inlog="${actie}">${tekst}</button>`;

// Pure: the content of the window.
function inlogHTML(p) {
    const wie = p.wie || {}, dienst = INLOG_DIENSTEN[wie.soort], mij = !wie.account && toegang.mij;
    const titel = `<h3>${wie.naam && p.stap !== "vraag" ? `${escapeHtmlSafe(wie.naam)} · ${dienst ? dienst.naam : ""}` : p.zelf ? "Add your own account" : mij ? "Add account" : "Add user"}</h3>`;
    const fout = p.fout ? `<p class="inlog-fout" role="alert">${INLOG_FOUTEN[p.fout] || "Login failed"}</p>` : "";
    const wacht = tekst => `${titel}<p role="status"><i class="fa-solid fa-spinner fa-spin"></i> ${tekst}</p><div class="inlog-knoppen">${inlogKnop("sluit", "Cancel")}</div>`;
    const mislukt = (reden, sluit) => `${titel}<p class="inlog-fout" role="alert">${mij && reden === "onbekend" ? "Not possible now. Try again" : INLOG_FOUTEN[reden] || "Login failed. Try again"}</p><div class="inlog-knoppen">${inlogKnop("sluit", sluit)}${reden === "sleutel" ? "" : inlogKnop("opnieuw", "Try again", "hoofd")}</div>`;
    if (p.storing) return mislukt(p.storing, "Cancel");
    if (p.wacht) return wacht("Checking…");
    const groepKeuze = mij && mij.groepen.length > 1 ? `<fieldset class="inlog-diensten" aria-label="Group">${mij.groepen.map((g, n) => `<label><input type="radio" name="inlog-groep" value="${escapeHtmlSafe(g.id)}"${g.id === wie.groep || (!wie.groep && !n) ? " checked" : ""}> ${escapeHtmlSafe(g.naam)}</label>`).join("")}</fieldset>` : "";
    if (p.stap === "vraag") return `${titel}${mij ? "<p>Members see your account name.</p>" : `<input type="text" id="inlog-naam" aria-label="Name" placeholder="Name" maxlength="24" autocomplete="off" autocapitalize="none" spellcheck="false" value="${escapeHtmlSafe(wie.naam || "")}">`}
        <fieldset class="inlog-diensten" aria-label="Service">${Object.entries(INLOG_DIENSTEN).filter(([, d]) => d.beschikbaar).map(([soort, d]) =>
            `<label><input type="radio" name="inlog-dienst" value="${soort}"${soort === (wie.soort || "codex") ? " checked" : ""}> ${d.naam}<small>${d.van}</small></label>`).join("")}</fieldset>
        ${groepKeuze}${fout}<div class="inlog-knoppen">${inlogKnop("sluit", "Cancel")}${inlogKnop("start", "Log in", "hoofd")}</div>`;
    if (p.stap === "zelfde") return `${titel}<p>Name in use. This adds a second tile.</p><div class="inlog-knoppen">${inlogKnop("naam", "Change name", "hoofd")}${inlogKnop("toch", "Add anyway")}</div>`;
    if (p.stap === "inloggen") {
        const pagina = `<a class="inlog-knop hoofd blok" href="${escapeHtmlSafe(p.link)}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square"></i> Open login page</a>`;
        return p.plakken
            ? `${titel}${pagina}<input type="text" id="inlog-code" aria-label="Code" placeholder="Paste the code from that page" autocomplete="off" autocapitalize="none" spellcheck="false">${fout}
                <div class="inlog-knoppen">${inlogKnop("sluit", "Cancel")}${inlogKnop("code", "Confirm")}</div>`
            : `${titel}<p>Enter this code on the login page</p><div class="inlog-code"><span>${escapeHtmlSafe(p.code)}</span>
                <button type="button" class="inlog-knop" data-inlog="kopieer" aria-label="Copy code"><i class="fa-regular fa-copy"></i></button></div>
                ${pagina}<p>Come back here. This updates by itself</p><div class="inlog-knoppen">${inlogKnop("sluit", "Cancel")}</div>`;
    }
    if (p.stap === "controle") return wacht("Checking…");
    if (p.stap === "gelukt") return `${titel}<p role="status"><i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Logged in</p><div class="inlog-knoppen">${inlogKnop("sluit", "Done", "hoofd")}</div>`;
    if (p.stap === "fout") return mislukt(p.fout, "Close");
    return wacht("Starting…");
}

function inlogTeken() {
    let venster = document.getElementById("inlog-venster");
    const p = inlog.poging;
    if (!p) { inlog.getoond = ""; if (venster) venster.remove(); return; }
    if (!venster) {
        venster = document.createElement("dialog");
        venster.id = "inlog-venster";
        venster.className = "inlog-venster";
        venster.setAttribute("aria-label", "Log in");
        venster.addEventListener("cancel", e => { e.preventDefault(); inlogSluit(); });
        document.body.appendChild(venster);
        venster.showModal();
    }
    const html = inlogHTML(p);
    if (html === inlog.getoond) return;           // keeps what is being typed
    inlog.getoond = html;
    venster.innerHTML = html;
    const veld = venster.querySelector("input[type=text]");
    if (veld && p.stap === "vraag") { veld.focus(); veld.select(); }
}

// Is there already a tile of this service with this name?
const inlogKaal = tekst => String(tekst || "").trim().toLowerCase().replace(/\s+/g, "-");
function inlogZelfdeNaam(naam, soort) {
    const provider = INLOG_DIENSTEN[soort].tegel;
    return getAllProfilesForGrid().some(p => hasProviderData(provider, p.syncStatus, []) && [getBlockLabel(p.id, provider), p.label].some(l => inlogKaal(l) === naam));
}

// Or an account on the server? Then it refuses this name, so it is said before anything is sent.
function inlogBestaat(naam, soort) {
    const account = `${soort}-${naam}`;
    return inlog.logins.some(l => l.account === account) || Object.values(state.cloudProfiles || {}).some(p => Object.values(p.meters || {}).some(m => m.key === "meter-" + account));
}

const inlogVerlopen = (pid, provider) => inlog.logins.find(l => l.verlopen && l.pid === pid && INLOG_DIENSTEN[l.soort] && INLOG_DIENSTEN[l.soort].tegel === provider);
const inlogOpnieuwKnop = l => `<span style="color:var(--accent-red)">Login expired</span><button type="button" class="login-btn" data-inlog-account="${escapeHtmlSafe(l.account)}"><i class="fa-solid fa-right-to-bracket"></i> Log in</button>`;

// A line on the tile of that account.
function inlogTegelRegel(pid, provider) {
    const l = inlogVerlopen(pid, provider);
    return l ? `<div class="sync-status-indicator mb-2">${inlogOpnieuwKnop(l)}</div>` : "";
}
// An expired login that is on no visible tile gets a small one. Called after the tiles are drawn.
function inlogTekenTegels() {
    const vak = document.getElementById("inlog-tegels");
    if (!vak) return;
    const opTegel = [...document.querySelectorAll("#multi-profile-grid [data-inlog-account]")].map(k => k.dataset.inlogAccount);
    const los = inlog.logins.filter(l => l.verlopen && INLOG_DIENSTEN[l.soort] && !opTegel.includes(l.account) && [l.pid, "meter-" + l.account].some(pid => inGroep(pid, INLOG_DIENSTEN[l.soort].tegel)));
    vak.hidden = !los.length;
    vak.innerHTML = los.map(l => `<div class="glass-panel"><strong>${escapeHtmlSafe(l.naam)} · ${INLOG_DIENSTEN[l.soort].naam}</strong>${inlogOpnieuwKnop(l)}</div>`).join("");
}

function inlogOpen(wie) {
    inlog.poging = inlogSleutel() ? { stap: "vraag", ...welkomWie() } : { stap: "fout", fout: "sleutel", wie: wie || {} };
    if (wie && inlogSleutel()) inlogStart(wie);
    else inlogTeken();
}

function inlogActie(actie) {
    const p = inlog.poging;
    if (!p) return;
    if (actie === "sluit") inlogSluit();
    else if (actie === "start") {
        const naam = (document.getElementById("inlog-naam")?.value || "").trim().toLowerCase().replace(/\s+/g, "-");
        const soort = (document.querySelector("[name=inlog-dienst]:checked") || {}).value;
        if (!INLOG_DIENSTEN[soort] || !INLOG_DIENSTEN[soort].beschikbaar) return;
        if (toegang.mij) return inlogStart({ soort, groep: (document.querySelector("[name=inlog-groep]:checked") || {}).value });
        if (!INLOG_NAAM_RE.test(naam)) inlogZet({ fout: "naam", wie: { naam, soort } });
        else if (inlogBestaat(naam, soort)) inlogZet({ fout: "bestaat", wie: { naam, soort } });
        else if (inlogZelfdeNaam(naam, soort)) { inlog.poging = { stap: "zelfde", zelf: p.zelf, wie: { naam, soort } }; inlogTeken(); }
        else inlogStart({ naam, soort });
    } else if (actie === "toch") inlogStart(p.wie);
    else if (actie === "naam") { inlog.poging = { stap: "vraag", zelf: p.zelf, wie: p.wie }; inlogTeken(); }
    else if (actie === "opnieuw") {
        if (p.storing) inlogVerder();
        else if (["naam", "bestaat", "dubbel"].includes(p.fout) && !p.wie.account) { inlog.poging = { stap: "vraag", wie: p.wie, fout: p.fout }; inlogTeken(); }
        else inlogStart(p.wie);
    } else if (actie === "kopieer") navigator.clipboard.writeText(p.code).then(() => showToast(`<i class="fa-solid fa-copy"></i> Code copied.`)).catch(() => {});
    else if (actie === "code") {
        const code = document.getElementById("inlog-code").value.replace(/\s+/g, "");
        if (!code) return;
        if (!/^[\x21-\x7e]{4,4096}$/.test(code)) return inlogZet({ fout: "code" });
        inlogZet({ wacht: true, fout: null });
        inlogStuur(p, { type: "code", code });
    }
}

document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-inlog], [data-inlog-account], #btn-inlog-nieuw, #btn-inlog-scan");
    if (!t) return;
    if (t.id === "btn-inlog-scan") return openQRScanner();
    if (t.id === "btn-inlog-nieuw") return inlogOpen();
    if (t.dataset.inlog) return inlogActie(t.dataset.inlog);
    const l = inlog.logins.find(x => x.account === t.dataset.inlogAccount);
    if (l) inlogOpen({ account: l.account, naam: l.naam, soort: l.soort });
});
document.addEventListener("keydown", e => {
    if (e.key !== "Enter" || !e.target) return;
    if (e.target.id === "inlog-naam") inlogActie("start");
    if (e.target.id === "inlog-code") inlogActie("code");
});
