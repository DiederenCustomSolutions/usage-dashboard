// node --test agent-api/test/stand.test.mjs
// Proves: the figures behind /v1/quota, /v1/pace, /v1/resets and /v1/trend, without a server or database.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { doorloop, pace, paceOordeel, quota, resets, trend, trendPeriode, vensterLengte } from "../stand.mjs";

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
        min_tot_reset: 1440, gemeten_op: "2026-12-31T11:45:00.000Z", leeftijd_min: 15, bron: "api", pc: "pc1", betrouwbaar: true, foutcode: null });
    assert.equal(venster(quota, rij(40, -15 * MIN - 1, DAG)).betrouwbaar, false);
    const voorbij = venster(quota, rij(40, -5 * MIN, 0));
    assert.deepEqual([voorbij.toestand, voorbij.gebruikt_pct, voorbij.over_pct, voorbij.voor_reset_pct, voorbij.min_tot_reset, voorbij.betrouwbaar],
        ["gereset, nog niet gemeten", null, null, 40, null, false]);
    // No reset known: older than the window itself means it has been reset; younger stays a figure.
    assert.equal(venster(quota, rij(40, -7 * DAG)).toestand, "gereset, nog niet gemeten");
    assert.deepEqual([40, null], (({ gebruikt_pct, reset_op }) => [gebruikt_pct, reset_op])(venster(quota, rij(40, -7 * DAG + 1))));
});

test("quota: a reset from another source only while that window is still running", () => {
    const nieuw = rij(42, -MIN), api = rij(40, -UUR, DAG);
    const geleend = venster(quota, [api, nieuw]);
    assert.deepEqual([geleend.gebruikt_pct, geleend.bron, geleend.reset_op, geleend.reset_bron, geleend.reset_gemeten_op],
        [42, "codex", "2027-01-01T12:00:00.000Z", "api", "2026-12-31T11:00:00.000Z"]);
    const ruis = rij(39, -MIN);
    assert.ok(venster(quota, [api, ruis]).reset_op, "one point lower is noise");
    const vroeg = rij(3, -MIN);
    assert.equal(venster(quota, [api, vroeg]).reset_op, null, "reset early: the old time no longer holds");
    const oud = rij(40, -DAG, -UUR);
    assert.equal(venster(quota, [oud, nieuw]).reset_op, null, "that window had ended before this measurement");
    const ervoor = rij(41, -2 * UUR);
    assert.equal(venster(quota, [oud, ervoor]).toestand, "gereset, nog niet gemeten");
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
    const vensters = [rij(1, 0, 2 * DAG), rij(2, 0, UUR, { venster: "5u" }), rij(3, 0, null, { venster: "week:x" }), rij(4, -DAG, -UUR, { venster: "3p:5u" })]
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
const alle = (rijen, extra) => {
    const data = stand(rijen, extra), opties = { now: NOW };
    const r = resets(data, opties);
    return [quota(data, opties).accounts[0].vensters[0], pace(data, opties).accounts[0].vensters[0],
        [...r.resets, ...r.nog_niet_gemeten, ...r.reset_onbekend][0],
        trend({ rijen, huidig: rijen, meterstand: data.meterstand }, vraag("2026-12-31", "2026-12-31", "dag")).stand];
};
const kern = v => [v.gebruikt_pct, v.voor_reset_pct, v.gemeten_op.slice(11, 16), v.bron, v.betrouwbaar, v.foutcode];

test("one current state: a passed reset gives no figure and keeps the error code, in all four answers", () => {
    for (const v of alle([rij(91, -5 * MIN, -2 * MIN)], { meterstand: login })) assert.deepEqual(kern(v), [null, 91, "11:55", "api", false, "login"]);
    // A session that is still running repeats the old figure just after the reset.
    for (const v of alle([rij(91, -5 * MIN, -2 * MIN), rij(91, -MIN)])) assert.deepEqual(kern(v), [null, 91, "11:55", "api", false, null]);
    // A source that still names the passed reset says nothing about the new window.
    for (const v of alle([rij(91, -5 * MIN, -2 * MIN), rij(91, -MIN, -2 * MIN)])) assert.deepEqual(kern(v), [null, 91, "11:55", "api", false, null]);
    for (const v of alle([rij(91, -5 * MIN, -2 * MIN), rij(0, -MIN)])) assert.deepEqual(kern(v), [0, undefined, "11:59", "codex", true, null]);
});

test("one current state: 80, 1, 80 from a session that lags behind stays 1 everywhere", () => {
    for (const reset of [-8 * MIN, null]) {
        const rijen = [rij(80, -10 * MIN, reset), rij(1, -6 * MIN, 7 * DAG - 6 * MIN), rij(80, -2 * MIN)];
        for (const v of alle(rijen)) assert.deepEqual(kern(v), [1, undefined, "11:54", "api", true, null]);
    }
});

test("trend: the peak carries its own time and source", () => {
    const rijen = [rij(98, -3 * UUR, -UUR, { pc: "pc9" }), rij(91, -MIN)];
    const [dag] = trend({ rijen, huidig: rijen, meterstand: [] }, vraag("2026-12-31", "2026-12-31", "dag")).perioden;
    assert.deepEqual(dag.hoogste, { pct: 98, gemeten_op: "2026-12-31T09:00:00.000Z", leeftijd_min: 180, bron: "api", pc: "pc9" });
    assert.deepEqual(dag.laatste, { pct: 91, gemeten_op: "2026-12-31T11:59:00.000Z", leeftijd_min: 1, bron: "codex", pc: "pc1" });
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

const punten = rijen => doorloop(rijen).map(stap => stap && (stap.gereset ? `R${stap.punten}` : stap.punten));

test("used points: resets, noise and sessions that lag behind", () => {
    assert.deepEqual(punten([rij(10, 0), rij(12, MIN), rij(11, 2 * MIN), rij(13, 3 * MIN)]), [null, 2, 0, 1], "noise is not counted twice");
    assert.deepEqual(punten([rij(56, 0), rij(0, MIN), rij(3, UUR)]), [null, "R0", 3], "early reset without a known time");
    // Taken from 24-12 and 28-12: an old session reports 54, and 11 again after the reset.
    assert.deepEqual(punten([rij(57, 0), rij(54, MIN), rij(57, 2 * MIN)]), [null, null, 0]);
    assert.deepEqual(punten([rij(11, 0), rij(0, MIN), rij(11, 1.1 * MIN), rij(0, 2 * MIN), rij(11, 3 * MIN), rij(0, 4 * MIN), rij(1, UUR)]),
        [null, "R0", null, 0, null, 0, 1]);
    assert.deepEqual(punten([rij(5, 0, UUR), rij(30, 2 * UUR, 8 * DAG)]), [null, "R30"], "known reset passed, higher figure");
    assert.deepEqual(punten([rij(80, 0, UUR), rij(80, 2 * UUR), rij(1, 2 * UUR + MIN)]), [null, null, "R1"], "old figure just after a known reset");
    assert.deepEqual(punten([rij(5, 0, DAG), rij(30, UUR, 7 * DAG)]), [null, "R30"], "reset time moved");
    assert.deepEqual(punten([rij(5, 0, DAG), rij(6, UUR, DAG + 2000)]), [null, 1], "a few seconds of drift");
});

const vraag = (van, tot, per) => ({ now: NOW, account: "a", venster: "week", per, ...trendPeriode({ van, tot, per }) });

test("trend: gaps stay visible and never become zero; the running period is marked", () => {
    const rijen = [rij(20, -4 * DAG), rij(25, -4 * DAG + UUR), rij(40, -DAG), rij(41, 0)];
    const t = trend({ rijen: [rij(18, -5 * DAG), ...rijen], huidig: rijen, meterstand: [] }, vraag("2026-12-27", "2027-01-02", "dag"));
    assert.deepEqual(t.perioden.map(p => [p.start.slice(5, 10), p.hoogste?.pct ?? null, p.verbruikt_punten, p.metingen, !!p.na_gat, !!p.loopt_nog]), [
        ["12-27", 25, 7, 2, false, false], ["12-28", null, null, 0, false, false], ["12-29", null, null, 0, false, false],
        ["12-30", 40, 15, 1, true, false], ["12-31", 41, 1, 1, false, true]]);
    assert.deepEqual(t.gaten, [{ van: "2026-12-28T00:00:00.000Z", tot: "2026-12-30T00:00:00.000Z", perioden: 2 }]);
    assert.deepEqual([t.perioden[0].hoogste.bron, t.stand.leeftijd_min], ["codex", 0]);
    // Without an earlier measurement the first figure is a level, not consumption.
    assert.equal(trend({ rijen: [rij(20, 0)], huidig: rijen, meterstand: [] }, vraag("2026-12-31", "2026-12-31", "dag")).perioden[0].verbruikt_punten, null);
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
