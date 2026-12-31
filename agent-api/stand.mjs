// Answers of /v1/quota, /v1/pace, /v1/resets and /v1/trend, calculated from rows of limieten, tegoeden,
// accounts and meterstand. Pure functions: the worker reads and calls them, the caller passes the time.
// What counts as "now" is decided in one place, actueel(); all four answers use it.

const MIN = 60000, UUR = 60 * MIN, DAG = 24 * UUR;
// Two reset times this close are the same window. Seen in the real history: sources differ by at most 5 seconds,
// and two windows in use were never less than 3 minutes apart.
const MARGE = MIN;
// A pc clock may run this much ahead; the intake accepts the same (MAX_KLOKVERSCHIL_MS in server.mjs).
const KLOKVERSCHIL = 5 * MIN;
// Before this part of the window has passed, one rounded percent decides the whole forecast.
const VROEG = 0.05;

const LENGTES = { "5u": 5 * UUR, week: 7 * DAG, maand: 31 * DAG };
// "5u", "week:fable", "gemini:week"; null for a window of unknown length.
export const vensterLengte = venster => LENGTES[venster.split(":").find(deel => Object.hasOwn(LENGTES, deel))] ?? null;

// How far back the rows must go to tell the current state: any older window has ended by then.
export const terugkijk = venster => vensterLengte(venster) ?? 400 * DAG;

// Expiry of a credit, in ms. The same check at intake and when reading an older row.
export const verloopOk = (tijd, gemeten) => Number.isFinite(tijd) && Math.abs(tijd - gemeten) <= 400 * DAG;

const ms = tijd => tijd == null ? null : Date.parse(tijd);
const iso = tijd => tijd == null || Number.isNaN(new Date(tijd).getTime()) ? null : new Date(tijd).toISOString();
const rond = getal => Math.round(getal * 10) / 10;
const klem = pct => Math.max(0, Math.min(100, Math.round(pct)));
const leeftijd = (gemeten, now) => Math.max(0, Math.floor((now - gemeten) / MIN));

// The same rule as paceStatusHTML in app.js; a test compares the two.
export function paceOordeel(over, tijd) {
    if (over >= tijd) return "op schema";
    return tijd - over <= 15 ? "let op" : "te snel";
}

// The reset time tells which window a measurement belongs to, never the height of the percentage.
// Rows of the same moment are judged together, so neither their order nor the name of the source matters.
// Returns the rows from old to new, each with its place:
//   "onbekend"  no reset time, or one further away than the window is long: cannot be placed
//   "oud"       a measurement of an earlier window, or of one that had already ended: changes nothing
//   "naast"     another row of the same moment was chosen
//   "lopend"    the figure of that moment; punten = used since the previous one in its window (null for the very first),
//               gereset = the window before it had been used, gedaald = lower than the previous one in its window,
//               oneens = what the rows of this moment contradict each other about, or null
export function deelIn(rijen) {
    const delen = rijen.map(rij => ({ rij, tijd: ms(rij.gemeten_op), reset: ms(rij.reset_op), pct: rij.gebruikt_pct }));
    // Within a moment the highest use comes last, then the latest reset. The names only decide which of two equal rows is shown.
    const tekst = d => `${d.rij.bron} ${d.rij.pc}`;
    delen.sort((a, b) => a.tijd - b.tijd || a.pct - b.pct || (a.reset ?? 0) - (b.reset ?? 0) || (tekst(a) < tekst(b) ? -1 : 1));
    // Every window that gave a figure: its reset, last figure and whether it was used.
    const vensters = [];
    // nieuwste: the latest reset any row named; that window is the running one, also when a row of an older one was chosen.
    let nieuwste = null, vorig = null;
    for (let i = 0, eind; i < delen.length; i = eind) {
        const { tijd } = delen[i];
        for (eind = i + 1; eind < delen.length && delen[eind].tijd === tijd;) eind++;
        const samen = delen.slice(i, eind), lengte = vensterLengte(samen[0].rij.venster);
        const plaatsbaar = samen.filter(d => d.reset !== null && (lengte === null || d.reset - tijd <= lengte + MARGE));
        for (const d of samen) d.soort = plaatsbaar.includes(d) ? "oud" : "onbekend";
        const lopend = plaatsbaar.filter(d => nieuwste === null || d.reset + KLOKVERSCHIL > tijd);
        // Only rows of earlier windows: nothing new about the running one.
        if (!lopend.some(d => nieuwste === null || d.reset >= nieuwste - MARGE)) continue;
        nieuwste = Math.max(nieuwste ?? -Infinity, ...lopend.map(d => d.reset));
        // In doubt the highest use, so the room left never looks too good. A reset still to come goes before one that has passed.
        const deel = lopend.findLast(d => d.reset > tijd) ?? lopend.at(-1);
        for (const d of lopend) d.soort = "naast";
        const { reset, pct } = deel;
        // The reset of an unused window moves along with the clock; it is fixed at the first use.
        const bekend = vensters.findLast(v => Math.abs(v.reset - reset) <= MARGE) ?? vensters.findLast(v => !v.gebruikt && v.reset < reset);
        const venster = bekend ?? { reset, pct: 0, gebruikt: false };
        if (!bekend) vensters.push(venster);
        Object.assign(deel, { soort: "lopend", gereset: !bekend && vorig !== null && vorig.gebruikt, gedaald: pct < venster.pct,
            punten: vorig === null ? null : Math.max(0, pct - venster.pct),
            oneens: samen.some(d => d.reset !== null && Math.abs(d.reset - reset) > MARGE) ? "bronnen oneens over de reset"
                : samen.some(d => d.pct !== pct) ? "bronnen oneens over het percentage" : null });
        if (!venster.gebruikt) venster.reset = reset;
        venster.pct = pct;
        venster.gebruikt ||= pct > 0;
        vorig = venster;
    }
    return delen;
}

const herkomst = (rij, now) => ({ gemeten_op: iso(ms(rij.gemeten_op)), leeftijd_min: leeftijd(ms(rij.gemeten_op), now), bron: rij.bron, pc: rij.pc });
const meting = (rij, now) => ({ pct: rij.gebruikt_pct, ...herkomst(rij, now) });

// The current state of one window: value, time, source, reliability and error code together. The last measurement
// of the running window counts. A newer one that cannot be placed is shown apart and makes the state unreliable.
export function actueel(rijen, { now, maxMin = 15, foutcode = null }) {
    const delen = deelIn(rijen), nu = delen.findLast(deel => deel.soort === "lopend"), rij = nu?.rij;
    // At the same moment it only matters when it says something else.
    const los = delen.findLast(deel => deel.soort === "onbekend" && !(deel.tijd === nu?.tijd && deel.pct === nu.pct));
    const gemeten = nu?.tijd, reset = nu?.reset ?? null, recent = delen.filter(deel => gemeten - deel.tijd <= maxMin * MIN);
    const nieuwer = los && (!nu || los.tijd >= gemeten) ? meting(los.rij, now) : null;
    const voorbij = rij !== undefined && reset <= now, bekend = rij !== undefined && !voorbij;
    const reden = !rij ? "reset onbekend"
        : voorbij ? "reset voorbij"
        : nieuwer && los.tijd > gemeten ? "nieuwere meting zonder bruikbare resettijd"
        // Another recent measurement names an earlier reset that is still to come: early reset or not, nothing here tells.
        : recent.some(deel => deel.soort === "oud" && deel.reset > deel.tijd) ? "bronnen oneens over de reset"
        : recent.findLast(deel => deel.oneens)?.oneens ? recent.findLast(deel => deel.oneens).oneens
        : now - gemeten > maxMin * MIN ? "meting te oud"
        // A window only fills up: a drop is an early reset or an old figure, and the reset time does not tell which.
        : recent.some(deel => deel.gedaald) ? "gedaald binnen het venster"
        : null;
    return {
        venster: rijen[0].venster,
        toestand: !rij ? "reset onbekend" : voorbij ? "gereset, nog niet gemeten" : "gemeten",
        gebruikt_pct: bekend ? rij.gebruikt_pct : null,
        over_pct: bekend ? rond(100 - rij.gebruikt_pct) : null,
        ...(voorbij ? { voor_reset_pct: rij.gebruikt_pct } : {}),
        reset_op: iso(reset),
        min_tot_reset: bekend ? Math.ceil((reset - now) / MIN) : null,
        ...(rij ? herkomst(rij, now) : { gemeten_op: null, leeftijd_min: null, bron: null, pc: null }),
        betrouwbaar: reden === null, onbetrouwbaar_omdat: reden,
        nieuwer_zonder_reset: nieuwer,
        foutcode
    };
}

// Sources that read the limits as data and leave out a window only when it is not there. Reading the screen can miss one.
const VOLLEDIG = ["api", "codex-cli"];
// An account can lose its 5-hour limit; its last row then stays behind for ever. Absence is only proof when a source that
// does report the window (bronnen, for this service) left it out twice in a row, at least a minute apart and the first time
// more than five hours after the window was last seen. A measurement counts when actueel() called the week certain at that
// moment and placed every row this source had then. Anything else from that source, or a failed attempt (gebroken), starts
// the count again. Reported again, or in any doubt: the window counts.
function vijfuur(v, rijen, week, bronnen, gebroken, opties) {
    if (!week?.length || opties.foutcode !== null) return v;
    const stand = actueel(week, opties);
    if (!stand.betrouwbaar) return v;
    const laatste = rijen.reduce((a, b) => ms(b.gemeten_op) > ms(a.gemeten_op) ? b : a);
    const genoeg = tijd => tijd - ms(laatste.gemeten_op) > vensterLengte("5u") + MARGE;
    const bruikbaar = (tijd, bron) => {
        const tot = week.filter(rij => ms(rij.gemeten_op) <= tijd), toen = actueel(tot, { ...opties, now: tijd });
        return toen.betrouwbaar && ms(toen.gemeten_op) === tijd
            && deelIn(tot).every(d => d.tijd !== tijd || d.rij.bron !== bron || d.soort === "lopend" || d.soort === "naast");
    };
    // Any source that made the week measurement of this moment may prove it.
    const bewijs = VOLLEDIG.filter(bron => bronnen.includes(bron)).some(bron => {
        const tijden = [...new Set(week.filter(rij => rij.bron === bron).map(rij => ms(rij.gemeten_op)))].sort((a, b) => b - a);
        if (tijden[0] !== ms(stand.gemeten_op)) return false;
        const breuk = Math.max(-Infinity, ...gebroken.filter(g => g.bron === null || g.bron === bron).map(g => ms(g.op)));
        for (const tijd of tijden) {
            if (tijd <= breuk || !genoeg(tijd) || !bruikbaar(tijd, bron)) return false;
            if (tijd <= tijden[0] - MIN) return true;
        }
        return false;
    });
    if (!bewijs) return v;
    const { voor_reset_pct, ...rest } = v;
    return { ...rest, ...(v.gemeten_op === iso(ms(laatste.gemeten_op)) && voor_reset_pct !== undefined ? { voor_reset_pct } : {}), ...herkomst(laatste, opties.now), betrouwbaar: false, onbetrouwbaar_omdat: "niet meer gemeld" };
}

// Moments that leave no row in limieten: a reading with an empty field (stand.gebroken, per source) and a failed attempt.
const breuken = (gebroken, meterstand) => [...gebroken ?? [], ...meterstand.filter(m => m.laatst_mislukt).map(m => ({ bron: null, op: m.laatst_mislukt }))];

function poging(rijen) {
    const laatste = rijen.reduce((a, b) => !a || b.laatst_geprobeerd > a.laatst_geprobeerd ? b : a, null);
    return laatste && { op: iso(ms(laatste.laatst_geprobeerd)), pc: laatste.pc,
        laatst_gelukt: iso(ms(laatste.laatst_gelukt)), foutcode: laatste.foutcode };
}

// stand.vensters: per window its rows, see actueel(). stand.bronnen: { dienst, bron } of every source that has reported a 5-hour window.
// stand.gebroken: { account, bron, op } the last reading of each source with an empty field.
export function quota(stand, { now, maxMin = 15, account = null, dienst = null, venster = null }) {
    const bekend = new Map(stand.accounts.map(rij => [rij.id, rij]));
    // A meter that never succeeded has no row in accounts.
    for (const rij of [...stand.meterstand, ...stand.tegoeden]) if (!bekend.has(rij.account)) bekend.set(rij.account, { id: rij.account });
    if (account !== null && !bekend.has(account)) {
        return { nu: iso(now), accounts: [{ id: account, vensters: [], laatste_poging: null, melding: "account onbekend" }] };
    }
    const accounts = [...bekend.values()]
        .filter(rij => (account === null || rij.id === account) && (dienst === null || rij.dienst === dienst))
        .sort((a, b) => a.id < b.id ? -1 : 1)
        .map(rij => {
            const meters = stand.meterstand.filter(m => m.account === rij.id), laatste = poging(meters);
            const eigen = stand.vensters.filter(([v]) => v.account === rij.id);
            const vensters = eigen.filter(([v]) => venster === null || v.venster === venster)
                .map(rijen => {
                    const opties = { now, maxMin, foutcode: laatste?.foutcode ?? null }, v = actueel(rijen, opties);
                    return v.venster !== "5u" ? v : vijfuur(v, rijen, eigen.find(([w]) => w.venster === "week"),
                        (stand.bronnen ?? []).filter(b => b.dienst === rij.dienst).map(b => b.bron),
                        breuken((stand.gebroken ?? []).filter(g => g.account === rij.id), meters), opties);
                });
            const melding = [
                rij.beeindigd_op ? "abonnement beëindigd" : null,
                !eigen.length ? "nog nooit gemeten" : !vensters.length ? "dit venster is nooit gemeten" : null
            ].filter(Boolean).join("; ");
            return {
                id: rij.id, naam: rij.naam ?? null, eigenaar: rij.persoon ?? null, dienst: rij.dienst ?? null,
                abonnement: rij.abonnement ?? null, beeindigd_op: rij.beeindigd_op ?? null, vensters,
                laatste_poging: laatste,
                ...(melding ? { melding } : {})
            };
        });
    return { nu: iso(now), accounts };
}

function pace1(v, now) {
    const leeg = reden => ({ oordeel: null, reden, tijd_over_pct: null, verschil_punten: null, verwacht_bij_reset_pct: null, op_om: null });
    const lengte = vensterLengte(v.venster);
    if (v.gebruikt_pct === null) return leeg(v.onbetrouwbaar_omdat === "niet meer gemeld" ? v.onbetrouwbaar_omdat : v.toestand);
    if (lengte === null) return leeg("vensterlengte onbekend");
    // Whole percents and the time of now, like the bars on the screen.
    const reset = ms(v.reset_op), over = klem(100 - v.gebruikt_pct), tijd = klem((reset - now) / lengte * 100);
    // The forecast is a straight line from the start of the window through the measurement.
    const begin = reset - lengte, verstreken = ms(v.gemeten_op) - begin;
    const zinvol = verstreken >= lengte * VROEG;
    const op = v.gebruikt_pct >= 100 ? ms(v.gemeten_op)
        : zinvol && v.gebruikt_pct > 0 ? begin + verstreken * 100 / v.gebruikt_pct : null;
    return {
        oordeel: paceOordeel(over, tijd), tijd_over_pct: tijd, verschil_punten: over - tijd,
        verwacht_bij_reset_pct: zinvol ? Math.round(v.gebruikt_pct * lengte / verstreken) : null,
        op_om: op !== null && op < reset ? iso(op) : null
    };
}

export function pace(stand, opties) {
    const antwoord = quota(stand, opties);
    for (const account of antwoord.accounts) account.vensters = account.vensters.map(v => ({ ...v, ...pace1(v, opties.now) }));
    return antwoord;
}

export function resets(stand, { now, maxMin = 15, account = null, binnenUren = null }) {
    const { accounts } = quota(stand, { now, maxMin, account });
    const rijen = accounts.flatMap(a => a.vensters.map(v => ({ account: a.id, naam: a.naam ?? null, ...v })));
    const komend = rijen.filter(r => r.min_tot_reset !== null)
        .filter(r => binnenUren === null || ms(r.reset_op) - now <= binnenUren * UUR)
        .sort((a, b) => ms(a.reset_op) - ms(b.reset_op));
    const tegoeden = accounts.map(a => {
        const rij = stand.tegoeden.find(t => t.account === a.id);
        const foutcode = a.laatste_poging?.foutcode ?? null;
        if (!rij) return { account: a.id, aantal: null, items: null, foutcode, melding: "geen tegoeden gemeten" };
        const gemeten = ms(rij.gemeten_op);
        let items = null;
        try { items = JSON.parse(rij.items_json); } catch { /* stays unknown */ }
        return {
            account: a.id, aantal: rij.aantal,
            items: Array.isArray(items) ? items.map(item => {
                const verloopt = verloopOk(item?.expiresAt, gemeten) ? item.expiresAt : null;
                return { titel: typeof item?.title === "string" ? item.title : null, verloopt_op: iso(verloopt), verlopen: verloopt === null ? null : verloopt <= now };
            }) : null,
            ...herkomst(rij, now), betrouwbaar: now - gemeten <= maxMin * MIN, foutcode
        };
    });
    return {
        nu: iso(now), binnen_uren: binnenUren, resets: komend,
        nog_niet_gemeten: rijen.filter(r => r.toestand === "gereset, nog niet gemeten"),
        reset_onbekend: rijen.filter(r => r.toestand === "reset onbekend"),
        tegoeden,
        zonder_cijfer: accounts.filter(a => !a.vensters.length).map(a => ({ account: a.id, melding: a.melding, laatste_poging: a.laatste_poging }))
    };
}

const STAPPEN = { uur: UUR, dag: DAG, week: 7 * DAG };
// Start of the UTC hour, UTC day or ISO week (Monday). 1970-01-05 was a Monday.
const vakStart = (tijd, per) => {
    const verschuiving = per === "week" ? 4 * DAG : 0;
    return Math.floor((tijd - verschuiving) / STAPPEN[per]) * STAPPEN[per] + verschuiving;
};
// Whole periods; van and tot are UTC days, tot inclusive.
export function trendPeriode({ van, tot, per }) {
    const begin = vakStart(Date.parse(van), per);
    const eind = vakStart(Date.parse(tot) + DAG - 1, per) + STAPPEN[per];
    return { begin, eind, vakken: (eind - begin) / STAPPEN[per] };
}

// data: { rijen: rows of the period with a run-up before begin, huidig: rows for actueel(), meterstand,
// for the 5-hour window also week: rows of the week window, bronnen: sources of this service that report a 5-hour window,
// and gebroken: as for quota, of this account }
export function trend(data, { now, maxMin = 15, account, venster, per, begin, eind }) {
    const stap = STAPPEN[per], { rijen, huidig } = data;
    const vakken = [];
    for (let start = begin; start < eind && start <= now; start += stap) {
        vakken.push({ start: iso(start), hoogste: null, laatste: null, verbruikt_punten: null, resets: 0, metingen: 0,
            ...(start + stap > now ? { loopt_nog: true } : {}) });
    }
    let vorigVak = null;
    for (const deel of deelIn(rijen)) {
        const { rij } = deel, nummer = Math.floor((deel.tijd - begin) / stap), vak = vakken[nummer];
        if (vak) vak.metingen++;
        if (vak && deel.soort === "onbekend") {
            // Not placed, but shown: for some accounts it is all there is.
            const los = vak.zonder_reset ??= { metingen: 0, hoogste: null };
            los.metingen++;
            if (!los.hoogste || rij.gebruikt_pct >= los.hoogste.pct) los.hoogste = meting(rij, now);
        }
        if (vak && deel.soort === "oud") vak.uit_ouder_venster = (vak.uit_ouder_venster ?? 0) + 1;
        if (deel.soort !== "lopend") continue;
        if (vak) {
            // Each figure keeps its own time and source.
            vak.laatste = meting(rij, now);
            if (!vak.hoogste || rij.gebruikt_pct >= vak.hoogste.pct) vak.hoogste = vak.laatste;
            if (deel.gereset) vak.resets++;
            if (deel.gedaald) vak.dalingen = (vak.dalingen ?? 0) + 1;
            if (deel.punten !== null) vak.verbruikt_punten = rond((vak.verbruikt_punten ?? 0) + deel.punten);
            // These points may have been used during the gap before this period.
            if (vorigVak !== null && nummer - vorigVak > 1) vak.na_gat = true;
        }
        vorigVak = nummer;
    }
    const gaten = [];
    vakken.forEach((vak, i) => {
        if (vak.metingen) return;
        if (i && !vakken[i - 1].metingen) { gaten.at(-1).tot = iso(ms(vak.start) + stap); gaten.at(-1).perioden++; }
        else gaten.push({ van: vak.start, tot: iso(ms(vak.start) + stap), perioden: 1 });
    });
    const laatste = poging(data.meterstand), opties = { now, maxMin, foutcode: laatste?.foutcode ?? null };
    const stand = huidig.length ? actueel(huidig, opties) : null;
    return {
        nu: iso(now), account, venster, per, van: iso(begin), tot: iso(eind),
        stand: stand && venster === "5u" ? vijfuur(stand, huidig, data.week, data.bronnen ?? [], breuken(data.gebroken, data.meterstand), opties) : stand,
        laatste_poging: laatste,
        ...(!huidig.length ? { melding: "dit account of venster is nooit gemeten" }
            : vakken.some(vak => vak.metingen) ? {} : { melding: "geen metingen in deze periode" }),
        perioden: vakken, gaten
    };
}
