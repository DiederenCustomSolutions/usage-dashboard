/* Groups of accounts as a view: All, or the accounts of one group. Nothing is protected by it, every figure is still read.
   Which account is in which group comes from the server (v2/server.mjs, /api/groepen), never from this repo. With access per
   person (lib/toegang.js) it comes with the figures, and then only what this person may see is there at all. Without both
   there are no groups. The choice belongs to this device. Loaded before app.js. */
const GROEP_KEUZE = "lt_groep";
const groepen = { lijst: [], keuze: "" };
try { groepen.keuze = localStorage.getItem(GROEP_KEUZE) || ""; } catch (e) {}

// A chosen profile goes before the group. Unknown, one group or none: everything.
const actieveGroep = () => (groepen.lijst.length > 1 && !state.selectedProfileId && groepen.lijst.find(g => g.id === groepen.keuze)) || null;
function inGroep(pid, provider) { const g = actieveGroep(); return !g || g.tegels.includes(pid + "|" + provider); }
// By the account name of usage-api.
function inGroepHistorie(account) { const g = actieveGroep(); return !g || g.historie.includes(account); }

function zetGroep(id) {
    groepen.keuze = id;
    try { if (id) localStorage.setItem(GROEP_KEUZE, id); else localStorage.removeItem(GROEP_KEUZE); } catch (e) {}
}
// pid: one profile. Otherwise all profiles, of this group ("" is All).
function kiesWeergave(pid, groep = "") {
    const eerst = actieveGroep();
    state.selectedProfileId = pid;
    if (!pid) zetGroep(groep);
    groepTeken(eerst);
}
function groepTeken(eerst) {
    renderProfileBar();
    renderDashboardProgress();
    applyBlockVisibility();
    renderMultiProfileCards();
    renderMobileSyncSettings();
    if (eerst === actieveGroep()) return;
    vulAccountKeuze();
    if (document.getElementById("tab-analytics").classList.contains("active")) { renderAccounts(); renderAnalyse(false); }
}

// Once per opening of the page.
async function laadGroepen() {
    try { groepen.lijst = (await usageApi("groepen")).groepen || []; } catch (e) { return; }
    if (actieveGroep()) groepTeken(null);
}

// Of lib/toegang.js, with every read; null: not from there.
function groepenNeem(lijst) {
    if (!lijst) return;
    const nieuw = lijst.map(g => ({ id: g.id, naam: g.naam, tegels: g.tegels.map(t => t.replace("/", "|")), historie: [] }));
    if (JSON.stringify(nieuw) === JSON.stringify(groepen.lijst)) return;
    const eerst = actieveGroep();
    groepen.lijst = nieuw;
    if (eerst || actieveGroep()) groepTeken(eerst);
}

// In the profile menu, above the profiles. Empty without a choice to make.
function groepMenuHTML() {
    if (groepen.lijst.length < 2) return "";
    const nu = actieveGroep();
    return groepen.lijst.map(g => `<button class="psm-profile-item ${g === nu ? "active" : ""}" data-psm-groep="${escapeHtmlSafe(g.id)}">
        <span class="psm-dot" style="background:var(--color-gemini);"></span><span class="psm-name">${escapeHtmlSafe(g.naam)}</span></button>`).join("")
        + (toegang.mij ? "" : '<p class="psm-note">Preview. Access is not limited yet.</p>') + '<div class="psm-divider"></div>';
}
