/* Logging in to an account from the app, without a terminal. The server (agent-api/inlog-app.mjs) runs the official
   login of Codex or Antigravity; this shows its link and code and passes a pasted code on. Never asks for a password.
   Messages travel through meta (the existing stream) as AES-256-GCM with a key per attempt, derived from the login
   key. That key comes from the pairing link, after the #, so it is never sent to a server.
   Loaded before app.js; uses its helpers only when something is clicked or received. */
const INLOG_SLEUTEL = "lt_inlog_sleutel", INLOG_POGING = "lt_inlog_poging";
const INLOG_ANTWOORD_MS = 45000;      // no first answer from the server
const INLOG_NAAM_RE = /^[a-z][a-z0-9-]{1,23}$/;
// Only the official pages; anything else is not shown as a link.
const INLOG_LINK_RE = /^https:\/\/(auth\.openai\.com|accounts\.google\.com)\//;
// Claude later: set beschikbaar here and add it to DIENSTEN in agent-api/inlog-app.mjs.
const INLOG_DIENSTEN = {
    codex: { naam: "Codex", tegel: "chatgpt", beschikbaar: true },
    antigravity: { naam: "Antigravity", tegel: "antigravity", beschikbaar: true },
    claude: { naam: "Claude", tegel: "claude", beschikbaar: false }
};
const INLOG_FOUTEN = {
    naam: "Use 2–24 letters, digits or -", bestaat: "Name already exists", bezig: "Another login is still running",
    code: "Code not accepted", verlopen: "Login expired", account: "Wrong account", dubbel: "Account was already added",
    apparaatcode: "Enable device code login in ChatGPT", afgebroken: "Login was interrupted", verbinding: "No connection",
    server: "Server does not respond", sleutel: "Scan the pairing code again"
};

const inlog = { poging: null, logins: [], standOp: 0, aan: false, klok: null, getoond: "" };

/* ---- login key ---- */
function inlogBewaarSleutel(url) {
    const m = /#(?:.*&)?lk=([A-Za-z0-9_-]{43})(?:&|$)/.exec(String(url));
    if (m) { try { localStorage.setItem(INLOG_SLEUTEL, m[1]); } catch (e) {} }
    return !!m;
}
function inlogSleutel() { try { return localStorage.getItem(INLOG_SLEUTEL); } catch (e) { return null; } }
function inlogSleutelDeel() { const s = inlogSleutel(); return s ? `#lk=${s}` : ""; }
function inlogVergeet() { try { localStorage.removeItem(INLOG_SLEUTEL); localStorage.removeItem(INLOG_POGING); } catch (e) {} }
function inlogUitAdres() { if (inlogBewaarSleutel(location.hash)) history.replaceState(history.state, "", location.pathname + location.search); }
inlogUitAdres();
window.addEventListener("hashchange", inlogUitAdres);   // the link opened in a tab that already shows the app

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
        if (p && p.id && !["gelukt", "fout"].includes(p.stap)) localStorage.setItem(INLOG_POGING, JSON.stringify({ id: p.id, n: p.n, wie: p.wie, tot: p.tot }));
        else localStorage.removeItem(INLOG_POGING);
    } catch (e) {}
}

function inlogZet(wijziging) {
    if (!inlog.poging) return;
    Object.assign(inlog.poging, wijziging);
    inlogOnthoud();
    inlogTeken();
}

// One time limit per attempt, no polling.
function inlogGrens(ms, fout) {
    clearTimeout(inlog.klok);
    const id = inlog.poging.id;
    inlog.klok = setTimeout(() => { if (inlog.poging && inlog.poging.id === id && !["gelukt", "fout"].includes(inlog.poging.stap)) { inlogStuur({ type: "stop" }).catch(() => {}); inlogZet({ stap: "fout", fout }); } }, ms);
}

async function inlogStuur(inhoud) {
    const p = inlog.poging, id = p.id;
    p.n = Math.max(p.n + 1, Date.now());
    inlogOnthoud();
    const n = p.n;
    // One after the other: a retried start must not overwrite a later cancel.
    p.rij = (p.rij || Promise.resolve()).catch(() => {}).then(async () => {
        const bericht = await inlogVersleutel(id, "app", n, inhoud);
        return cs2UpdateEnc(isSyncClient(), "meta", m => { m.inlogVraag = { ...(m.inlogVraag || {}), [id]: bericht }; return m; });
    });
    const res = await p.rij;
    if (!res || !res.ok) throw new Error("write");
}

// wie: { naam, soort } for a new user, { account, naam, soort } to log in again.
async function inlogStart(wie) {
    inlog.poging = { id: inlogB64(crypto.getRandomValues(new Uint8Array(16))), n: 0, gezien: 0, stap: "start", wie, tot: Date.now() + 16 * 60000 };
    const id = inlog.poging.id;
    inlogTeken();
    inlogGrens(INLOG_ANTWOORD_MS, "server");
    try { await inlogStuur({ type: "start", ...(wie.account ? { account: wie.account } : { naam: wie.naam, soort: wie.soort }) }); }
    catch (e) { if (inlog.poging && inlog.poging.id === id) inlogZet({ stap: "fout", fout: "verbinding" }); }
}

function inlogSluit() {
    const p = inlog.poging;
    clearTimeout(inlog.klok);
    if (p && p.id && !["gelukt", "fout"].includes(p.stap)) inlogStuur({ type: "stop" }).catch(() => {});
    inlog.poging = null;
    inlogOnthoud();
    inlogTeken();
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
async function inlogVerwerk(doc) {
    inlog.aan = !!doc.inlogStand;
    inlogMenu(inlog.aan);
    if (!inlog.aan || !inlogSleutel()) return;

    if (doc.inlogStand.n > inlog.standOp) {
        const stand = await inlogOntsleutel(doc.inlogStand.id, "stand", doc.inlogStand);
        if (stand && Array.isArray(stand.logins) && doc.inlogStand.n > inlog.standOp) {
            inlog.standOp = doc.inlogStand.n;
            inlog.logins = stand.logins;
            renderMultiProfileCards();     // also draws the small tiles
        }
    }
    if (!inlog.poging) inlogHervat();
    const p = inlog.poging, bericht = p && doc.inlogAntwoord && doc.inlogAntwoord[p.id];
    if (!bericht || ["gelukt", "fout"].includes(p.stap) || !(bericht.n > p.gezien)) return;
    const a = await inlogOntsleutel(p.id, "server", bericht);
    if (!a || inlog.poging !== p || !(bericht.n > p.gezien)) return;
    p.gezien = bericht.n;
    if (a.stap === "inloggen") {
        if (!INLOG_LINK_RE.test(a.link || "")) return;
        // After a restart of the app the code may already be on its way; the answer still shows the field then.
        inlogGrens(Math.max(0, a.tot - Date.now()) + 15000, "verlopen");
        inlogZet({ stap: "inloggen", link: a.link, code: a.code, plakken: !!a.plakken, tot: a.tot });
    } else inlogZet({ stap: a.stap, fout: a.fout, link: null, code: null });
    if (["gelukt", "fout"].includes(a.stap)) {
        clearTimeout(inlog.klok);
        cs2UpdateEnc(isSyncClient(), "meta", m => { if (!m.inlogAntwoord || !m.inlogAntwoord[p.id]) return CS2_SKIP; delete m.inlogAntwoord[p.id]; return m; }).catch(() => {});
    }
}

function inlogHervat() {
    let oud = null;
    try { oud = JSON.parse(localStorage.getItem(INLOG_POGING)); } catch (e) {}
    if (!oud || !oud.id) return;
    if (!(oud.tot > Date.now())) { try { localStorage.removeItem(INLOG_POGING); } catch (e) {} return; }
    inlog.poging = { ...oud, gezien: 0, stap: "start" };
    inlogTeken();
    inlogGrens(INLOG_ANTWOORD_MS, "verlopen");
}

/* ---- screen ---- */
const inlogKnop = (actie, tekst, soort = "") => `<button type="button" class="inlog-knop ${soort}" data-inlog="${actie}">${tekst}</button>`;

// Pure: the content of the window.
function inlogHTML(p) {
    const wie = p.wie || {}, dienst = INLOG_DIENSTEN[wie.soort];
    const titel = `<h3>${wie.naam && p.stap !== "vraag" ? `${escapeHtmlSafe(wie.naam)} · ${dienst ? dienst.naam : ""}` : "Add user"}</h3>`;
    const fout = p.fout ? `<p class="inlog-fout" role="alert">${INLOG_FOUTEN[p.fout] || "Login failed"}</p>` : "";
    const wacht = tekst => `${titel}<p role="status"><i class="fa-solid fa-spinner fa-spin"></i> ${tekst}</p><div class="inlog-knoppen">${inlogKnop("sluit", "Cancel")}</div>`;
    if (p.stap === "vraag") return `${titel}<input type="text" id="inlog-naam" aria-label="Name" placeholder="Name" maxlength="24" autocomplete="off" autocapitalize="none" spellcheck="false" value="${escapeHtmlSafe(wie.naam || "")}">
        <fieldset class="inlog-diensten" aria-label="Service">${Object.entries(INLOG_DIENSTEN).map(([soort, d]) =>
            `<label><input type="radio" name="inlog-dienst" value="${soort}"${d.beschikbaar ? "" : " disabled"}${soort === (wie.soort || "codex") ? " checked" : ""}> ${d.naam}${d.beschikbaar ? "" : "<small>Not available yet</small>"}</label>`).join("")}</fieldset>
        ${fout}<div class="inlog-knoppen">${inlogKnop("sluit", "Cancel")}${inlogKnop("start", "Log in", "hoofd")}</div>`;
    if (p.stap === "inloggen") {
        const pagina = `<a class="inlog-knop hoofd blok" href="${escapeHtmlSafe(p.link)}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square"></i> Open login page</a>`;
        return p.plakken
            ? `${titel}${pagina}<input type="text" id="inlog-code" aria-label="Code" placeholder="Paste the code here" autocomplete="off" autocapitalize="none" spellcheck="false">${fout}
                <div class="inlog-knoppen">${inlogKnop("sluit", "Cancel")}${inlogKnop("code", "Confirm")}</div>`
            : `${titel}<p>Enter this code on the login page</p><div class="inlog-code"><span>${escapeHtmlSafe(p.code)}</span>
                <button type="button" class="inlog-knop" data-inlog="kopieer" aria-label="Copy code"><i class="fa-regular fa-copy"></i></button></div>
                ${pagina}<div class="inlog-knoppen">${inlogKnop("sluit", "Cancel")}</div>`;
    }
    if (p.stap === "controle") return wacht("Checking…");
    if (p.stap === "gelukt") return `${titel}<p role="status"><i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Logged in</p><div class="inlog-knoppen">${inlogKnop("sluit", "Done", "hoofd")}</div>`;
    if (p.stap === "fout") return `${titel}${fout || '<p class="inlog-fout" role="alert">Login failed</p>'}<div class="inlog-knoppen">${inlogKnop("sluit", "Close")}${p.fout === "sleutel" ? "" : inlogKnop("opnieuw", "Try again", "hoofd")}</div>`;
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
    if (veld && p.stap === "vraag") veld.focus();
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
    const los = inlog.logins.filter(l => l.verlopen && INLOG_DIENSTEN[l.soort] && !opTegel.includes(l.account));
    vak.hidden = !los.length;
    vak.innerHTML = los.map(l => `<div class="glass-panel"><strong>${escapeHtmlSafe(l.naam)} · ${INLOG_DIENSTEN[l.soort].naam}</strong>${inlogOpnieuwKnop(l)}</div>`).join("");
}

function inlogOpen(wie) {
    inlog.poging = inlogSleutel() ? { stap: "vraag" } : { stap: "fout", fout: "sleutel", wie: wie || {} };
    if (wie && inlogSleutel()) inlogStart(wie);
    else inlogTeken();
}

function inlogActie(actie) {
    const p = inlog.poging;
    if (!p) return;
    if (actie === "sluit") inlogSluit();
    else if (actie === "start") {
        const naam = document.getElementById("inlog-naam").value.trim().toLowerCase().replace(/\s+/g, "-");
        const soort = (document.querySelector("[name=inlog-dienst]:checked") || {}).value;
        if (!INLOG_DIENSTEN[soort] || !INLOG_DIENSTEN[soort].beschikbaar) return;
        if (!INLOG_NAAM_RE.test(naam)) inlogZet({ fout: "naam", wie: { naam, soort } });
        else inlogStart({ naam, soort });
    } else if (actie === "opnieuw") {
        if (["naam", "bestaat", "dubbel"].includes(p.fout) && !p.wie.account) { inlog.poging = { stap: "vraag", wie: p.wie, fout: p.fout }; inlogTeken(); }
        else inlogStart(p.wie);
    } else if (actie === "kopieer") navigator.clipboard.writeText(p.code).then(() => showToast(`<i class="fa-solid fa-copy"></i> Code copied.`)).catch(() => {});
    else if (actie === "code") {
        const code = document.getElementById("inlog-code").value.replace(/\s+/g, "");
        if (!code) return;
        if (!/^[\x21-\x7e]{4,4096}$/.test(code)) return inlogZet({ fout: "code" });
        inlogZet({ stap: "controle", link: null, fout: null });
        inlogStuur({ type: "code", code }).catch(() => { if (inlog.poging === p) inlogZet({ stap: "fout", fout: "verbinding" }); });
    }
}

document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-inlog], [data-inlog-account], #btn-inlog-nieuw");
    if (!t) return;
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
