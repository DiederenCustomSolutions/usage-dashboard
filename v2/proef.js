/* Only in the trial: v2/server.mjs puts this file behind app.js, the website never loads it. slot.js, in front of it, is the lock.
   Nothing leaves this page for the shared addresses: names, tiles and visibility stay in this browser, a refresh goes
   through usage-api, and logging in is off until "inloggen" is on in the config of the server (V2_INLOGGEN). Ends with the trial: remove this file. */
(() => {
    // Somebody with an own key (lib/toegang.js) asks at the own address, and gets only what that person may see. usage-api gives everything, so it is not asked then.
    if (!kluisAlleen()) {
        const BEWAAR = "ud_v2_instellingen";
        usageApi = vraag => fetch("api/" + vraag, { cache: "no-store" }).then(r => { if (!r.ok) throw new Error("http " + r.status); return r.json(); });

        // The first picture takes over the shared settings; from then on they belong to this browser. Per pairing.
        const koppeling = () => isSyncClient()?.binId || "";
        const lees = () => { try { const b = JSON.parse(localStorage.getItem(BEWAAR)); return b && b.bin === koppeling() ? b.cfg : null; } catch (e) { return null; } };
        const bewaar = cfg => { try { localStorage.setItem(BEWAAR, JSON.stringify({ bin: koppeling(), cfg })); } catch (e) {} };
        const normaal = normalizeDashboardConfig;
        normalizeDashboardConfig = cfg => {
            const eigen = lees();
            if (!eigen && cfg) bewaar(normaal(cfg));
            return normaal(eigen || cfg);
        };
        persistDashboardConfig = () => bewaar(ensureDashboardConfig());
        publishPwaPresence = () => {};
        kluisAanbod = () => {};
        // usage-api measures as it always does when it is asked; the new figures arrive through the stream.
        let bezig = false;
        requestRemoteRefresh = async (metaRead, knop) => {
            if (bezig) return;
            bezig = true;
            setRefreshStatus("requesting");
            try {
                const uit = await usageApi("usage" + (knop ? "?ververs=1" : ""));
                if (knop && uit.ververst === false) showToast(NO_ANSWER_TOAST);
                loadCloudUserData();
            } catch (e) { if (knop) showToast(NO_ANSWER_TOAST); }
            setRefreshStatus("done");
            bezig = false;
        };
        laadGroepen();
    }

    deleteCloudProfile = () => showToast("Removing is off in this trial.");
    // The trial runs ahead of what is live; that does not make the other devices old.
    newestKnownVersion = apparaten => apparaten.map(a => a?.appVersion).filter(Boolean).reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b), latestPublishedVersion || "0");
    const merk = renderVersionBadge;
    renderVersionBadge = tekst => {
        const achter = versionPeerState?.behind, live = newestKnownVersion((achter || []).map(b => ({ appVersion: b.version })));
        if (achter) versionPeerState.behind = achter.filter(b => compareVersions(live, b.version) > 0);
        merk(tekst);
    };

    // Most devices still pair from the old app.
    document.querySelectorAll(".pairing-hint").forEach(h => { h.textContent = "In the old app: Settings, Add a phone"; });

    // A device that is not paired cannot know whether the server invites people; the config of the trial does ("uitnodigen"). First on the
    // start screen then: the installed app on an iPhone begins there, without the link. Otherwise a link says so at once.
    if (V2_UITNODIGEN) {
        const blok = document.getElementById("start-invite");
        blok.hidden = false;
        blok.parentElement.prepend(blok);
    } else {
        toegangDicht = true;
        toegangWeiger();
    }

    // A login goes through the same messages as in the old app; slot.js checks that it is one and nothing else.
    const werk = cs2UpdateEnc;
    cs2UpdateEnc = (cfg, sub, ...rest) => (V2_INLOGGEN && sub === "meta" ? werk(cfg, sub, ...rest) : Promise.reject(new Error("Trial: read only")));
    document.getElementById("btn-open-add-measuring").remove();       // writes something else, so not here
    if (!V2_INLOGGEN) {
        const UIT = "Login starts Tuesday 5 January";
        welkomLoginUit = UIT;
        inlogOpen = () => showToast(UIT);
        document.getElementById("btn-inlog-nieuw").outerHTML = `<p id="btn-inlog-nieuw" class="section-desc" style="display:none">${UIT}</p>`;
    }
    // Before every other handler: a login through Chrome, and every login while it is off.
    window.addEventListener("click", e => {
        const knop = e.target.closest?.(".login-btn");
        if (!knop || (V2_INLOGGEN && knop.dataset.inlogAccount)) return;
        e.preventDefault(); e.stopImmediatePropagation();
        showToast(V2_INLOGGEN ? "Log in from the old app." : welkomLoginUit);
    }, true);
})();
