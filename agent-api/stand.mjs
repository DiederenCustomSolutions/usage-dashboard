// Answers of /v1/quota, /v1/pace, /v1/resets and /v1/trend, calculated from rows of limieten, tegoeden,
// accounts and meterstand. Pure functions: the worker reads, the caller passes the time.

const MIN = 60000, UUR = 60 * MIN, DAG = 24 * UUR;
// A drop up to this many points is noise between sources and parallel sessions, not a reset.
const RUIS = 2;
// A session that was still running keeps reporting its old figure for a few minutes.
const NASLEEP = 15 * MIN;
// Before this part of the window has passed, one rounded percent decides the whole forecast.
const VROEG = 0.05;

const LENGTES = { "5u": 5 * UUR, week: 7 * DAG, maand: 31 * DAG };
// "5u", "week:fable", "gemini:week"; null for a window of unknown length.
export const vensterLengte = venster => LENGTES[venster.split(":").find(deel => Object.hasOwn(LENGTES, deel))] ?? null;

const ms = tijd => tijd == null ? null : Date.parse(tijd);
const iso = tijd => tijd == null ? null : new Date(tijd).toISOString();
const rond = getal => Math.round(getal * 10) / 10;
const klem = pct => Math.max(0, Math.min(100, Math.round(pct)));
const leeftijd = (gemeten, now) => Math.max(0, Math.floor((now - gemeten) / MIN));

// The same rule as paceStatusHTML in app.js; a test compares the two.
export function paceOordeel(over, tijd) {
    if (over >= tijd) return "op schema";
    return tijd - over <= 15 ? "let op" : "te snel";
}

// Walks through measurements from old to new. Per row: the points used since the previous one, whether the
// limit was reset in between, or null for a row that lags behind (another session reporting an old figure).
export function doorloop(rijen) {
    let piek = null, reset = null, stil = null;
    return rijen.map((rij, i) => {
        const nu = ms(rij.gemeten_op), pct = rij.gebruikt_pct, eigen = ms(rij.reset_op);
        const neem = (punten, gereset) => {
            piek = gereset || piek === null ? pct : Math.max(piek, pct);
            reset = eigen ?? (gereset ? null : reset);
            return { punten, gereset };
        };
        if (piek === null) return neem(null, false);
        if (stil && nu <= stil.tot && pct >= stil.vanaf) return null;
        const zeker = reset !== null && (nu >= reset || (eigen !== null && piek > 0 && eigen - reset > UUR));
        const gedaald = pct < piek - RUIS;
        if (!zeker && !gedaald) return neem(Math.max(0, pct - piek), false);
        let laatste = pct;
        for (let j = i + 1; j < rijen.length && ms(rijen[j].gemeten_op) <= nu + NASLEEP; j++) laatste = rijen[j].gebruikt_pct;
        if (gedaald ? !zeker && laatste >= piek - RUIS : eigen === null && laatste < piek - RUIS) return null;
        if (gedaald) stil = { tot: nu + NASLEEP, vanaf: piek - RUIS };
        return neem(pct, true);
    });
}

// One window: { nieuwste, vorige }, vorige = rows from the last known reset up to nieuwste (only if nieuwste has none).
function vensterStand({ nieuwste, vorige }, now, maxMin) {
    const gemeten = ms(nieuwste.gemeten_op), lengte = vensterLengte(nieuwste.venster);
    let reset = ms(nieuwste.reset_op), resetRij = nieuwste;
    if (reset === null && vorige?.length) {
        // Borrow the reset of another source, unless that window had ended before this measurement.
        const bron = vorige[0];
        if (ms(bron.reset_op) > gemeten && !doorloop(vorige).some(stap => stap?.gereset)) {
            reset = ms(bron.reset_op); resetRij = bron;
        }
    }
    // Without a known reset: a window never lasts longer than its own length.
    const voorbij = reset !== null ? reset <= now : lengte !== null && gemeten + lengte <= now;
    const oud = leeftijd(gemeten, now), pct = nieuwste.gebruikt_pct;
    return {
        venster: nieuwste.venster,
        toestand: voorbij ? "gereset, nog niet gemeten" : "gemeten",
        gebruikt_pct: voorbij ? null : pct,
        over_pct: voorbij ? null : rond(100 - pct),
        ...(voorbij ? { voor_reset_pct: pct } : {}),
        reset_op: iso(reset),
        min_tot_reset: reset === null || voorbij ? null : Math.ceil((reset - now) / MIN),
        ...(reset !== null && resetRij !== nieuwste ? { reset_bron: resetRij.bron, reset_gemeten_op: iso(ms(resetRij.gemeten_op)) } : {}),
        gemeten_op: iso(gemeten), leeftijd_min: oud, bron: nieuwste.bron, pc: nieuwste.pc,
        betrouwbaar: !voorbij && now - gemeten <= maxMin * MIN
    };
}

function poging(rijen) {
    const laatste = rijen.reduce((a, b) => !a || b.laatst_geprobeerd > a.laatst_geprobeerd ? b : a, null);
    return laatste && { op: iso(ms(laatste.laatst_geprobeerd)), pc: laatste.pc,
        laatst_gelukt: iso(ms(laatste.laatst_gelukt)), foutcode: laatste.foutcode };
}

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
            const eigen = stand.vensters.filter(v => v.nieuwste.account === rij.id);
            const vensters = eigen.filter(v => venster === null || v.nieuwste.venster === venster)
                .map(v => vensterStand(v, now, maxMin));
            const melding = [
                rij.beeindigd_op ? "abonnement beëindigd" : null,
                !eigen.length ? "nog nooit gemeten" : !vensters.length ? "dit venster is nooit gemeten" : null
            ].filter(Boolean).join("; ");
            return {
                id: rij.id, naam: rij.naam ?? null, eigenaar: rij.persoon ?? null, dienst: rij.dienst ?? null,
                abonnement: rij.abonnement ?? null, beeindigd_op: rij.beeindigd_op ?? null, vensters,
                laatste_poging: poging(stand.meterstand.filter(m => m.account === rij.id)),
                ...(melding ? { melding } : {})
            };
        });
    return { nu: iso(now), accounts };
}

function pace1(v, now) {
    const leeg = reden => ({ oordeel: null, reden, tijd_over_pct: null, verschil_punten: null, verwacht_bij_reset_pct: null, op_om: null });
    const lengte = vensterLengte(v.venster);
    if (v.gebruikt_pct === null) return leeg(v.toestand);
    if (v.reset_op === null) return leeg("reset onbekend");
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
        if (!rij) return { account: a.id, aantal: null, items: null, melding: "geen tegoeden gemeten" };
        const gemeten = ms(rij.gemeten_op);
        let items = null;
        try { items = JSON.parse(rij.items_json); } catch { /* stays unknown */ }
        return {
            account: a.id, aantal: rij.aantal,
            items: Array.isArray(items) ? items.map(item => {
                const verloopt = Number.isFinite(item?.expiresAt) ? item.expiresAt : null;
                return { titel: typeof item?.title === "string" ? item.title : null, verloopt_op: iso(verloopt), verlopen: verloopt === null ? null : verloopt <= now };
            }) : null,
            gemeten_op: iso(gemeten), leeftijd_min: leeftijd(gemeten, now), bron: rij.bron, pc: rij.pc,
            betrouwbaar: now - gemeten <= maxMin * MIN
        };
    });
    return {
        nu: iso(now), binnen_uren: binnenUren, resets: komend,
        nog_niet_gemeten: rijen.filter(r => r.gebruikt_pct === null),
        reset_onbekend: rijen.filter(r => r.gebruikt_pct !== null && r.reset_op === null),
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

// data: { vorige: last row before begin or undefined, rijen: rows from begin up to eind, laatste, meterstand }
export function trend(data, { now, maxMin = 15, account, venster, per, begin, eind }) {
    const stap = STAPPEN[per], alle = data.vorige ? [data.vorige, ...data.rijen] : data.rijen;
    const vakken = [];
    for (let start = begin; start < eind && start <= now; start += stap) {
        vakken.push({ start: iso(start), hoogste_pct: null, laatste_pct: null, verbruikt_punten: null, resets: 0, metingen: 0,
            laatste_meting: null, leeftijd_min: null, bronnen: [], ...(start + stap > now ? { loopt_nog: true } : {}) });
    }
    let vorigVak = null;
    doorloop(alle).forEach((gang, i) => {
        const rij = alle[i], tijd = ms(rij.gemeten_op), nummer = Math.floor((tijd - begin) / stap), vak = vakken[nummer];
        if (vak) {
            vak.metingen++;
            if (!vak.bronnen.includes(rij.bron)) vak.bronnen.push(rij.bron);
            if (gang) {
                vak.hoogste_pct = Math.max(vak.hoogste_pct ?? 0, rij.gebruikt_pct);
                vak.laatste_pct = rij.gebruikt_pct;
                vak.laatste_meting = iso(tijd); vak.leeftijd_min = leeftijd(tijd, now);
                if (gang.gereset) vak.resets++;
                if (gang.punten !== null) vak.verbruikt_punten = rond((vak.verbruikt_punten ?? 0) + gang.punten);
                // These points may have been used during the gap before this period.
                if (vorigVak !== null && nummer - vorigVak > 1) vak.na_gat = true;
            }
        }
        if (gang) vorigVak = nummer;
    });
    const gaten = [];
    vakken.forEach((vak, i) => {
        if (vak.metingen) return;
        if (i && !vakken[i - 1].metingen) { gaten.at(-1).tot = iso(ms(vak.start) + stap); gaten.at(-1).perioden++; }
        else gaten.push({ van: vak.start, tot: iso(ms(vak.start) + stap), perioden: 1 });
    });
    const { laatste } = data, laatsteTijd = ms(laatste?.gemeten_op);
    return {
        nu: iso(now), account, venster, per, van: iso(begin), tot: iso(eind),
        laatste_meting: laatste ? { gebruikt_pct: laatste.gebruikt_pct, gemeten_op: iso(laatsteTijd), leeftijd_min: leeftijd(laatsteTijd, now),
            bron: laatste.bron, pc: laatste.pc, betrouwbaar: now - laatsteTijd <= maxMin * MIN } : null,
        laatste_poging: poging(data.meterstand),
        ...(laatste ? data.rijen.length ? {} : { melding: "geen metingen in deze periode" } : { melding: "dit account of venster is nooit gemeten" }),
        perioden: vakken, gaten
    };
}
