/* Only in the trial: v2/server.mjs puts this file behind app.js, the website never loads it. slot.js, in front of it, is the lock.
   Nothing leaves this page for the shared addresses: names, tiles and visibility stay in this browser, a refresh goes
   through usage-api, and logging in is off until "inloggen" is on in the config of the server (V2_INLOGGEN). Ends with the trial: remove this file. */
(() => {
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
    deleteCloudProfile = () => showToast("Removing is off in this trial.");
    // The trial runs ahead of what is live; that does not make the other devices old.
    newestKnownVersion = apparaten => apparaten.map(a => a?.appVersion).filter(Boolean).reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b), latestPublishedVersion || "0");
    const merk = renderVersionBadge;
    renderVersionBadge = tekst => {
        const achter = versionPeerState?.behind, live = newestKnownVersion((achter || []).map(b => ({ appVersion: b.version })));
        if (achter) versionPeerState.behind = achter.filter(b => compareVersions(live, b.version) > 0);
        merk(tekst);
    };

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

    // Most devices still pair from the old app.
    document.querySelectorAll(".pairing-hint").forEach(h => { h.textContent = "In the old app: Settings, Add a phone"; });

    // A login goes through the same messages as in the old app, and only those may be written.
    const werk = cs2UpdateEnc, alleenLezen = () => Promise.reject(new Error("Trial: read only"));
    cs2UpdateEnc = (cfg, sub, zet, ...rest) => (V2_INLOGGEN && sub === "meta" ? werk(cfg, sub, m => {
        const zonder = o => JSON.stringify({ ...o, inlogVraag: 0 }), voor = zonder(m), na = zet(m) || m;
        if (na !== CS2_SKIP && zonder(na) !== voor) throw new Error("Trial: read only");
        return na;
    }, ...rest) : alleenLezen());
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
