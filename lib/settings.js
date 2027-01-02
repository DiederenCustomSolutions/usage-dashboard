/* The Settings tab: accounts and meters, phone and sharing, display, data and agents.
   What a choice does is in app.js, the same functions as the buttons on the tiles. Loaded before app.js. */
function renderMeters() {
    const now = Date.now(), lijst = document.getElementById("meters-list"), regels = accountRegels(now).sort((a, b) => a.naam.localeCompare(b.naam));
    const metGegevens = new Set(regels.map(r => r.pid));
    const stil = measuringSources().filter(p => !metGegevens.has(p.id) && !Object.keys(p.syncStatus?.ended || {}).length);
    const leeftijd = t => (t ? `${escapeHtmlSafe(compactDuration(now - t))} ago` : "Never measured");
    lijst.innerHTML = regels.map(r => {
        const stand = r.melding || now - r.gemeten >= 3600e3 ? "offline" : r.onzeker ? "away" : "recent", verlopen = inlogVerlopen(r.pid, r.provider);
        return `<li><strong>${escapeHtmlSafe(r.naam)}</strong><span class="health-age ${stand}">${leeftijd(r.gemeten)}</span><small>${r.bron}</small>
            ${verlopen ? inlogOpnieuwKnop(verlopen) : r.melding ? `<span class="account-flag fout">${r.melding}</span>` : ""}</li>`;
    }).join("") + stil.map(p => `<li><strong>${escapeHtmlSafe(p.label)}</strong><span class="health-age offline">${p.lastSeen ? leeftijd(p.lastSeen) : "Never seen"}</span>${loginErrorNeedsLogin(p.lastError) ? '<span class="account-flag fout">Logged out?</span>' : ""}</li>`).join("")
        || "<li>No measuring sources yet.</li>";
}

// Every tile, also the hidden ones. Not redrawn while a name is being typed.
function renderTegelLijst() {
    const lijst = document.getElementById("tiles-list");
    if (lijst.contains(document.activeElement) && document.activeElement.type === "text") return;
    const tegels = getAllProfilesForGrid().flatMap(p => PROVIDER_ORDER.filter(pr => hasProviderData(pr, p.syncStatus, []) || isBlockAdded(p.id, pr)).map(pr => ({ p, pr, key: tileKey(p.id, pr) })));
    lijst.innerHTML = sortTilesBySavedOrder(tegels).map(({ p, pr }) => {
        const naam = getBlockLabel(p.id, pr) || p.label || "", attr = `data-pid="${escapeHtmlSafe(p.id)}" data-provider="${pr}"`;
        return `<li><input type="checkbox" ${attr} aria-label="Show ${escapeHtmlSafe(naam)}"${isBlockHidden(p.id, pr) || isProviderOff(pr) ? "" : " checked"}${isProviderOff(pr) ? " disabled" : ""}>
            <span class="account-stip ${pr}"></span><input type="text" ${attr} value="${escapeHtmlSafe(naam)}" maxlength="40" aria-label="Tile name"><small>${PROVIDER_META[pr].name}</small></li>`;
    }).join("");
    document.getElementById("btn-arrange-tiles").hidden = tegels.length < 2;
}
function renderThemaKeuze() {
    const nu = storedTheme() || "";
    document.querySelectorAll("#theme-choice button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.thema === nu)));
}
// Read only: does the service that agents ask for usage answer?
async function renderAgents() {
    const stand = document.getElementById("agents-status");
    stand.hidden = document.getElementById("history-export").hidden = !usageApi;
    if (!usageApi) return;
    const zet = (soort, tekst) => { stand.querySelector(".health-age").className = "health-age " + soort; stand.querySelector(".health-age").textContent = tekst; };
    try {
        // The account that is furthest behind counts: one that stands still is named, also when the others are fresh.
        const standen = ((await usageApi("quota")).accounts || []).filter(a => !a.beeindigd_op)
            .map(a => ({ naam: a.naam || a.id, op: Math.max(0, ...a.vensters.map(v => Date.parse(v.gemeten_op)).filter(Number.isFinite)) })).sort((a, b) => a.op - b.op);
        const [laatste] = standen, oud = laatste?.op ? Date.now() - laatste.op : Infinity, goed = oud < OUD_MS;
        zet(goed ? "recent" : "away", !laatste ? "No measurements" : (goed ? "" : laatste.naam + " · ") + (laatste.op ? `${compactDuration(oud)} ago` : "Never measured"));
    } catch (e) { zet("offline", "No answer"); }
}
function renderSettings() { renderMeters(); renderTegelLijst(); renderThemaKeuze(); }

/* ---- history as a file ---- */
const EXPORT_MAX = 100000;
// A text that starts like a formula would run in a spreadsheet.
function csvCel(v) {
    if (v === null || v === undefined) return "";
    let s = String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function historieCsv(rijen) {
    const velden = [...new Set(rijen.flatMap(Object.keys))];
    return "\ufeff" + [velden, ...rijen.map(r => velden.map(k => r[k]))].map(r => r.map(csvCel).join(",")).join("\r\n") + "\r\n";
}
function bewaarBestand(naam, soort, tekst) {
    const a = document.createElement("a"), url = URL.createObjectURL(new Blob([tekst], { type: soort }));
    a.href = url; a.download = naam;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function exporteerHistorie(soort) {
    const knoppen = document.querySelectorAll("#history-export button");
    knoppen.forEach(b => { b.disabled = true; });
    try {
        const { metingen } = await usageApi(`verloop?max=${EXPORT_MAX}`), naam = `usage-history-${utcDag(Date.now())}`;
        if (!Array.isArray(metingen)) throw new Error("no history");
        if (soort === "csv") bewaarBestand(naam + ".csv", "text/csv;charset=utf-8", historieCsv(metingen));
        else bewaarBestand(naam + ".json", "application/json", JSON.stringify(metingen));
        if (metingen.length === EXPORT_MAX) showToast(`Only the newest ${EXPORT_MAX} rows were exported.`);
    } catch (e) { showToast(`<i class="fa-solid fa-circle-exclamation"></i> Export failed. Try again.`); }
    knoppen.forEach(b => { b.disabled = false; });
}

function initSettings() {
    const opnieuw = () => { applyBlockVisibility(); renderMultiProfileCards(); };
    document.getElementById("tiles-list").addEventListener("change", e => {
        const { pid, provider } = e.target.dataset;
        if (e.target.type === "checkbox") { if (e.target.checked) clearBlockOverride(pid, provider); else removeBlockFromView(pid, provider); }
        else setBlockLabel(pid, provider, e.target.value.trim() === ((state.cloudProfiles || {})[pid]?.label || "") ? "" : e.target.value);
        opnieuw();
        if (e.target.type === "checkbox") renderTegelLijst();
        renderMeters();
    });
    document.getElementById("tiles-list").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.type === "text") e.target.blur(); });
    document.getElementById("visible-blocks-list").addEventListener("change", renderTegelLijst);
    document.getElementById("btn-arrange-tiles").addEventListener("click", () => {
        document.querySelector('[data-tab="tab-dashboard"]').click();
        setTileArrangeMode(true);
    });
    document.getElementById("theme-choice").addEventListener("click", e => {
        const knop = e.target.closest("button");
        if (!knop) return;
        try { if (knop.dataset.thema) localStorage.setItem(THEME_KEY, knop.dataset.thema); else localStorage.removeItem(THEME_KEY); } catch (_) {}
        applyTheme(); renderThemaKeuze();
    });
    document.getElementById("btn-theme-toggle")?.addEventListener("click", renderThemaKeuze);
    document.getElementById("btn-unpair").addEventListener("click", () => document.getElementById("btn-logout").click());
    document.getElementById("history-export").addEventListener("click", e => { const b = e.target.closest("button"); if (b) exporteerHistorie(b.dataset.soort); });
}
