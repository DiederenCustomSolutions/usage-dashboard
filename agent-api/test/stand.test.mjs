// node --test agent-api/test/stand.test.mjs
// Proves: the figures behind /v1/quota, /v1/pace, /v1/resets and /v1/trend, without a server or database.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { deelIn, pace, paceOordeel, quota, resets, trend, trendPeriode, vensterLengte } from "../stand.mjs";

const NOW = Date.parse("2026-12-31T12:00:00Z"), MIN = 60000, UUR = 60 * MIN, DAG = 24 * UUR;
const op = ms => new Date(NOW + ms).toISOString().replace("Z", "000Z");
const rij = (gebruikt_pct, gemeten, reset = null, extra = {}) => ({ account: "a", venster: "week", gebruikt_pct,
    gemeten_op: op(gemeten), reset_op: reset === null ? null : op(reset), pc: "pc1", bron: reset === null ? "codex" : "api", ...extra });
// rijen: one row, or the rows of one window from old to new.
const stand = (rijen, extra = {}) => ({ accounts: [{ id: "a", dienst: "chatgpt", naam: "A" }],
    vensters: rijen ? [[rijen].flat()] : [], tegoeden: [], meterstand: [], ...extra });
const venster = (functie, ...args) => functie(stand(...args), { now: NOW }).accounts[0].vensters[0];
const login = [{ pc: "pc1", account: "a", laatst_geprobeerd: op(-MIN), laatst_gelukt: null, foutcode: "login" }];

test("pace: the same verdict as the screen for every whole percent", () => {
    const app = fs.readFileSync(new URL("../../app.js", import.meta.url), "utf8");
    const bron = /function paceStatusHTML\([\s\S]*?\r?\n}/.exec(app)[0];
    const scherm = new Function(`${bron}; return paceStatusHTML;`)();
    const klasse = { "op schema": "safe", "let op": "warning", "te snel": "danger" };
    for (let over = 0; over <= 100; over++) for (let tijd = 0; tijd <= 100; tijd++) {
        assert.ok(scherm(over, tijd).includes(`parallel-status ${klasse[paceOordeel(over, tijd)]} `), `${over}/${tijd}`);
    }
});

test("window length: plain, per model and per pool; unknown stays unknown", () => {
    assert.deepEqual(["5u", "week", "week:fable", "gemini:5u", "3p:week", "maand", "jaar", "toString"].map(vensterLengte),
        [5 * UUR, 7 * DAG, 7 * DAG, 5 * UUR, 7 * DAG, 31 * DAG, null, null]);
});

test("quota: age, source and reliability; a passed reset gives no figure", () => {
    const vers = venster(quota, rij(40, -15 * MIN, DAG));
    assert.deepEqual(vers, { venster: "week", toestand: "gemeten", gebruikt_pct: 40, over_pct: 60, reset_op: "2027-01-01T12:00:00.000Z",
        min_tot_reset: 1440, gemeten_op: "2026-12-31T11:45:00.000Z", leeftijd_min: 15, bron: "api", pc: "pc1", betrouwbaar: true, onbetrouwbaar_omdat: null,
        nieuwer_zonder_reset: null, foutcode: null });
    assert.equal(venster(quota, rij(40, -15 * MIN - 1, DAG)).betrouwbaar, false);
    const voorbij = venster(quota, rij(40, -5 * MIN, 0));
    assert.deepEqual([voorbij.toestand, voorbij.gebruikt_pct, voorbij.over_pct, voorbij.voor_reset_pct, voorbij.min_tot_reset, voorbij.betrouwbaar],
        ["gereset, nog niet gemeten", null, null, 40, null, false]);
    assert.equal(voorbij.onbetrouwbaar_omdat, "reset voorbij");
});

test("a measurement without a usable reset time never becomes the figure, but is shown and takes the certainty away", () => {
    const api = rij(40, -10 * MIN, DAG);
    for (const los of [rij(60, -MIN), rij(3, -MIN), rij(60, -MIN, 9 * DAG)]) {
        const v = venster(quota, [api, los]);
        assert.deepEqual([v.gebruikt_pct, v.leeftijd_min, v.betrouwbaar, v.onbetrouwbaar_omdat], [40, 10, false, "nieuwere meting zonder bruikbare resettijd"]);
        assert.deepEqual(v.nieuwer_zonder_reset, { pct: los.gebruikt_pct, gemeten_op: "2026-12-31T11:59:00.000Z", leeftijd_min: 1, bron: los.bron, pc: "pc1" });
    }
    const ouder = venster(quota, [rij(60, -11 * MIN), api]);
    assert.deepEqual([ouder.gebruikt_pct, ouder.betrouwbaar, ouder.nieuwer_zonder_reset], [40, true, null]);
    const alleen = venster(quota, rij(40, -MIN));
    assert.deepEqual([alleen.toestand, alleen.gebruikt_pct, alleen.gemeten_op, alleen.betrouwbaar, alleen.nieuwer_zonder_reset.pct], ["reset onbekend", null, null, false, 40]);
});

test("quota: missing accounts and figures are named, with the latest error code", () => {
    const poging = (pc, tijd, foutcode, gelukt = null) => ({ pc, account: "b", laatst_geprobeerd: op(tijd), laatst_gelukt: gelukt, foutcode });
    const leeg = stand(rij(1, 0, DAG), { meterstand: [poging("p1", -UUR, "timeout"), poging("p2", -MIN, "login")] });
    const [a, b] = quota(leeg, { now: NOW }).accounts;
    assert.equal(a.laatste_poging, null);
    assert.ok(!("melding" in a));
    assert.deepEqual([b.id, b.melding, b.laatste_poging], ["b", "nog nooit gemeten",
        { op: "2026-12-31T11:59:00.000Z", pc: "p2", laatst_gelukt: null, foutcode: "login" }]);
    assert.equal(quota(leeg, { now: NOW, account: "x" }).accounts[0].melding, "account onbekend");
    assert.equal(quota(leeg, { now: NOW, account: "a", venster: "5u" }).accounts[0].melding, "dit venster is nooit gemeten");
    assert.deepEqual(resets(leeg, { now: NOW }).zonder_cijfer.map(z => [z.account, z.laatste_poging.foutcode]), [["b", "login"]]);
    leeg.accounts[0].beeindigd_op = op(-DAG);
    assert.equal(quota(leeg, { now: NOW, account: "a" }).accounts[0].melding, "abonnement beëindigd");
});

test("pace: forecast through the measurement, and no verdict without a reset", () => {
    // Half of the week has passed.
    const helft = venster(pace, rij(75, 0, 3.5 * DAG));
    assert.deepEqual([helft.oordeel, helft.tijd_over_pct, helft.verschil_punten, helft.verwacht_bij_reset_pct], ["te snel", 50, -25, 150]);
    assert.equal(helft.op_om, new Date(NOW - 3.5 * DAG + 3.5 * DAG / 0.75).toISOString());
    const rustig = venster(pace, rij(25, 0, 3.5 * DAG));
    assert.deepEqual([rustig.oordeel, rustig.verwacht_bij_reset_pct, rustig.op_om], ["op schema", 50, null]);
    const begin = venster(pace, rij(1, 0, 7 * DAG - UUR));
    assert.deepEqual([begin.oordeel, begin.verwacht_bij_reset_pct, begin.op_om], ["op schema", null, null], "too early for a forecast");
    assert.equal(venster(pace, rij(100, -MIN, DAG)).op_om, "2026-12-31T11:59:00.000Z");
    for (const [regel, reden] of [[rij(40, -MIN), "reset onbekend"], [rij(40, -MIN, 0), "gereset, nog niet gemeten"],
        [rij(40, -MIN, DAG, { venster: "jaar" }), "vensterlengte onbekend"]]) {
        const v = venster(pace, regel);
        assert.deepEqual([v.oordeel, v.reden, v.verwacht_bij_reset_pct], [null, reden, null]);
    }
});

test("resets: upcoming in order, others apart, credits with expiry", () => {
    const vensters = [rij(1, 0, 2 * DAG), rij(2, 0, UUR, { venster: "5u" }), rij(3, 0, null, { venster: "week:x" }), rij(4, -5 * UUR, -UUR, { venster: "3p:5u" })]
        .map(regel => [regel]);
    const tegoeden = [{ account: "a", aantal: 2, gemeten_op: op(-MIN), bron: "api", pc: null,
        items_json: JSON.stringify([{ title: "Full reset", expiresAt: NOW + DAG }, { title: "Full reset", expiresAt: NOW - DAG }]) }];
    const alles = { ...stand(), vensters, tegoeden };
    const r = resets(alles, { now: NOW });
    assert.deepEqual(r.resets.map(x => x.venster), ["5u", "week"]);
    assert.deepEqual(r.nog_niet_gemeten.map(x => x.venster), ["3p:5u"]);
    assert.deepEqual(r.reset_onbekend.map(x => x.venster), ["week:x"]);
    assert.deepEqual(r.tegoeden[0].items.map(i => i.verlopen), [false, true]);
    assert.equal(r.tegoeden[0].items[0].verloopt_op, "2027-01-01T12:00:00.000Z");
    assert.deepEqual(resets(alles, { now: NOW, binnenUren: 1 }).resets.map(x => x.venster), ["5u"]);
    assert.equal(resets(stand(), { now: NOW }).tegoeden[0].melding, "geen tegoeden gemeten");
});

// Every answer about "now" has to come from the same place.
// The order of the rows and the names of the sources may never matter: every case is also asked backwards and with other names.
const alle = (rijen, extra) => {
    const uit = alleEen(rijen, extra), zonderNaam = v => JSON.parse(JSON.stringify(v, (k, w) => k === "bron" || k === "pc" ? undefined : w));
    const namen = { api: "codex-cli", "codex-cli": "api", codex: "zz" }, anders = rijen.map(r => ({ ...r, bron: namen[r.bron] }));
    for (const variant of [rijen.toReversed(), anders, anders.toReversed()]) assert.deepEqual(zonderNaam(alleEen(variant, extra)), zonderNaam(uit));
    return uit.slice(0, 4);
};
const alleEen = (rijen, extra) => {
    const data = stand(rijen, extra), opties = { now: NOW };
    const r = resets(data, opties);
    const verloop = trend({ rijen, huidig: rijen, meterstand: data.meterstand }, vraag("2026-12-31", "2026-12-31", "dag"));
    return [quota(data, opties).accounts[0].vensters[0], pace(data, opties).accounts[0].vensters[0],
        [...r.resets, ...r.nog_niet_gemeten, ...r.reset_onbekend][0], verloop.stand, verloop.perioden];
};
const kern = v => [v.gebruikt_pct, v.voor_reset_pct, v.gemeten_op.slice(11, 16), v.bron, v.betrouwbaar, v.foutcode];

test("one current state: a passed reset gives no figure and keeps the error code, in all four answers", () => {
    for (const v of alle([rij(91, -5 * MIN, -2 * MIN)], { meterstand: login })) assert.deepEqual(kern(v), [null, 91, "11:55", "api", false, "login"]);
    // Repeated after the reset, without a reset time, with the old one, or lower without one: still no figure.
    for (const v of alle([rij(91, -5 * MIN, -2 * MIN), rij(91, -MIN)])) assert.deepEqual([...kern(v), v.nieuwer_zonder_reset.pct], [null, 91, "11:55", "api", false, null, 91]);
    for (const v of alle([rij(91, -5 * MIN, -2 * MIN), rij(91, -MIN, -2 * MIN)])) assert.deepEqual(kern(v), [null, 91, "11:59", "api", false, null]);
    for (const v of alle([rij(91, -5 * MIN, -2 * MIN), rij(0, -MIN)])) assert.deepEqual([...kern(v), v.nieuwer_zonder_reset.pct], [null, 91, "11:55", "api", false, null, 0]);
});

test("one current state: use just after a reset counts", () => {
    const uur5 = (...args) => rij(...args, { venster: "5u" });
    for (const v of alle([uur5(3, -10 * MIN, -8 * MIN), uur5(0, -7 * MIN, 292 * MIN), uur5(2, -MIN, 292 * MIN)])) assert.deepEqual(kern(v), [2, undefined, "11:59", "api", true, null]);
});

test("one current state: 80, 1, 80 stays 1 when the 1 names the new reset", () => {
    const nieuw = rij(1, -6 * MIN, 7 * DAG - 6 * MIN);
    for (const oud of [-8 * MIN, DAG]) {
        // The late 80 names the old reset: not this window. Is that reset still to come, then the sources disagree.
        for (const v of alle([rij(80, -10 * MIN, oud), nieuw, rij(80, -2 * MIN, oud)])) assert.deepEqual(kern(v), [1, undefined, "11:54", "api", oud < 0, null]);
        // The late 80 names no reset: still 1, no longer certain.
        for (const v of alle([rij(80, -10 * MIN, oud), nieuw, rij(80, -2 * MIN)])) assert.deepEqual(kern(v), [1, undefined, "11:54", "api", false, null]);
    }
    // Without any new reset time nothing tells which one is true.
    for (const v of alle([rij(80, -10 * MIN, -8 * MIN), rij(1, -6 * MIN), rij(80, -2 * MIN)])) assert.deepEqual(kern(v), [null, 80, "11:50", "api", false, null]);
});

test("one current state: an early reset, mixed sources and seconds of difference in the reset time", () => {
    for (const v of alle([rij(48, -20 * MIN, 2 * DAG), rij(0, -5 * MIN, 7 * DAG - 5 * MIN), rij(3, -MIN, 7 * DAG - 5 * MIN)])) assert.deepEqual(kern(v), [3, undefined, "11:59", "api", true, null]);
    const cli = (pct, gemeten, reset) => rij(pct, gemeten, reset, { bron: "codex-cli" });
    for (const v of alle([rij(40, -9 * MIN, DAG), cli(41, -8 * MIN, DAG + 1000), rij(41, -7 * MIN, DAG - 5000), cli(42, -MIN, DAG)])) assert.deepEqual(kern(v), [42, undefined, "11:59", "codex-cli", true, null]);
    // One source already knows the new window, the other still reports the old one.
    for (const v of alle([rij(90, -9 * MIN, DAG), cli(0, -8 * MIN, 7 * DAG - 8 * MIN), rij(90, -7 * MIN, DAG), cli(1, -6 * MIN, 7 * DAG - 8 * MIN), rij(90, -MIN, DAG)])) assert.deepEqual([...kern(v), v.onbetrouwbaar_omdat], [1, undefined, "11:54", "codex-cli", false, null, "bronnen oneens over de reset"]);
    // A source that still sees an unused window must not make a too low figure certain.
    const uur5 = (...args) => rij(...args, { venster: "5u" });
    for (const v of alle([uur5(2, -10 * MIN, 290 * MIN), uur5(0, -5 * MIN, 295 * MIN), uur5(10, -MIN, 290 * MIN)])) assert.equal(v.betrouwbaar, false);
    // Also when that source reports last, or at the same moment.
    for (const v of alle([uur5(2, -10 * MIN, 290 * MIN), uur5(0, -5 * MIN, 295 * MIN), uur5(10, -3 * MIN, 290 * MIN), uur5(0, -MIN, 299 * MIN)])) assert.equal(v.onbetrouwbaar_omdat, "bronnen oneens over de reset");
    for (const v of alle([uur5(2, -10 * MIN, 290 * MIN), uur5(0, -MIN, 299 * MIN), uur5(10, -MIN, 290 * MIN)])) assert.equal(v.betrouwbaar, false);
    // A clock that runs a few minutes ahead, just before the reset.
    for (const v of alle([uur5(40, -10 * MIN, 2 * MIN), uur5(95, 3 * MIN, 2 * MIN)])) assert.equal(v.gebruikt_pct, 95);
});

test("one current state: sources that contradict each other at the same moment", () => {
    const uur5 = (...args) => rij(...args, { venster: "5u" }), punten = rijen => alleEen(rijen)[4][0].verbruikt_punten;
    const geval = (rijen, pct, reden) => { for (const v of alle(rijen)) assert.deepEqual([v.gebruikt_pct, v.betrouwbaar, v.onbetrouwbaar_omdat], [pct, reden === null, reden]); };
    const RESET = "bronnen oneens over de reset", PCT = "bronnen oneens over het percentage";
    const begin = uur5(2, -10 * MIN, 290 * MIN), vol = uur5(10, -MIN, 290 * MIN), leeg = uur5(0, -MIN, 299 * MIN);
    geval([begin, vol, leeg], 10, RESET);
    assert.equal(punten([begin, vol, leeg]), 8);
    // Also when an earlier measurement already named the later reset; the points of 2 to 10 count once, the window is not left twice.
    const heen = [begin, uur5(0, -5 * MIN, 295 * MIN), vol, leeg];
    geval(heen, 10, RESET);
    const [dag] = alleEen(heen)[4];
    assert.deepEqual([dag.verbruikt_punten, dag.resets, dag.dalingen, dag.uit_ouder_venster], [8, 1, undefined, undefined]);
    // Same window, other percentage; seconds of drift are no contradiction.
    geval([begin, uur5(3, -MIN, 290 * MIN), vol], 10, PCT);
    geval([begin, uur5(10, -MIN, 290 * MIN + 3000), vol], 10, null);
    // Without a reset time it never becomes the figure, but it is shown.
    geval([vol, uur5(40, -MIN, null)], 10, PCT);
    for (const v of alle([vol, uur5(40, -MIN, null), uur5(4, -MIN, null)])) assert.equal(v.nieuwer_zonder_reset.pct, 40);
    for (const v of alle([vol, uur5(10, -MIN, null), uur5(4, -MIN, null)])) assert.equal(v.nieuwer_zonder_reset.pct, 4);
    geval([vol, uur5(10, -MIN, null)], 10, null);
    // A reset that has passed cannot be the current window, but the contradiction stays visible.
    geval([uur5(80, -9 * MIN, -2 * MIN), uur5(80, -MIN, -2 * MIN), uur5(1, -MIN, 298 * MIN)], 1, RESET);
    // The contradiction stays for a quarter of an hour.
    geval([begin, uur5(10, -5 * MIN, 290 * MIN), uur5(3, -5 * MIN, 290 * MIN), uur5(11, -MIN, 290 * MIN)], 11, PCT);
    geval([uur5(10, -20 * MIN, 280 * MIN), uur5(3, -20 * MIN, 280 * MIN), uur5(11, -MIN, 280 * MIN)], 11, null);
    geval([begin, uur5(10, -5 * MIN, 290 * MIN), uur5(0, -5 * MIN, 295 * MIN), uur5(1, -MIN, 295 * MIN)], 1, RESET);
    // Choosing the older window does not make it the running one: its later rows stay late, and a reset that is still to come keeps the doubt.
    const na = [uur5(80, -31 * MIN, 179 * MIN), uur5(1, -26 * MIN, 274 * MIN), uur5(2, -23 * MIN, 274 * MIN), uur5(80, -23 * MIN, 179 * MIN), uur5(81, -MIN, 179 * MIN)];
    geval(na, 80, RESET);
    geval([...na, uur5(3, 0, 274 * MIN)], 3, RESET);
    assert.equal(punten([...na, uur5(3, 0, 274 * MIN)]), 3);
    // Three sources, and a very first moment.
    geval([vol, leeg, uur5(5, -MIN, 295 * MIN)], 10, RESET);
    geval([leeg, uur5(0, -MIN, 290 * MIN)], 0, RESET);
});

test("one current state: a drop with the same reset time is shown, but not as certain", () => {
    // Taken from 04-12 and 25-12: Claude gave the week back and kept the reset time.
    const rijen = [rij(88, -40 * MIN, DAG), rij(0, -20 * MIN, DAG), rij(0, -10 * MIN, DAG)];
    for (const v of alle(rijen)) assert.deepEqual([...kern(v), v.onbetrouwbaar_omdat], [0, undefined, "11:50", "api", false, null, "gedaald binnen het venster"]);
    for (const v of alle([...rijen, rij(2, -MIN, DAG)])) assert.deepEqual(kern(v), [2, undefined, "11:59", "api", true, null]);
});

test("a 5-hour window that is no longer reported: only on proof from a source that would report it", () => {
    const week = (gemeten, extra) => rij(20, gemeten, DAG, extra), uur5 = (...args) => rij(...args, { venster: "5u" });
    const reden = (vijf, weken, { bronnen = [{ dienst: "chatgpt", bron: "api" }], meterstand = [] } = {}) => {
        const data = { ...stand(null, { meterstand }), bronnen, vensters: [vijf, weken] }, opties = { now: NOW };
        const v = quota(data, opties).accounts[0].vensters[0], r = resets(data, opties);
        const verloop = trend({ rijen: vijf, huidig: vijf, week: weken, bronnen: bronnen.map(b => b.bron), meterstand }, { ...vraag("2026-12-31", "2026-12-31", "dag"), venster: "5u" }).stand;
        for (const ander of [pace(data, opties).accounts[0].vensters[0], [...r.resets, ...r.nog_niet_gemeten, ...r.reset_onbekend].find(x => x.venster === "5u"), verloop])
            assert.deepEqual([ander.onbetrouwbaar_omdat, ander.gemeten_op, ander.betrouwbaar], [v.onbetrouwbaar_omdat, v.gemeten_op, v.betrouwbaar]);
        return v.onbetrouwbaar_omdat;
    };
    const oud = [uur5(0, -20 * DAG, null)], twee = [week(-9 * MIN), week(-MIN)], WEG = "niet meer gemeld";
    assert.equal(reden(oud, twee), WEG);
    assert.equal(reden([uur5(30, -20 * UUR, -16 * UUR)], twee), WEG);
    // It stays visible, with the last time it was reported and without a figure.
    const v = quota({ ...stand(), bronnen: [{ dienst: "chatgpt", bron: "api" }], vensters: [oud, twee] }, { now: NOW }).accounts[0].vensters[0];
    assert.deepEqual([v.venster, v.gebruikt_pct, v.betrouwbaar, v.gemeten_op, v.bron], ["5u", null, false, "2026-12-11T12:00:00.000Z", "codex"]);
    // Half a measurement: once without the window is no proof, nor when the one before it lacks a reset time.
    assert.equal(reden(oud, [week(-MIN)]), "reset onbekend");
    assert.equal(reden([uur5(30, -9 * MIN, UUR)], twee), null);
    assert.equal(reden(oud, [week(-20 * MIN), rij(20, -9 * MIN, null, { bron: "api" }), week(-MIN)]), "reset onbekend");
    // Two sources that each left it out once.
    assert.equal(reden(oud, [week(-9 * MIN, { bron: "codex-cli" }), week(-MIN)]), "reset onbekend");
    // The first of the two must come more than five hours after the last time the window was seen.
    assert.equal(reden([uur5(30, -6 * UUR, -UUR)], [week(-5 * UUR), week(-MIN)]), "reset voorbij");
    // A source that never reports the window proves nothing, nor does one that only does so for another service.
    for (const bronnen of [[], [{ dienst: "chatgpt", bron: "codex-cli" }]]) assert.equal(reden(oud, twee, { bronnen }), "reset onbekend");
    assert.equal(quota({ ...stand(), bronnen: [{ dienst: "claude", bron: "api" }], vensters: [oud, twee] }, { now: NOW }).accounts[0].vensters[0].onbetrouwbaar_omdat, "reset onbekend");
    // Reading the screen can miss the card, so it is never proof; neither are two readings within a minute.
    const scherm = { bron: "scraped" };
    assert.equal(reden(oud, [week(-9 * MIN, scherm), week(-MIN, scherm)], { bronnen: [{ dienst: "chatgpt", bron: "scraped" }] }), "reset onbekend");
    assert.equal(reden(oud, [week(-MIN - 1000), week(-MIN)]), "reset onbekend");
    // With readings every half minute the one before that counts.
    assert.equal(reden(oud, [week(-2 * MIN), week(-1.5 * MIN), week(-MIN)]), WEG);
    // Two sources at the same moment: whichever proves it, whatever its name.
    for (const bron of ["api", "codex-cli"]) assert.equal(reden(oud, ["api", "codex-cli"].flatMap(b => [week(-9 * MIN, { bron: b }), week(-MIN, { bron: b })]), { bronnen: [{ dienst: "chatgpt", bron }] }), WEG);
    // The figure before the reset belongs to another row than the last time it was seen: left out.
    const later = quota({ ...stand(), bronnen: [{ dienst: "chatgpt", bron: "api" }], vensters: [[uur5(80, -20 * UUR, -16 * UUR), uur5(0, -15 * UUR, null)], twee] }, { now: NOW }).accounts[0].vensters[0];
    assert.deepEqual([later.onbetrouwbaar_omdat, later.gemeten_op, later.bron, "voor_reset_pct" in later], [WEG, "2026-12-30T21:00:00.000Z", "codex", false]);
    // An uncertain week or a failed last attempt proves nothing.
    assert.equal(reden(oud, [week(-40 * MIN), week(-20 * MIN)]), "reset onbekend");
    assert.equal(reden(oud, twee, { meterstand: login }), "reset onbekend");
    // Reported again: it counts at once, with or without a reset time.
    assert.equal(reden([...oud, uur5(5, -MIN, 4 * UUR)], twee), null);
    assert.equal(reden([...oud, uur5(5, -MIN, null)], twee), "reset onbekend");
});

test("a 5-hour window that is no longer reported: anything unusable from that source starts the count again", () => {
    const week = (gemeten, reset = 5 * DAG, extra = {}) => rij(20, gemeten, reset, { bron: "api", ...extra });
    const oud = [rij(5, -400 * MIN, -100 * MIN, { venster: "5u" })], bronnen = [{ dienst: "chatgpt", bron: "api" }];
    const vier = (weken, { gebroken = [], meterstand = [] } = {}) => {
        const data = { ...stand(null, { meterstand }), bronnen, gebroken, vensters: [oud, weken] }, opties = { now: NOW }, r = resets(data, opties);
        const t = trend({ rijen: oud, huidig: oud, week: weken, bronnen: ["api"], gebroken, meterstand }, { ...vraag("2026-12-31", "2026-12-31", "dag"), venster: "5u" });
        return [quota(data, opties).accounts[0].vensters[0], pace(data, opties).accounts[0].vensters[0],
            [...r.resets, ...r.nog_niet_gemeten, ...r.reset_onbekend].find(v => v.venster === "5u"), t.stand].map(v => v.onbetrouwbaar_omdat);
    };
    const WEG = Array(4).fill("niet meer gemeld"), TELT = Array(4).fill("reset voorbij"), goed = [week(-9 * MIN), week(-MIN)];
    assert.deepEqual(vier(goed), WEG);
    // The two reported cases.
    assert.deepEqual(vier([goed[0], week(-1.5 * MIN, null), goed[1]]), TELT, "without a reset in between");
    assert.deepEqual(vier([week(-9 * MIN, 8 * DAG), goed[1]]), TELT, "a reset further away than the window is long");
    // Every kind of unusable measurement: before the two it changes nothing, between or after them it does.
    const rijen = { "no reset": m => week(m, null), "reset too far": m => week(m, 8 * DAG), "reset already passed": m => week(m, m - MIN),
        "reset of an earlier window": m => week(m, 3 * DAG), "another percentage at the same moment": m => [week(m), rij(10, m, 5 * DAG, { bron: "scraped" })],
        "another reset at the same moment": m => [week(m), week(m, 4 * DAG, { bron: "scraped" })] };
    for (const [naam, maak] of Object.entries(rijen)) for (const [plek, min, uit] of [["before", -40, WEG], ["between", -5, TELT], ["after", -0.5, TELT]])
        assert.deepEqual(vier([...goed, maak(min * MIN)].flat().sort((a, b) => a.gemeten_op < b.gemeten_op ? -1 : 1)), uit, `${naam} ${plek}`);
    const los = { "empty field": m => ({ gebroken: [{ account: "a", bron: "api", op: op(m) }] }),
        "error code": m => ({ meterstand: [{ pc: "pc1", account: "a", laatst_geprobeerd: op(0), laatst_gelukt: op(0), foutcode: null, laatst_mislukt: op(m) }] }) };
    for (const [naam, maak] of Object.entries(los)) for (const [plek, min, uit] of [["before", -40, WEG], ["between", -5, TELT], ["after", -0.5, TELT]])
        assert.deepEqual(vier(goed, maak(min * MIN)), uit, `${naam} ${plek}`);
    // Of another source, or a codex log in between: says nothing about this source.
    assert.deepEqual(vier(goed, { gebroken: [{ account: "a", bron: "scraped", op: op(-5 * MIN) }] }), WEG);
    assert.deepEqual(vier([goed[0], week(-5 * MIN, null, { bron: "codex" }), goed[1]]), WEG);
    // Two good ones after it: proof again.
    assert.deepEqual(vier([week(-9 * MIN), week(-7 * MIN, null), week(-5 * MIN), week(-MIN)]), WEG);
});

test("trend: the peak carries its own time and source", () => {
    const rijen = [rij(98, -3 * UUR, -UUR, { pc: "pc9" }), rij(91, -MIN, 6 * DAG, { bron: "codex-cli" })];
    const [dag] = trend({ rijen, huidig: rijen, meterstand: [] }, vraag("2026-12-31", "2026-12-31", "dag")).perioden;
    assert.deepEqual(dag.hoogste, { pct: 98, gemeten_op: "2026-12-31T09:00:00.000Z", leeftijd_min: 180, bron: "api", pc: "pc9" });
    assert.deepEqual(dag.laatste, { pct: 91, gemeten_op: "2026-12-31T11:59:00.000Z", leeftijd_min: 1, bron: "codex-cli", pc: "pc1" });
    assert.ok(!("bronnen" in dag) && !("leeftijd_min" in dag));
});

test("resets: an unreadable expiry in the database does not break the answer", () => {
    const items = [1e20, -1e20, 1, "morgen", null, NOW + DAG].map(expiresAt => ({ title: "x", expiresAt }));
    const tegoed = items_json => resets(stand(null, { tegoeden: [{ account: "a", aantal: 6, gemeten_op: op(0), bron: "api", pc: null, items_json }], meterstand: login }), { now: NOW }).tegoeden[0];
    assert.deepEqual(tegoed(JSON.stringify([...items, null])).items.map(i => [i.verloopt_op, i.verlopen]),
        [...Array(5).fill([null, null]), ["2027-01-01T12:00:00.000Z", false], [null, null]]);
    assert.equal(tegoed("{kapot").items, null);
    assert.equal(tegoed("[]").foutcode, "login");
});

test("the reset time decides the window: used points, resets, late and unplaced rows", () => {
    const delen = rijen => deelIn(rijen).map(d => d.soort === "lopend" ? `${d.gereset ? "R" : ""}${d.gedaald ? "-" : ""}${d.punten}` : d.soort);
    assert.deepEqual(delen([rij(10, 0, DAG), rij(12, MIN, DAG + 5000), rij(13, 2 * MIN, DAG - 5000)]), ["null", "2", "1"], "seconds of drift");
    assert.deepEqual(delen([rij(56, 0, DAG), rij(4, MIN, 7 * DAG), rij(57, 2 * MIN, DAG), rij(6, 3 * MIN, 7 * DAG)]), ["null", "R4", "oud", "2"]);
    assert.deepEqual(delen([rij(5, 0, UUR), rij(30, 2 * UUR, 7 * DAG)]), ["null", "R30"], "higher after the reset");
    // An unused window moves along with the clock: no resets.
    assert.deepEqual(delen([rij(0, 0, 7 * DAG), rij(0, UUR, 7 * DAG + UUR), rij(1, 2 * UUR, 7 * DAG + 2 * UUR)]), ["null", "0", "1"]);
    assert.deepEqual(delen([rij(88, 0, DAG), rij(0, MIN, DAG), rij(3, UUR, DAG)]), ["null", "-0", "3"], "given back with the same reset time");
    assert.deepEqual(delen([rij(0, 0, DAG), rij(10, MIN, DAG + 57000), rij(11, 2 * MIN, DAG + 62000)]), ["null", "10", "1"], "the margin counts from the first use");
    assert.deepEqual(delen([rij(91, 0, MIN), rij(95, UUR, MIN)]), ["null", "oud"], "that window had already ended");
    assert.deepEqual(delen([rij(5, 0), rij(5, 0, 7 * DAG + 61000), rij(5, 0, 7 * DAG + 60000)]), ["onbekend", "null", "onbekend"], "no window is that long");
});

const vraag = (van, tot, per) => ({ now: NOW, account: "a", venster: "week", per, ...trendPeriode({ van, tot, per }) });

test("trend: gaps stay visible and never become zero; the running period is marked", () => {
    const rijen = [rij(20, -4 * DAG, DAG), rij(25, -4 * DAG + UUR, DAG), rij(40, -DAG, DAG), rij(41, 0, DAG)];
    const t = trend({ rijen: [rij(18, -5 * DAG, DAG), ...rijen], huidig: rijen, meterstand: [] }, vraag("2026-12-27", "2027-01-02", "dag"));
    assert.deepEqual(t.perioden.map(p => [p.start.slice(5, 10), p.hoogste?.pct ?? null, p.verbruikt_punten, p.metingen, !!p.na_gat, !!p.loopt_nog]), [
        ["12-27", 25, 7, 2, false, false], ["12-28", null, null, 0, false, false], ["12-29", null, null, 0, false, false],
        ["12-30", 40, 15, 1, true, false], ["12-31", 41, 1, 1, false, true]]);
    assert.deepEqual(t.gaten, [{ van: "2026-12-28T00:00:00.000Z", tot: "2026-12-30T00:00:00.000Z", perioden: 2 }]);
    assert.deepEqual([t.perioden[0].hoogste.bron, t.stand.leeftijd_min], ["api", 0]);
    // Without an earlier measurement the first figure is a level, not consumption.
    assert.equal(trend({ rijen: [rij(20, 0, DAG)], huidig: rijen, meterstand: [] }, vraag("2026-12-31", "2026-12-31", "dag")).perioden[0].verbruikt_punten, null);
    // Rows that cannot be placed are a measurement, not a gap, and stay apart.
    const los = trend({ rijen: [rij(20, -UUR), rij(9, 0)], huidig: [rij(9, 0)], meterstand: [] }, vraag("2026-12-31", "2026-12-31", "dag"));
    assert.deepEqual([los.perioden[0].hoogste, los.perioden[0].zonder_reset.metingen, los.perioden[0].zonder_reset.hoogste.pct, los.gaten], [null, 2, 20, []]);
    const oud = [rij(80, -UUR, DAG), rij(1, -50 * MIN, 6 * DAG), rij(80, 0, DAG)];
    const uren = trend({ rijen: oud, huidig: oud, meterstand: [] }, vraag("2026-12-31", "2026-12-31", "uur")).perioden;
    assert.deepEqual([uren[12].metingen, uren[12].hoogste, uren[12].uit_ouder_venster, uren[11].uit_ouder_venster], [1, null, 1, undefined]);
});

test("trend: no measurements at all is said out loud", () => {
    assert.match(trend({ rijen: [], huidig: [], meterstand: [] }, vraag("2026-12-30", "2026-12-31", "dag")).melding, /nooit gemeten/);
    assert.match(trend({ rijen: [rij(1, -30 * DAG)], huidig: [rij(1, -30 * DAG)], meterstand: [] }, vraag("2026-12-30", "2026-12-31", "dag")).melding, /deze periode/);
});

test("trend: whole UTC hours, days and Monday weeks", () => {
    const grenzen = (...args) => { const p = trendPeriode({ van: args[0], tot: args[1], per: args[2] }); return [new Date(p.begin).toISOString().slice(0, 13), new Date(p.eind).toISOString().slice(0, 13), p.vakken]; };
    assert.deepEqual(grenzen("2026-12-31", "2026-12-31", "week"), ["2026-12-28T00", "2027-01-04T00", 1]);
    assert.deepEqual(grenzen("2026-12-27", "2026-12-28", "week"), ["2026-12-21T00", "2027-01-04T00", 2]);
    assert.deepEqual(grenzen("2026-12-31", "2026-12-31", "uur"), ["2026-12-31T00", "2027-01-01T00", 24]);
});
