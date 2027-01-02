/* A new device and a new user on the web app, without help from anybody.
   Own device: one text arranges everything, the pairing with the login key when this device has it. "Pair a phone" shows it as
   one code. That code opens everything, so it is never given to another person and no invite may contain it.
   New user: opens an invite (#invite=<code>), joins, and goes on to the existing "Add user" (lib/inloggen.js). The code is
   meant to work once, for one person; the server that hands out and exchanges it does not exist yet, see uitnodigingRuil.
   Loaded before app.js; uses its helpers only when something is clicked or received. Not used by the extension. */
const WELKOM = "lt_welkom", WELKOM_UITNODIGING = "lt_uitnodiging";
let welkomLoginUit = "";       // the trial puts the reason here while logging in is off
let welkomGeopend = false;     // opens by itself once per page; after that the bar is there

const welkomPagina = () => location.origin + location.pathname.replace(/[^/]*$/, "");
function koppelTekst(cfg, loginKey) {
    const params = new URLSearchParams(cfg.kluis ? {} : { key: cfg.pairingKey, bin: cfg.binId });
    if (!cfg.kluis && cfg.provider && cfg.provider !== "npoint") params.set("provider", cfg.provider);
    return loginKey ? `usage-login:${cfg.kluis ? "" : `?${params}`}#lk=${loginKey}` : `${welkomPagina()}index.html${cfg.kluis ? "" : `?${params}`}`;
}

/* ---- opening an invite ---- */
// The one place that reads an invite: async code => { koppel: <what handleQRResult takes>, … } or { fout: "ongeldig" | "verbinding" }.
// Empty until the server can exchange a code for what belongs to that one person; then the start screen says so.
let uitnodigingRuil = null;
const uitnodigingUit = tekst => (/#invite=([A-Za-z0-9_-]{16,200})$/.exec(String(tekst).trim()) || [])[1];
function welkomLees(naam) { try { return localStorage.getItem(naam); } catch (e) { return null; } }
function welkomZet(naam, waarde) { try { if (waarde) localStorage.setItem(naam, waarde); else localStorage.removeItem(naam); } catch (e) {} }
// From the address bar or a field. Kept until it is used or cancelled, so a closed page goes on here.
function uitnodigingNeem(blob) {
    if (!uitnodigingRuil) return welkomFout("Invites are not available yet.");
    welkomZet(WELKOM_UITNODIGING, blob);
    document.getElementById("uitnodiging-venster")?.remove();
    const v = document.createElement("dialog");
    v.id = "uitnodiging-venster";
    v.className = "inlog-venster";
    v.setAttribute("aria-labelledby", "uitnodiging-titel");
    v.innerHTML = `<h3 id="uitnodiging-titel">You are invited</h3><p>Only join if you know the sender</p><p class="inlog-fout" role="alert" hidden></p>
        <div class="inlog-knoppen">${["Cancel", "Join"].map((t, n) => `<button type="button" class="inlog-knop ${n ? "hoofd" : ""}" data-uitnodiging="${n ? "ja" : "nee"}"${n ? " autofocus" : ""}>${t}</button>`).join("")}</div>`;
    const weg = () => { welkomZet(WELKOM_UITNODIGING, null); v.remove(); };
    v.addEventListener("cancel", e => { e.preventDefault(); weg(); });
    v.addEventListener("click", async e => {
        const knop = e.target.closest("[data-uitnodiging]");
        if (!knop) return;
        if (knop.dataset.uitnodiging === "nee") return weg();
        knop.disabled = true;
        const inhoud = await uitnodigingRuil(blob).catch(() => ({ fout: "verbinding" })), fout = v.querySelector(".inlog-fout");
        knop.disabled = false;
        fout.hidden = !!inhoud.koppel;
        if (!inhoud.koppel) { fout.textContent = inhoud.fout === "verbinding" ? "No connection. Try again" : "Used or expired. Ask for a new one"; return; }
        weg();
        if (!handleQRResult(inhoud.koppel, true)) return;
        welkomZet(WELKOM, JSON.stringify({ stap: "account" }));
        welkomVerder();
    });
    document.body.append(v);
    v.showModal();
}
function welkomFout(tekst) { showToast(`<i class="fa-solid fa-circle-exclamation" style="color:var(--accent-red)"></i> ${tekst}`); }
// Every pasted link on the start screen.
function welkomLink(tekst, anders) {
    const blob = uitnodigingUit(tekst);
    if (blob) return uitnodigingNeem(blob);
    if (!tekst || (!inlogUitLink(tekst) && !/[?&]key=.+/.test(tekst))) return welkomFout(anders);
    handleQRResult(tekst);
}
function welkomAdres() {
    document.getElementById("start-invite").classList.toggle("dicht", !uitnodigingRuil);
    const blob = uitnodigingUit(location.hash) || (!DB.isExtension && welkomLees(WELKOM_UITNODIGING));
    if (uitnodigingUit(location.hash)) history.replaceState(history.state, "", location.pathname + location.search);
    if (blob && !DB.isExtension) uitnodigingNeem(blob);
}
window.addEventListener("load", welkomAdres);
window.addEventListener("hashchange", () => { if (uitnodigingUit(location.hash)) welkomAdres(); });

/* ---- after joining: the own account ---- */
const welkomStand = () => { try { return JSON.parse(welkomLees(WELKOM)); } catch (e) { return null; } };
function welkomKlaar() { welkomZet(WELKOM, null); document.getElementById("welkom-balk")?.remove(); }
// After every read of meta and when the login window closes. Draws nothing for who did not come in through an invite.
function welkomVerder() {
    const stand = welkomStand();
    let balk = document.getElementById("welkom-balk");
    if (!stand) { balk?.remove(); return; }
    if (stand.stap === "tegel" && inlogZelfdeNaam(stand.naam, stand.soort)) { welkomKlaar(); showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Your account is on the dashboard.`); setTimeout(() => welkomNaarTegel(stand.naam)); return; }
    if (!inlog.aan) { balk?.remove(); return; }
    const kan = stand.stap === "account" && !welkomLoginUit;
    if (kan && inlogSleutel() && !welkomGeopend && !inlog.poging) { welkomGeopend = true; inlogOpen(); }
    const tekst = welkomLoginUit || (kan ? "Next: add your own account" : "Your account appears in a few minutes");
    if (!balk) {
        balk = document.createElement("div");
        balk.id = "welkom-balk";
        balk.className = "kluis-balk glass-panel";
        document.getElementById("tab-dashboard").before(balk);
    }
    if (balk.dataset.tekst === tekst) return;
    balk.dataset.tekst = tekst;
    balk.innerHTML = `<strong>${tekst}</strong>${welkomLoginUit ? "" : `<button type="button" class="btn-primary" data-welkom="${kan ? "verder" : "ververs"}">${kan ? "Add account" : "Refresh"}</button>`}<button type="button" class="btn-secondary" data-welkom="klaar">${kan ? "Skip" : "Close"}</button>`;
}
// Once the tiles are drawn: the own one may be below the others.
function welkomNaarTegel(naam) {
    [...document.querySelectorAll("#multi-profile-grid .mp-card")].find(k => inlogKaal(k.innerText).includes(naam))?.scrollIntoView({ block: "center" });
}
// For the login window: this is someone's own account, with what was filled in before Cancel.
const welkomWie = () => { const s = welkomStand(); return s?.stap === "account" ? { zelf: true, wie: { naam: s.naam, soort: s.soort } } : {}; };
// The login window closes: with a login that worked, the tile is next.
function welkomNaLogin(p) {
    if (!welkomStand()) return;
    if (p?.wie?.naam && !p.wie.account && (p.stap === "gelukt" || welkomStand().stap === "account")) welkomZet(WELKOM, JSON.stringify({ stap: p.stap === "gelukt" ? "tegel" : "account", naam: p.wie.naam, soort: p.wie.soort }));
    welkomVerder();
}
document.addEventListener("click", e => {
    const wat = e.target.closest?.("[data-welkom]")?.dataset.welkom;
    if (wat === "klaar") welkomKlaar();
    else if (wat === "verder") inlogOpen();
    else if (wat === "ververs") document.getElementById("btn-sync-all").click();
});

/* ---- Settings: one code for an own device ---- */
function welkomInstellingen() {
    const koppel = document.getElementById("client-pair-phone");
    let tekst = "";
    if (koppel.dataset.bound) return;
    koppel.dataset.bound = "1";
    // With a port in it, a browser only finds the way when https:// is typed as well.
    document.getElementById("client-pair-page").textContent = welkomPagina().replace(location.port ? "" : /^https?:\/\//, "").replace(/\/$/, "");
    // Made when it is opened and gone when it is closed.
    koppel.addEventListener("toggle", () => {
        const cfg = isSyncClient();
        tekst = koppel.open && cfg && (cfg.kluis || (cfg.pairingKey && cfg.binId)) ? koppelTekst(cfg, inlogSleutel()) : "";
        document.getElementById("client-pair-qr").innerHTML = tekst ? pairingQrSvg(tekst) : "";
        if (tekst) koppel.scrollIntoView({ block: "nearest" });
    });
    document.getElementById("btn-copy-pair").addEventListener("click", () => navigator.clipboard.writeText(tekst)
        .then(() => showToast(`<i class="fa-solid fa-copy"></i> Link copied.`)).catch(() => welkomFout("Could not copy.")));
}
