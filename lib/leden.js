/* Who has access, in Settings: per group the members, inviting, withdrawing, removing, a new key, and an own extra device.
   Drawn only from meta.toegang (lib/toegang.js); without it there is nothing here. What somebody may not do is not there, and the
   server decides again. Loaded before app.js. */
const LEDEN_NAAM = /^(?=.*\S)[^@\p{C}]{1,80}$/u;
const leden = { paneel: "", bezig: false };
const ledenIk = () => toegang.mij.ik;
const ledenTijd = u => `${escapeHtmlSafe(compactDuration(u.tot - kluisNu()))} left`;
const ledenKnop = (wat, tekst, id = "", soort = "") => `<button type="button" class="btn-secondary ${soort}" data-leden="${wat}" data-id="${escapeHtmlSafe(id)}">${tekst}</button>`;

/* ---- the panel ---- */
function ledenHTML() {
    const { ik, groepen: mijn, personen, uitnodigingen = [], uitnodigen } = toegang.mij, naam = p => `<strong>${escapeHtmlSafe(p.naam)}</strong>`;
    const code = u => `<li>${naam(u)}<small>${u.soort === "persoon" ? "Invited" : "New key"}, ${ledenTijd(u)}</small><span class="leden-knoppen">${ledenKnop("toon", "Show", u.id)}${ledenKnop("intrekken", "Withdraw", u.id)}</span></li>`;
    const lid = p => `<li>${naam(p)}${p.id === ik.id ? "<small>You</small>" : `<span class="leden-knoppen">${uitnodigen ? ledenKnop("sleutel", "New key", p.id) : ""}${ledenKnop("verwijderen", "Remove", p.id)}</span>`}</li>`;
    const groep = (g, wie, open) => `<div class="settings-kop"><h4>${escapeHtmlSafe(g.naam)}</h4>${g.id && uitnodigen ? ledenKnop("uitnodigen", '<i class="fa-solid fa-user-plus"></i> Invite', g.id) : ""}</div><ul class="settings-lijst">${wie.map(lid).join("")}${open.map(code).join("")}</ul>`;
    const los = (personen || []).filter(p => !p.groepen.length), rest = uitnodigingen.filter(u => u.soort !== "persoon" && u.persoon !== ik.id), eigen = uitnodigingen.find(u => u.soort !== "persoon" && u.persoon === ik.id);
    const beheer = ik.beheerder && personen ? mijn.map(g => groep(g, personen.filter(p => p.groepen.includes(g.id)), uitnodigingen.filter(u => u.soort === "persoon" && u.groep === g.id))).join("")
        + (los.length ? groep({ naam: "No group" }, los, []) : "") + (rest.length ? `<ul class="settings-lijst">${rest.map(code).join("")}</ul>` : "") : "";
    return `<h3><i class="fa-solid fa-user-group"></i> ${beheer ? "People &amp; devices" : "Your devices"}</h3>${beheer}
        <div class="settings-knoppen">${ledenKnop("toestel", '<i class="fa-solid fa-mobile-screen-button"></i> Add a device')}${ledenKnop("eigen-sleutel", '<i class="fa-solid fa-key"></i> Replace my key')}</div>
        ${eigen ? `<ul class="settings-lijst"><li><strong>Device code</strong><small>${ledenTijd(eigen)}</small><span class="leden-knoppen">${ledenKnop("toon", "Show", eigen.id)}${ledenKnop("intrekken", "Withdraw", eigen.id)}</span></li></ul>` : ""}`;
}
// With every read of the figures.
function ledenTeken() {
    const vak = document.getElementById("settings-toegang"), aan = !!toegang.mij, html = aan ? ledenHTML() : "";
    vak.hidden = document.getElementById("nav-toegang").hidden = !aan;
    // The code for everything is not for who has a key of his own: a code for one device takes its place.
    document.getElementById("client-pair-phone").hidden = aan;
    const tekst = document.getElementById("inlog-nieuw-tekst");
    if (tekst) tekst.textContent = aan ? "Add account" : "Add user";
    if (html !== leden.paneel) vak.innerHTML = leden.paneel = html;
}

/* ---- the window ---- */
function ledenVenster(titel, inhoud, knoppen) {
    let v = document.getElementById("leden-venster");
    if (!v) {
        v = document.createElement("dialog");
        v.id = "leden-venster";
        v.className = "inlog-venster";
        v.setAttribute("aria-labelledby", "leden-titel");
        v.addEventListener("cancel", e => { e.preventDefault(); if (!leden.bezig) v.remove(); });
        v.addEventListener("click", e => { const k = e.target.closest("[data-venster]"); if (k) v.doe[k.dataset.venster](k); });
        v.addEventListener("submit", e => { e.preventDefault(); v.doe.ja(); });
        document.body.append(v);
        v.showModal();
    }
    v.doe = { sluit: () => v.remove() };
    v.innerHTML = `<form><h3 id="leden-titel">${titel}</h3>${inhoud}<div class="inlog-knoppen">${knoppen.map(([tekst, doe, soort = ""], n) => { v.doe[`k${n}`] = doe || v.doe.sluit; if (soort.includes("hoofd")) v.doe.ja = v.doe[`k${n}`]; return `<button type="button" class="inlog-knop ${soort}" data-venster="k${n}">${tekst}</button>`; }).join("")}</div></form>`;
    return v;
}
const ledenFout = (code, opnieuw) => ledenVenster("Not done", `<p class="inlog-fout" role="alert">${TOEGANG_FOUTEN[code] || TOEGANG_FOUTEN.opslag}</p>`, [["Close"], ...(opnieuw && code !== "onbekend" ? [["Try again", opnieuw, "hoofd"]] : [])]);
// Asks it, with the window saying so. Afterwards: dan() or what went wrong.
async function ledenVraag(titel, doe, rest, dan) {
    if (leden.bezig) return;
    leden.bezig = true;
    ledenVenster(titel, '<p role="status"><i class="fa-solid fa-spinner fa-spin"></i> One moment…</p>', []);
    const fout = await (doe === "eigen" ? toegangNieuweSleutel() : toegangVraag(doe, rest)).catch(() => "opslag");
    leden.bezig = false;
    if (fout) ledenFout(fout, () => ledenVraag(titel, doe, rest, dan));
    else if (dan) await dan(); else document.getElementById("leden-venster")?.remove();
}
const ledenZeker = (titel, regels, knop, doe) => ledenVenster(titel, regels.map(r => `<p>${r}</p>`).join(""), [["Cancel"], [knop, doe, "hoofd gevaar"]]);

// The code that was just made: it can come a moment after the answer.
async function ledenNieuweCode(welke) {
    const vind = () => (toegang.mij?.uitnodigingen || []).filter(welke).sort((a, b) => b.tot - a.tot)[0];
    if (!vind()) await toegangTot(() => !!vind(), 15000);
    const u = vind();
    if (u) ledenCode(u); else ledenFout("stil");
}
function ledenCode(u) {
    const link = toegangLink(u.code), eigen = u.persoon === ledenIk().id, naam = escapeHtmlSafe(u.naam), dagen = u.soort === "persoon" || !eigen;
    const v = ledenVenster(eigen ? "Add a device" : u.soort === "persoon" ? `Invite for ${naam}` : `New key for ${naam}`,
        `<div class="leden-qr">${pairingQrSvg(link)}</div><p>Works once, for ${dagen ? "24 hours" : "10 minutes"}</p>`,
        [["Close"], ["Copy link", () => navigator.clipboard.writeText(link).then(() => showToast(`<i class="fa-solid fa-copy"></i> Link copied.`)).catch(() => welkomFout("Could not copy."))],
            ...(navigator.share ? [["Share", () => navigator.share({ url: link }).catch(() => {}), "hoofd"]] : [])]);
    // Used while it is on the screen.
    toegangTot(d => !(d.toegang?.uitnodigingen || []).some(x => x.id === u.id), Math.max(0, u.tot - kluisNu())).then(weg => {
        if (!v.isConnected || !v.querySelector(".leden-qr") || v.code !== u.id) return;
        ledenVenster(!weg || kluisNu() >= u.tot ? "This link has expired" : eigen ? "Device added" : u.soort === "persoon" ? `${naam} joined` : `${naam} has a new key`, "", [["Close", null, "hoofd"]]);
    });
    v.code = u.id;
}

const LEDEN = {
    uitnodigen(id, was = "", fout = "") {
        const g = toegang.mij.groepen.find(x => x.id === id);
        if (!g) return;
        const v = ledenVenster(`Invite to ${escapeHtmlSafe(g.naam)}`, `<input type="text" id="leden-naam" aria-label="Name" placeholder="Name" maxlength="80" autocomplete="off" value="${escapeHtmlSafe(was)}">
            ${fout ? `<p class="inlog-fout" role="alert">${fout}</p>` : ""}<p>Members see each other's account names</p>`, [["Cancel"], ["Make link", () => {
            const naam = document.getElementById("leden-naam").value.trim(), al = new Set((toegang.mij.uitnodigingen || []).map(u => u.id));
            if (!LEDEN_NAAM.test(naam)) return LEDEN.uitnodigen(id, naam, naam ? "Use a name without @" : "Fill in a name");
            ledenVraag("Making the link", "uitnodigen", { naam, groep: id }, () => ledenNieuweCode(u => u.soort === "persoon" && !al.has(u.id)));
        }, "hoofd"]]);
        v.querySelector("input").focus();
    },
    toestel: () => { const al = new Set((toegang.mij.uitnodigingen || []).map(u => u.id)); ledenVraag("Making the code", "toestel", {}, () => ledenNieuweCode(u => u.soort !== "persoon" && u.persoon === ledenIk().id && !al.has(u.id))); },
    toon(id) { const u = toegang.mij.uitnodigingen.find(x => x.id === id); if (u) ledenCode(u); },
    intrekken: id => ledenVraag("Withdrawing", "intrekken", { uitnodiging: id }),
    verwijderen(id) {
        const p = toegang.mij.personen.find(x => x.id === id);
        if (p) ledenZeker(`Remove ${escapeHtmlSafe(p.naam)}?`, ["Access and measuring stop at once", "This cannot be undone"], "Remove", () => ledenVraag("Removing", "verwijderen", { persoon: id }));
    },
    sleutel(id) {
        const p = toegang.mij.personen.find(x => x.id === id);
        if (p) ledenZeker(`New key for ${escapeHtmlSafe(p.naam)}?`, ["All current devices lose access", "Open invites expire"], "New key", () => ledenVraag("Making the link", "sleutel", { persoon: id }, () => ledenNieuweCode(u => u.soort !== "persoon" && u.persoon === id)));
    },
    "eigen-sleutel": () => ledenZeker("Replace your key?", ["Your other devices lose access", "Open invites expire"], "Replace", () => ledenVraag("Replacing your key", "eigen")),
};
document.addEventListener("click", e => {
    const k = e.target.closest?.("[data-leden]");
    if (k && toegang.mij) LEDEN[k.dataset.leden](k.dataset.id);
});
