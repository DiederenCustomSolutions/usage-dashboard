/* Only in the trial: v2/server.mjs puts this file first in the head, so the browser's offer to install is never missed.
   Install first, then pair, then the phone. On an iPhone the installed app has a storage of its own: pairing in Safari would be
   lost there, so the installed app starts with pairing. Shown only on the start screen of a device that is not paired. */
(() => {
    const GEDAAN = "ud_v2_geinstalleerd", HIER = "ud_v2_in_browser", NIEUW = "ud_v2_net_gekoppeld", APP = "Usage 2";
    const bewaard = (waar, naam, waarde) => { try { const s = window[waar]; if (waarde === undefined) return s.getItem(naam); if (waarde) s.setItem(naam, waarde); else s.removeItem(naam); } catch (e) { return null; } };

    // What this device can do: soort ios | android | pc, and in which browser to be for it ("" = this one is right).
    function toestel({ userAgent: ua, maxTouchPoints = 0 } = navigator) {
        const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1), binnen = /FBAN|FBAV|FB_IAB|Instagram|Line\/|LinkedInApp|MicroMessenger|Snapchat|Pinterest|musical_ly|TikTok|GSA\//.test(ua);
        // A page inside another app on an iPhone does not call itself Safari.
        if (ipad || /iPhone|iPod/.test(ua)) return { soort: "ios", ipad, ander: binnen || !/Version\/[\d.]+.* Safari\//.test(ua) || /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|YaBrowser/.test(ua) ? "Safari" : "" };
        const edge = /\bEdgA?\//.test(ua), chrome = /\bChrome\/\d/.test(ua) && !/OPR\/|SamsungBrowser|YaBrowser|DuckDuckGo|Electron/.test(ua);
        if (/Android/.test(ua)) return { soort: "android", ander: binnen || !chrome || edge || /; wv\)/.test(ua) ? "Chrome" : "" };
        return { soort: "pc", edge, ander: binnen || !chrome ? "Chrome or Edge" : "" };
    }
    const alsApp = () => navigator.standalone === true || ["standalone", "minimal-ui", "window-controls-overlay"].some(m => matchMedia(`(display-mode: ${m})`).matches);

    const dit = toestel(), html = document.documentElement;
    let aanbod = null, geweigerd = false, link = "";
    // A pairing link that opens in Safari would pair Safari and not the app. So it waits for "Continue in browser", only in this
    // page; the installed app scans the same code. Not where something is paired or kept already, and an old invite goes its own way.
    const vraag = new URLSearchParams(location.search);
    if (dit.soort === "ios" && vraag.get("key") && vraag.get("join") !== "1" && !alsApp() && !bewaard("sessionStorage", HIER) && !["lt_sync_client_config", "lt_kluis_alleen", "lt_users"].some(n => bewaard("localStorage", n))) {
        link = location.href;
        history.replaceState(history.state, "", location.pathname);
    }
    const gekoppeld = () => typeof isSyncClient === "function" && !!isSyncClient();

    /* ---- pictures: what to look for, in the colour of the text ---- */
    const teken = (d, w = 24) => `<svg viewBox="0 0 ${w} 24" width="${w * 1.25}" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const DELEN = teken('<path d="M12 15V3M8 6.5l4-4 4 4M8 10H5.5v11h13V10H16"/>'), BIJ = teken('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/>'),
        PUNTEN = teken('<g fill="currentColor" stroke="none"><circle cx="12" cy="5.5" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="18.5" r="1.9"/></g>'),
        OPEN = `<img src="icoon/icon-64.png" width="30" height="30" alt="">`;
    // The address bar, with the icon of this browser at its right end.
    const BALK = `<span class="wizard-balk" aria-hidden="true"><i></i>${dit.edge
        ? teken('<rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/><path d="M17 3.5v7M13.5 7h7"/>')
        : teken('<path d="M13 5H4v12h16v-3M9 20.5h6M17.5 3.5v7M14.5 8l3 3 3-3"/>')}</span>`;
    const STAPPEN = {
        ios: [[DELEN, "Tap Share. Not there? Tap ••• first"], [BIJ, "Choose Add to Home Screen, then Add"], [OPEN, `Open ${APP} from your home screen`]],
        android: [[PUNTEN, "Open the Chrome menu"], [BIJ, "Choose Install and create shortcut, then Install"], [OPEN, `Open ${APP} from your home screen`]],
        pc: [[BALK, "Click this icon in the address bar"], [OPEN, "Choose Install"]]
    };

    const knop = (wat, tekst, soort) => `<button type="button" class="btn-${soort} w-100" data-wizard="${wat}">${tekst}</button>`;
    // An invite that was opened here (lib/toegang.js). On an iPhone the installed app cannot see it, so it is copied first.
    const uitnodiging = () => (typeof toegangWacht === "function" && !toegangWacht()?.zelf && toegangWacht()?.code) || "";
    function inhoud() {
        if (bewaard("localStorage", GEDAAN)) return `<p>${dit.soort === "pc" ? `Open the ${APP} app to continue` : `Open ${APP} from your home screen`}</p>`;
        if (aanbod && !geweigerd) return knop("installeer", "Install app", "primary");
        if (dit.ander) return `<p>Open this page in ${dit.ander}</p><p class="wizard-adres">${location.origin}</p>${knop("kopieer", "Copy link", "primary")}`;
        const mee = dit.soort === "ios" && uitnodiging(), stappen = mee ? [...STAPPEN.ios.slice(0, 2), [OPEN, `Open ${APP}, then tap Paste invite`]] : STAPPEN[dit.soort];
        return `${mee ? knop("uitnodiging", "Copy invite", "primary") : ""}<ol>${stappen.map(([beeld, tekst]) => `<li>${beeld}<span>${tekst}</span></li>`).join("")}</ol>`;
    }
    function toon() {
        const aan = !alsApp() && !bewaard("sessionStorage", HIER);
        html.classList.toggle("wizard-aan", aan);
        const plek = document.getElementById("mobile-pairing-section");
        if (!plek) return;                            // the page is still loading
        let w = document.getElementById("wizard");
        if (!aan) return w?.remove();
        if (!w) { w = document.createElement("div"); w.id = "wizard"; plek.before(w); }
        w.innerHTML = `<h3 class="start-kop">${bewaard("localStorage", GEDAAN) ? "Installed" : "Install the app"}</h3>${inhoud()}${knop("hier", "Continue in browser", "secondary")}`;
    }

    window.addEventListener("beforeinstallprompt", e => {
        e.preventDefault();                           // our button asks, not a bar of the browser
        aanbod = e;
        bewaard("localStorage", GEDAAN, null);        // the browser only offers it when it is not installed
        toon();
    });
    window.addEventListener("appinstalled", () => { aanbod = null; bewaard("localStorage", GEDAAN, "1"); toon(); });
    // On a pc the page itself moves into the window of the app.
    matchMedia("(display-mode: standalone)").addEventListener("change", () => { toon(); if (typeof toegangVenster === "function") toegangVenster(); });
    window.addEventListener("hashchange", toon);

    const doe = {
        async installeer(k) {
            const vraag = aanbod;
            k.disabled = true;
            try { await vraag.prompt(); geweigerd = (await vraag.userChoice).outcome !== "accepted"; } catch (e) { geweigerd = true; }
            aanbod = null;                            // can be used once
            if (!geweigerd) bewaard("localStorage", GEDAAN, "1");
            toon();
        },
        async kopieer() {
            try { await navigator.clipboard.writeText(uitnodiging() ? toegangLink(uitnodiging()) : location.origin + location.pathname); showToast("Link copied."); }
            catch (e) { getSelection().selectAllChildren(document.querySelector(".wizard-adres")); showToast("Copy the selected address."); }
        },
        async uitnodiging() {
            try { await navigator.clipboard.writeText(toegangLink(uitnodiging())); showToast("Invite copied."); } catch (e) { showToast("Could not copy. Scan it instead."); }
        },
        hier() { bewaard("sessionStorage", HIER, "1"); if (link) return location.replace(link); toon(); toegangVenster(); },
        // The existing code for an own device, in Settings.
        telefoon() {
            doe.klaar();
            document.querySelector('[data-tab="tab-settings"]').click();
            const eigen = document.querySelector('[data-leden="toestel"]');        // with access per person: a code for one device
            if (eigen) return eigen.click();
            const code = document.getElementById("client-pair-phone");
            code.open = true;
            code.scrollIntoView({ block: "start" });
        },
        klaar() { bewaard("sessionStorage", NIEUW, null); document.getElementById("wizard-telefoon")?.remove(); }
    };
    document.addEventListener("click", e => { const k = e.target.closest?.("[data-wizard]"); if (k) doe[k.dataset.wizard](k); });

    // Paired on the start screen just now: the phone is next. Not on a phone, and not for who came in through an invite.
    function telefoonAanbod() {
        if (!gekoppeld()) return bewaard("sessionStorage", NIEUW, "1");
        if (!bewaard("sessionStorage", NIEUW)) return;
        if ((dit.soort !== "pc" && !dit.ipad) || bewaard("localStorage", "lt_welkom")) return doe.klaar();
        const balk = document.createElement("div");
        balk.id = "wizard-telefoon";
        balk.className = "kluis-balk glass-panel";
        balk.innerHTML = `<strong>Add your phone</strong><button type="button" class="btn-primary" data-wizard="telefoon">Show code</button><button type="button" class="btn-secondary" data-wizard="klaar">Skip</button>`;
        document.getElementById("tab-dashboard").before(balk);
    }
    toon();
    document.addEventListener("DOMContentLoaded", toon);
    window.addEventListener("load", telefoonAanbod);
    window.v2Toestel = toestel;                       // for the check
})();
