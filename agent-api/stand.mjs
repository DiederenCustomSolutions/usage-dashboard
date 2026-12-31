// Answers of /v1/quota, /v1/pace, /v1/resets and /v1/trend, calculated from rows of limieten, tegoeden,
// accounts and meterstand. Pure functions: the worker reads and calls them, the caller passes the time.
// What counts as "now" is decided in one place, actueel(); all four answers use it.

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

// How far back the rows must go to tell the current state: the window itself, or a day for the lagging sessions.
export const terugkijk = venster => Math.max(vensterLengte(venster) ?? 31 * DAG, DAG);

// Expiry of a credit, in ms. The same check at intake and when reading an older row.
export const verloopOk = (tijd, gemeten) => Number.isFinite(tijd) && Math.abs(tijd - gemeten) <= 400 * DAG;

const ms = tijd => tijd == null ? null : Date.parse(tijd);
const iso = tijd => tijd == null || Number.isNaN(new Date(tijd).getTime()) ? null : new Date(tijd).toISOString();
const rond = getal => Math.round(getal * 10) / 10;
const klem = pct => Math.max(0, Math.min(100, Math.round(pct)));
const leeftijd = (gemeten, now) => Math.max(0, Math.floor((now - gemeten) / MIN));

const herkomst = (rij, now) => ({ gemeten_op: iso(ms(rij.gemeten_op)), leeftijd_min: leeftijd(ms(rij.gemeten_op), now), bron: rij.bron, pc: rij.pc });

// The same rule as paceStatusHTML in app.js; a test compares the two.
export function paceOordeel(over, tijd) {
    if (over >= tijd) return "op schema";
    return tijd - over <= 15 ? "let op" : "te snel";
}

// Walks through measurements from old to new. Per row: the points used since the previous one, whether the
// limit was reset in between and the row that names the current reset (or null). A row that lags behind
// (another session reporting an old figure) gives null.
export function doorloop(rijen) {
    let piek = null, reset = null, resetRij = null, stil = null, vorige = null;
    return rijen.map((rij, i) => {
        const nu = ms(rij.gemeten_op), pct = rij.gebruikt_pct, eigen = ms(rij.reset_op);
        const neem = (punten, gereset) => {
            piek = gereset || piek === null ? pct : Math.max(piek, pct);
            if (eigen !== null) { reset = eigen; resetRij = rij; }
            else if (gereset) reset = resetRij = null;
            vorige = nu;
            return { punten, gereset, resetRij };
        };
        if (piek === null) return neem(null, false);
        if (stil && nu <= stil.tot && pct >= stil.vanaf) return null;
        // Names a reset that has already passed: nothing about the new window.
        if (eigen !== null && eigen <= nu) return null;
        const voorbij = reset !== null && nu >= reset;
        const begin = eigen === null ? null : eigen - vensterLengte(rij.venster);
        const zeker = voorbij || (eigen !== null && piek > 0
            && ((reset !== null && eigen - reset > UUR) || (vensterLengte(rij.venster) !== null && begin - vorige > MIN)));
        const gedaald = pct < piek - RUIS;
        if (!zeker && !gedaald) return neem(Math.max(0, pct - piek), false);
        // Just after a known reset, not lower and without a reset of its own: the old figure repeated.
        if (voorbij && !gedaald && eigen === null && pct > RUIS && nu <= reset + NASLEEP) return null;
        let laatste = pct;
        for (let j = i + 1; j < rijen.length && ms(rijen[j].gemeten_op) <= nu + NASLEEP; j++) laatste = rijen[j].gebruikt_pct;
        if (gedaald ? !zeker && laatste >= piek - RUIS : eigen === null && laatste < piek - RUIS) return null;
        if (gedaald) stil = { tot: nu + NASLEEP, vanaf: piek - RUIS };
        return neem(pct, true);
    });
}

// The current state of one window: value, time, source, reliability and error code together.
// rijen: from old to new, back to terugkijk() before the newest.
export function actueel(rijen, { now, maxMin = 15, foutcode = null }) {
    const gangen = doorloop(rijen), nummer = gangen.findLastIndex(gang => gang !== null);
    const rij = rijen[nummer], { resetRij } = gangen[nummer];
    const gemeten = ms(rij.gemeten_op), lengte = vensterLengte(rij.venster), reset = ms(resetRij?.reset_op);
    // Without a known reset: a window never lasts longer than its own length.
    const voorbij = reset !== null ? reset <= now : lengte !== null && gemeten + lengte <= now;
    const pct = rij.gebruikt_pct;
    return {
        venster: rij.venster,
        toestand: voorbij ? "gereset, nog niet gemeten" : "gemeten",
        gebruikt_pct: voorbij ? null : pct,
        over_pct: voorbij ? null : rond(100 - pct),
        ...(voorbij ? { voor_reset_pct: pct } : {}),
        reset_op: iso(reset),
        min_tot_reset: reset === null || voorbij ? null : Math.ceil((reset - now) / MIN),
        ...(resetRij && resetRij !== rij ? { reset_bron: resetRij.bron, reset_gemeten_op: iso(ms(resetRij.gemeten_op)) } : {}),
        ...herkomst(rij, now),
        betrouwbaar: !voorbij && now - gemeten <= maxMin * MIN,
        foutcode
    };
}

function poging(rijen) {
    const laatste = rijen.reduce((a, b) => !a || b.laatst_geprobeerd > a.laatst_geprobeerd ? b : a, null);
    return laatste && { op: iso(ms(laatste.laatst_geprobeerd)), pc: laatste.pc,
        laatst_gelukt: iso(ms(laatste.laatst_gelukt)), foutcode: laatste.foutcode };
}

// stand.vensters: per window its rows, see actueel().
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
            const laatste = poging(stand.meterstand.filter(m => m.account === rij.id));
            const eigen = stand.vensters.filter(([v]) => v.account === rij.id);
            const vensters = eigen.filter(([v]) => venster === null || v.venster === venster)
                .map(rijen => actueel(rijen, { now, maxMin, foutcode: laatste?.foutcode ?? null }));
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

// data: { rijen: rows of the period with a run-up before begin, huidig: rows for actueel(), meterstand }
export function trend(data, { now, maxMin = 15, account, venster, per, begin, eind }) {
    const stap = STAPPEN[per], { rijen, huidig } = data;
    const vakken = [];
    for (let start = begin; start < eind && start <= now; start += stap) {
        vakken.push({ start: iso(start), hoogste: null, laatste: null, verbruikt_punten: null, resets: 0, metingen: 0,
            ...(start + stap > now ? { loopt_nog: true } : {}) });
    }
    let vorigVak = null;
    doorloop(rijen).forEach((gang, i) => {
        const rij = rijen[i], nummer = Math.floor((ms(rij.gemeten_op) - begin) / stap), vak = vakken[nummer];
        if (vak) {
            vak.metingen++;
            if (gang) {
                // Each figure keeps its own time and source.
                vak.laatste = { pct: rij.gebruikt_pct, ...herkomst(rij, now) };
                if (!vak.hoogste || rij.gebruikt_pct >= vak.hoogste.pct) vak.hoogste = vak.laatste;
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
    const laatste = poging(data.meterstand);
    return {
        nu: iso(now), account, venster, per, van: iso(begin), tot: iso(eind),
        stand: huidig.length ? actueel(huidig, { now, maxMin, foutcode: laatste?.foutcode ?? null }) : null,
        laatste_poging: laatste,
        ...(!huidig.length ? { melding: "dit account of venster is nooit gemeten" }
            : vakken.some(vak => vak.metingen) ? {} : { melding: "geen metingen in deze periode" }),
        perioden: vakken, gaten
    };
}
