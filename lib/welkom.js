/* A new device and a new user on the web app, without help from anybody.
   Own device: one text arranges everything, the pairing with the login key when this device has it. "Pair a phone" shows it as
   one code. That code opens everything, so it is never given to another person.
   New user: opens an invite (lib/toegang.js), joins, and goes on to adding an own account (lib/inloggen.js).
   Loaded before app.js; uses its helpers only when something is clicked or received. Not used by the extension. */
const WELKOM = "lt_welkom";
let welkomLoginUit = "";       // the trial puts the reason here while logging in is off
let welkomGeopend = false;     // opens by itself once per page; after that the bar is there

const welkomPagina = () => location.origin + location.pathname.replace(/[^/]*$/, "");
function koppelTekst(cfg, loginKey) {
    const params = new URLSearchParams(cfg.kluis ? {} : { key: cfg.pairingKey, bin: cfg.binId });
    if (!cfg.kluis && cfg.provider && cfg.provider !== "npoint") params.set("provider", cfg.provider);
    return loginKey ? `usage-login:${cfg.kluis ? "" : `?${params}`}#lk=${loginKey}` : `${welkomPagina()}index.html${cfg.kluis ? "" : `?${params}`}`;
}

function welkomLees(naam) { try { return localStorage.getItem(naam); } catch (e) { return null; } }
function welkomZet(naam, waarde) { try { if (waarde) localStorage.setItem(naam, waarde); else localStorage.removeItem(naam); } catch (e) {} }
function welkomFout(tekst) { showToast(`<i class="fa-solid fa-circle-exclamation" style="color:var(--accent-red)"></i> ${tekst}`); }
// Every pasted link on the start screen.
function welkomLink(tekst, anders) {
    if (!tekst || (!inlogUitLink(tekst) && !toegangUit(tekst) && !/[?&]key=.+/.test(tekst))) return welkomFout(anders);
    handleQRResult(tekst);
}

/* ---- after joining: the own account ---- */
const welkomStand = () => { try { return JSON.parse(welkomLees(WELKOM)); } catch (e) { return null; } };
function welkomKlaar() { welkomZet(WELKOM, null); document.getElementById("welkom-balk")?.remove(); }
// After every read of meta and when the login window closes. Draws nothing for who did not come in through an invite.
function welkomVerder() {
    const stand = welkomStand();
    let balk = document.getElementById("welkom-balk");
    if (!stand) { balk?.remove(); return; }
    if (!inlog.aan) { balk?.remove(); return; }
    const kan = !welkomLoginUit;
    if (kan && inlogSleutel() && !welkomGeopend && !inlog.poging) { welkomGeopend = true; inlogOpen(); }
    const tekst = welkomLoginUit || "Next: add your own account";
    if (!balk) {
        balk = document.createElement("div");
        balk.id = "welkom-balk";
        balk.className = "kluis-balk glass-panel";
        document.getElementById("tab-dashboard").before(balk);
    }
    if (balk.dataset.tekst === tekst) return;
    balk.dataset.tekst = tekst;
    balk.innerHTML = `<strong>${tekst}</strong>${kan ? '<button type="button" class="btn-primary" data-welkom="verder">Add account</button>' : ""}<button type="button" class="btn-secondary" data-welkom="klaar">${kan ? "Skip" : "Close"}</button>`;
}
// For the login window: this is someone's own account, with what was filled in before Cancel.
const welkomWie = () => { const s = welkomStand(); return s?.stap === "account" ? { zelf: true, wie: { soort: s.soort } } : {}; };
// The login window closes: with a login that worked this is done, the tile comes by itself.
function welkomNaLogin(p) {
    if (!welkomStand()) return;
    if (p?.stap === "gelukt") return welkomKlaar();
    if (p?.wie?.soort && !p.wie.account) welkomZet(WELKOM, JSON.stringify({ stap: "account", soort: p.wie.soort }));
    welkomVerder();
}
document.addEventListener("click", e => {
    const wat = e.target.closest?.("[data-welkom]")?.dataset.welkom;
    if (wat === "klaar") welkomKlaar();
    else if (wat === "verder") inlogOpen();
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
