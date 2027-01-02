/* The Analyze tab: level and pace per account, the trend from the history, and use per model.
   The table uses the same figures as the tiles. Trend and models need the history of usage-api. usageApi asks it a
   question ("trend?account=…") and gives the JSON; null where that history cannot be reached, and then the trend is hidden.
   Loaded before app.js; uses its helpers only when something is drawn. */
let usageApi = null;
const analyze = { dagen: 7, venster: "week", account: "", accounts: [], grafiek: null, beurt: 0, getekend: null };
const OUD_MS = 30 * 60000;

/* ---- the accounts, for this tab and for Settings ---- */
// One line per account with figures. onzeker: old, failed, or from before a reset that has passed.
function accountRegels(now = Date.now()) {
    const regels = [];
    measuringSources().forEach(profile => PROVIDER_ORDER.forEach(provider => {
        if (!hasProviderData(provider, profile.syncStatus)) return;
        const sync = profile.syncStatus[provider], monthly = provider === "chatgpt" ? profile.syncStatus.codex : null;
        const limits = computeProviderPace(provider, sync, now, monthly)
            .filter(s => s.capPct != null && s.capPct !== "" && Number.isFinite(Number(s.capPct)));
        const resets = limits.map(s => s.remainingMs).filter(Number.isFinite), next = Math.min(...resets.filter(ms => ms > 0));
        const capacity = limits.map(s => Number(s.capPct));
        // Older message-count snapshots only supplied the tile's overall percentage.
        if (!capacity.length && Number.isFinite(sync?.pctRemaining)) capacity.push(sync.pctRemaining);
        const tijden = [sync, monthly].map(s => s?.lastSynced).filter(t => t > 0), gemeten = tijden.length ? Math.min(...tijden) : null;
        const mark = meterMark(profile, provider), fout = profile.lastError?.provider;
        const login = loginErrorNeedsLogin(profile.lastError) && (fout === provider || (fout === "codex" && provider === "chatgpt"));
        const oud = gemeten !== null && now - gemeten > OUD_MS, voorbij = resets.some(ms => ms <= 0);      // one window that was reset makes its figure old
        // Ahead of or behind the time left in the window, in percentage points; the tightest window counts.
        const marges = limits.filter(s => Number.isFinite(s.timePct) && (s.remainingMs > 0 || s.timePct > 0)).map(s => clampPct(s.capPct) - clampPct(s.timePct));
        regels.push({
            pid: profile.id, provider, naam: `${getBlockLabel(profile.id, provider) || profile.label} · ${PROVIDER_META[provider].name}`,
            rest: capacity.length ? Math.max(0, Math.min(100, ...capacity)) : null,
            gebruikt: Object.fromEntries(limits.map(s => [s.period, clampPct(100 - s.capPct)])),
            reset: Number.isFinite(next) ? compactDuration(next) : voorbij ? "Due now" : "—",
            marge: marges.length ? Math.min(...marges) : null,
            gemeten, oud, mislukt: !!mark?.failed, onzeker: oud || voorbij || login || !!mark?.failed || gemeten === null,
            melding: mark?.failed ? (mark.login ? "Login expired" : "Measuring failed") : login ? "Logged out?" : "",
            bron: mark ? "Meter" : "Chrome"
        });
    }));
    return regels.sort((a, b) => (b.rest ?? -1) - (a.rest ?? -1) || a.naam.localeCompare(b.naam));
}
function beeindigdeAccounts() {
    return measuringSources().flatMap(p => PROVIDER_ORDER.filter(pr => p.syncStatus?.ended?.[pr] && !hasProviderData(pr, p.syncStatus))
        .map(pr => ({ pid: p.id, provider: pr, naam: `${getBlockLabel(p.id, pr) || p.label} · ${PROVIDER_META[pr].name}`, op: Number(p.syncStatus.ended[pr]) })));
}

// Same limits as the tiles: behind the time left is Watch, more than 15 points behind is Too fast.
function tempoHTML(r) {
    if (r.marge === null || r.onzeker) return "—";
    const [soort, tekst] = r.marge >= 0 ? ["goed", ""] : r.marge >= -15 ? ["let-op", "Watch"] : ["te-snel", "Too fast"];
    return `<span class="tempo ${soort}"${tekst ? "" : ' title="On pace" aria-label="On pace"'}>${tekst}</span>`;
}
function renderAccounts() {
    const now = Date.now(), regels = accountRegels(now).filter(r => inGroep(r.pid, r.provider)), beste = regels.find(r => r.rest !== null && !r.onzeker);
    const balk = (r, soort) => {
        const pct = r.gebruikt[soort];
        return pct === undefined ? "<td>—</td>" : `<td><progress max="100" value="${pct}" aria-hidden="true"></progress> ${r.onzeker ? "~" : ""}${pct}%</td>`;
    };
    document.getElementById("accounts-body").innerHTML = regels.map(r => `<tr${r.onzeker ? ' class="onzeker"' : ""}>
        <th scope="row"><span class="account-stip ${r.provider}"></span>${escapeHtmlSafe(r.naam)}${r === beste && regels.length > 1 ? ' <span class="account-flag best">Best</span>' : ""}${r.melding ? ` <span class="account-flag fout">${r.melding}</span>` : ""}${r.gebruikt.month === undefined ? "" : `<small>Month used ${r.gebruikt.month}%</small>`}${r.rest !== null && !["session", "week", "month"].some(s => s in r.gebruikt) ? `<small>Used ${clampPct(100 - r.rest)}%</small>` : ""}</th>
        ${balk(r, "session")}${balk(r, "week")}<td>${escapeHtmlSafe(r.reset)}</td><td>${tempoHTML(r)}</td>
        <td>${r.gemeten === null ? "—" : r.oud ? `<span class="account-flag">${escapeHtmlSafe(compactDuration(now - r.gemeten))}</span>` : escapeHtmlSafe(compactDuration(now - r.gemeten))}</td></tr>`).join("")
        || '<tr><td colspan="6" class="table-empty">No account measurements yet.</td></tr>';
    const klaar = beeindigdeAccounts().filter(k => inGroep(k.pid, k.provider)), vak = document.getElementById("accounts-ended");
    vak.hidden = !klaar.length;
    vak.querySelector("summary").textContent = `Ended (${klaar.length})`;
    vak.querySelector("ul").innerHTML = klaar.map(k => `<li><span>${escapeHtmlSafe(k.naam)}</span><small>${k.op > 1e12 ? new Date(k.op).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ""}</small></li>`).join("");
    if (!usageApi) renderModellen();
}

/* ---- trend and models ---- */
const ANALYZE_KLEUR = { claude: "--color-claude", chatgpt: "--color-chatgpt", antigravity: "--color-antigravity", gemini: "--color-gemini", zai: "--color-zai" };
const utcDag = ms => new Date(ms).toISOString().slice(0, 10);
// The windows of an account are called 5u, week, gemini:5u, 3p:week, week:fable, …. Antigravity has two pots: the table and
// the tile show gemini, so the trend too. A limit for one model alone is no trend of the account.
const vensterVan = (a, soort) => [soort, "gemini:" + soort].find(naam => a.vensters.some(v => v.venster === naam));
const gekozenAccounts = () => analyze.accounts.filter(a => inGroepHistorie(a.id) && (analyze.account ? a.id === analyze.account : !a.beeindigd_op));

// On opening the tab and on a choice; never by itself.
async function renderAnalyse(opnieuw = true) {
    const beurt = ++analyze.beurt, vak = document.getElementById("analyze-trend"), leeg = document.getElementById("trend-empty");
    document.querySelectorAll("#analyze-filter [data-dagen]").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.dagen) === analyze.dagen)));
    document.querySelectorAll("#analyze-filter [data-venster]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.venster === analyze.venster)));
    vak.hidden = document.getElementById("analyze-filter").hidden = !usageApi;
    if (!usageApi) return renderModellen();
    const tot = utcDag(Date.now()), van = utcDag(Date.now() - (analyze.dagen - 1) * 86400e3);
    try {
        if (opnieuw || !analyze.accounts.length) {
            analyze.accounts = (await usageApi("quota")).accounts || [];
            if (beurt !== analyze.beurt) return;
            vulAccountKeuze();
        }
        const lijst = gekozenAccounts().map(a => ({ a, venster: vensterVan(a, analyze.venster) })).filter(x => x.venster);
        const [modellen, ...reeksen] = await Promise.all([
            usageApi(`verbruik?van=${van}&tot=${tot}&groep=account,model`),
            ...lijst.map(({ a, venster }) => usageApi(`trend?account=${encodeURIComponent(a.id)}&venster=${encodeURIComponent(venster)}&van=${van}&tot=${tot}&per=${analyze.dagen === 7 ? "uur" : "dag"}`))
        ]);
        if (beurt !== analyze.beurt) return;
        analyze.getekend = lijst.map(({ a }, i) => ({ a, perioden: reeksen[i].perioden || [] })).filter(r => r.perioden.some(hoogstePunt));
        leeg.textContent = analyze.getekend.length ? "" : "No measurements in this period.";
        tekenTrend();
        renderModellen(modellen.rijen || []);
    } catch (e) {
        if (beurt !== analyze.beurt) return;
        analyze.getekend = null;
        tekenTrend();
        leeg.textContent = "History not available. Try again later.";
        renderModellen([]);
    }
}
function vulAccountKeuze() {
    const keuze = document.getElementById("analyze-account"), soorten = new Map(), lijst = analyze.accounts.filter(a => inGroepHistorie(a.id));
    if (analyze.account && !lijst.some(a => a.id === analyze.account)) analyze.account = "";
    lijst.forEach(a => {
        const groep = a.beeindigd_op ? "Ended" : PROVIDER_META[a.dienst]?.name || a.dienst;
        soorten.set(groep, [...(soorten.get(groep) || []), a]);
    });
    keuze.innerHTML = '<option value="">All accounts</option>' + [...soorten].sort(([a], [b]) => (a === "Ended") - (b === "Ended")).map(([groep, lijst]) =>
        `<optgroup label="${escapeHtmlSafe(groep)}">${lijst.map(a => `<option value="${escapeHtmlSafe(a.id)}">${escapeHtmlSafe(a.naam || a.id)}</option>`).join("")}</optgroup>`).join("");
    keuze.value = analyze.account;
}

// Without a known reset the figure is less certain, but for some accounts it is all there is: drawn faint.
const hoogstePunt = p => p.hoogste || p.zonder_reset?.hoogste || null;
// A line stops at a gap: no measurement is never drawn as a figure.
function tekenTrend() {
    if (analyze.grafiek) { analyze.grafiek.destroy(); analyze.grafiek = null; }
    const canvas = document.getElementById("trend-chart"), reeksen = analyze.getekend || [];
    canvas.parentElement.hidden = !reeksen.length;
    if (!reeksen.length || typeof Chart === "undefined") return;
    const perUur = analyze.dagen === 7, inkt = themeVar("--text-muted", "#9ca3af"), raster = `rgba(${themeVar("--fg-rgb", "255,255,255")},${isLightTheme() ? "0.08" : "0.05"})`;
    const starts = [...new Set(reeksen.flatMap(r => r.perioden.map(p => p.start)))].filter(s => Date.parse(s) <= Date.now()).sort();
    const smal = canvas.parentElement.clientWidth < 500;
    const dag = iso => new Date(iso).toLocaleDateString("en-GB", { weekday: perUur ? "short" : undefined, day: "numeric", month: perUur ? undefined : "short" });
    // Per service one colour; a second account of that service gets dashes. Fixed per account, whatever is chosen.
    const streep = a => [[], [7, 4], [2, 3]][analyze.accounts.filter(x => x.dienst === a.dienst && !x.beeindigd_op === !a.beeindigd_op).indexOf(a) % 3];
    analyze.grafiek = new Chart(canvas, {
        type: "line",
        data: { labels: starts, datasets: reeksen.map(({ a, perioden }) => {
            const op = new Map(perioden.map(p => [p.start, hoogstePunt(p)?.pct ?? null])), vaag = new Set(perioden.filter(p => !p.hoogste).map(p => p.start)), kleur = themeVar(ANALYZE_KLEUR[a.dienst] || "--text-muted", "#9ca3af");
            const punten = starts.map(s => op.get(s) ?? null);
            const los = i => punten[i] !== null && (punten[i - 1] ?? null) === null && (punten[i + 1] ?? null) === null;
            return { label: a.naam || a.id, data: punten, borderColor: kleur, backgroundColor: kleur, borderWidth: 2, borderDash: streep(a), spanGaps: false, vaag,
                segment: { borderColor: ctx => (vaag.has(starts[ctx.p1DataIndex]) ? Chart.helpers.color(kleur).alpha(0.5).rgbString() : undefined) },
                pointRadius: ctx => (los(ctx.dataIndex) ? 3 : 0), pointHoverRadius: 4, tension: 0 };
        }) },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false },
            plugins: {
                legend: { display: reeksen.length > 1, position: "bottom", labels: { color: inkt, font: { family: "Inter" }, boxHeight: 0, boxWidth: 26 } },
                tooltip: { callbacks: { title: items => dag(items[0].label) + (perUur ? " " + new Date(items[0].label).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""), label: c => ` ${c.dataset.label}: ${c.dataset.vaag.has(c.label) ? "~" : ""}${Math.round(c.parsed.y)}%` } }
            },
            scales: {
                x: { grid: { display: false }, ticks: { color: inkt, maxRotation: 0, autoSkip: !perUur, maxTicksLimit: 8,
                    callback(v) { const s = this.getLabelForValue(v); return !perUur || new Date(s).getHours() === 0 ? (smal && perUur ? dag(s).slice(0, 3) : dag(s)) : null; } } },
                y: { min: 0, max: 100, grid: { color: raster }, ticks: { color: inkt, stepSize: 25, callback: v => v + "%" } }
            }
        }
    });
}

// rijen: tokens from the logs of Codex and Claude. Without them: the shares the tiles know.
function renderModellen(rijen) {
    const vak = document.getElementById("analyze-models"), lijst = vak.querySelector(".model-lijst");
    const regel = (kleur, naam, wie, breedte, waarde) => `<li><span class="model-naam"><span class="account-stip ${kleur}"></span>${escapeHtmlSafe(naam)}<small>${escapeHtmlSafe(wie)}</small></span>
        <span class="model-balk"><span class="${kleur}" style="width:${Math.max(0, Math.min(100, breedte)).toFixed(1)}%"></span></span><span class="model-waarde">${escapeHtmlSafe(waarde)}</span></li>`;
    let regels = [];
    if (rijen) {
        const namen = new Map(analyze.accounts.map(a => [a.id, a])), gekozen = rijen.filter(r => r.output > 0 && inGroepHistorie(r.account) && (!analyze.account || r.account === analyze.account)).sort((a, b) => b.output - a.output);
        const meeste = gekozen[0]?.output || 1, kort = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
        // The logs of Claude carry no account: the history puts everybody's under one name.
        regels = gekozen.map(r => regel(r.bron === "claude" ? "claude" : "chatgpt", r.model || "Unknown", r.bron === "claude" ? "Claude, not split" : namen.get(r.account)?.naam || r.account || "", r.output / meeste * 100, kort.format(r.output)));
    } else regels = usageRowsFromProfiles().rows.flatMap(item => {
        const totaal = item.segments.reduce((som, s) => som + s.value, 0);
        return item.segments.map(s => regel(item.provider === "claude" ? "claude" : "chatgpt", s.label, item.who, s.value / totaal * 100, usageShare(s.value, totaal)));
    });
    vak.hidden = !regels.length;
    vak.querySelector("small").textContent = rijen ? "Output tokens" : "Share per account";
    lijst.innerHTML = regels.join("");
}

function initAnalyze() {
    document.getElementById("analyze-filter").addEventListener("click", e => {
        const knop = e.target.closest("button");
        if (!knop) return;
        if (knop.dataset.dagen) analyze.dagen = Number(knop.dataset.dagen); else analyze.venster = knop.dataset.venster;
        renderAnalyse(false);
    });
    document.getElementById("analyze-account").addEventListener("change", e => { analyze.account = e.target.value; renderAnalyse(false); });
}
