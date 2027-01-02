// The tile of a meter in the app, and the refresh button that makes the meters measure.
//
// Tile: after a measurement or a login, and once at the start, status/meter-<account> gets the figures in the form of an
// ordinary profile. For every account whose meter leads (bronnen.mjs), also when that meter is off or missing: the app
// must show what the API gives, never Chrome. And for a meter that belongs to no account, while it is on. The figures of
// a meter that runs along with Chrome stay in the history.
// meta.meterTegels lists these tiles: key -> { dienst, voor }. The app shows no other, and Chrome when in doubt. Every
// write compares the database with what belongs there: anything else named meter-* goes, an altered tile is put right.
// Button: only the button writes meta.meterRefreshAt, and only while meta.meterKnop says that meters are on. Opening the
// app, the API and the MCP do not. The server reads nothing but that number, and answers in meta.meterAntwoordAt.
// No timers: the stream on meta is the trigger, and without a stream the status that the API reads anyway (gezien).
import fs from "node:fs";
import { meterCijfers } from "./bronnen.mjs";

const VRAAG_MAX_MS = 2 * 60000;                // as the measuring Chromes do
const HERKANSING_MS = [500, 2000, 5000, 0];    // after a short network failure
export const KNOPVELDEN = ["meterKnop", "meterRefreshAt", "meterAntwoordAt"];
export const LIJSTVELD = "meterTegels";
const slaap = ms => new Promise(resolve => setTimeout(resolve, ms));

// A key that Firebase allows, unique per account.
export const tegelSleutel = account => "meter-" + account.replace(/[^A-Za-z0-9-]/g, c => "_" + c.charCodeAt(0).toString(16));

const over = venster => venster && Math.round((100 - venster.pct) * 10) / 10;
const tijd = venster => venster?.reset ? Date.parse(venster.reset) : null;
const limieten = (vijf, week) => ({
    ...(vijf ? { pctRemaining5h: over(vijf), reset5hAbsoluteTs: tijd(vijf) } : {}),
    ...(week ? { pctRemainingWeekly: over(week), resetWeeklyAbsoluteTs: tijd(week) } : {})
});

// Pure: what the app gets. quota and tegoeden: the answer for this account of /v1/quota and /v1/resets.
export function maakTegel({ naam, dienst, voor }, quota, tegoeden, now) {
    const { vensters: v, op, foutcode, geprobeerd } = meterCijfers(quota, { now });
    const sync = { source: "meter", lastSynced: op ? Date.parse(op) : null, ...(dienst === "antigravity"
        ? { ...limieten(v["gemini:5u"], v["gemini:week"]), ...(v["3p:5u"] || v["3p:week"] ? { thirdParty: limieten(v["3p:5u"], v["3p:week"]) } : {}) }
        : limieten(v["5u"], v.week)) };
    if (tegoeden?.aantal > 0) sync.resetCredits = { count: tegoeden.aantal,
        items: (tegoeden.items ?? []).map(i => ({ title: i.titel, expiresAt: i.verloopt_op ? Date.parse(i.verloopt_op) : null })) };
    return { label: naam, lastSeen: geprobeerd ? Date.parse(geprobeerd) : sync.lastSynced, syncStatus: { [dienst]: sync },
        meter: { dienst, fout: foutcode, ...(voor ? { voor } : {}) } };
}

// bestand: which tiles are in the database, so that switching off removes them and nothing is asked when there are none.
// kanaal: { readMeta, update, leesStatus, zetStatus }. vraag(soort, account): an answer for the leading source of that account.
export function createTegels({ meters, koppelingen, vraag, kanaal, bestand, vraagMinS = 120, clock = Date.now, herkansing = HERKANSING_MS }) {
    let geschreven = lees(), rij = Promise.resolve(), wachtend = 0;
    const leidend = koppelingen.filter(k => k.bron === "meter");
    // No meters, none that leads and never a tile: nothing to write, so not a single request.
    let schoon = !(meters.aan().length || leidend.length || geschreven.size);
    let lijst = "{}";             // the list as last written
    const lijstVan = meta => JSON.stringify(meta?.[LIJSTVELD] ?? {});
    let bezig = false, nogEens = false, beantwoord = null, laatsteRonde = -Infinity, dicht = false;

    function lees() { try { return new Set(JSON.parse(fs.readFileSync(bestand, "utf8"))); } catch { return new Set(); } }
    function bewaar() { fs.writeFileSync(bestand, JSON.stringify([...geschreven]), { mode: 0o600 }); }

    async function gewenst() {
        const tegels = new Map();
        const los = meters.aan().filter(m => !koppelingen.some(k => k.meter === m.account));
        const alle = [...leidend.map(k => ({ id: k.account, sleutel: tegelSleutel(k.meter ?? `geen:${k.account}`), naam: k.naam, dienst: k.dienst, voor: k.profiel })),
            ...los.map(m => ({ id: m.account, sleutel: tegelSleutel(m.account), naam: m.naam ?? m.account, dienst: m.dienst }))];
        for (const { id, sleutel, ...wie } of alle) {
            const [quota, resets] = [await vraag("quota", id), await vraag("resets", id)];
            if (!quota?.accounts || !resets?.tegoeden) throw new Error("historie");   // what is shown stays
            tegels.set(sleutel, maakTegel(wie, quota.accounts[0], resets.tegoeden.find(t => t.account === id), clock()));
        }
        return tegels;
    }

    async function schrijf() {
        const tegels = await gewenst();
        // Noted before it is written, so a tile can never stay behind unknown.
        const nieuw = [...tegels.keys()].filter(sleutel => !geschreven.has(sleutel));
        if (nieuw.length) { nieuw.forEach(sleutel => geschreven.add(sleutel)); bewaar(); }
        const staat = await kanaal.leesStatus();
        for (const [sleutel, tegel] of tegels) if (staat.get(sleutel) !== JSON.stringify(tegel)) await kanaal.zetStatus(sleutel, tegel);
        // The list between the two: the app never misses the Chrome figure of a tile that is going away.
        const nu = Object.fromEntries([...tegels].map(([sleutel, { meter: { fout, ...wie } }]) => [sleutel, wie]));
        lijst = JSON.stringify(nu);
        const meta = (await kanaal.readMeta())?.meta;
        if (lijstVan(meta) !== lijst && !await kanaal.update(m => { if (tegels.size) m[LIJSTVELD] = nu; else delete m[LIJSTVELD]; })) throw new Error("lijst");
        for (const sleutel of staat.keys()) if (sleutel.startsWith("meter-") && !tegels.has(sleutel)) await kanaal.zetStatus(sleutel, null);
        if ([...geschreven].some(sleutel => !tegels.has(sleutel))) { geschreven = new Set(tegels.keys()); bewaar(); }
    }

    // One at a time. Not written: again after the next measurement, stream event or read of the status.
    const publiceer = () => {
        wachtend++;
        return rij = rij.then(async () => {
            schoon = false;
            for (const pauze of herkansing) {
                if (dicht) break;
                if (await schrijf().then(() => true, () => false)) { schoon = true; break; }
                if (pauze) await slaap(pauze);
            }
            wachtend--;
        });
    };

    // The names in the status that was just read for a question to the API: the database can be reached.
    // An account on a meter while none is on: there is no stream, so then every read is also the moment to compare.
    function gezien(sleutels) {
        if (!wachtend && (!schoon || (leidend.length && !meters.aan().length) || sleutels.some(s => s.startsWith("meter-") && !geschreven.has(s)))) publiceer();
    }

    async function ronde() {
        await rij;                                  // its own write is an event too
        if (!schoon) await publiceer();
        if (!meters.aan().length) return;
        const meta = (await kanaal.readMeta())?.meta;
        if (!meta) return;
        if (schoon && lijstVan(meta) !== lijst) await publiceer();
        if (meta.meterKnop !== true) await kanaal.update(m => { m.meterKnop = true; });
        const at = meta.meterRefreshAt;
        if (!Number.isSafeInteger(at) || at === beantwoord || at === meta.meterAntwoordAt || Math.abs(clock() - at) > VRAAG_MAX_MS) return;
        // At most one run per vraagMinS for whatever is in the database; meters.mjs keeps its own five minutes per account.
        if (clock() - laatsteRonde >= vraagMinS * 1000) {
            const vorige = laatsteRonde;
            laatsteRonde = clock();
            // No history: nothing was measured, so it does not count and there is no answer.
            if ((await meters.meet())?.fout) { laatsteRonde = vorige; throw new Error("historie"); }
        }
        await publiceer();
        if (!schoon) throw new Error("tegel");      // an answer means that the tiles are up to date
        if (await kanaal.update(m => { m.meterAntwoordAt = at; })) beantwoord = at;
    }

    // Called for every event of the stream.
    async function verwerk() {
        if (bezig) { nogEens = true; return; }
        bezig = true;
        try {
            do {
                nogEens = false;
                for (const pauze of herkansing) {
                    if (dicht || await ronde().then(() => true, () => false)) break;
                    if (pauze) await slaap(pauze);
                }
            } while (nogEens);
        } finally { bezig = false; }
    }

    meters.bijRonde(() => { publiceer(); });
    // At the start: the setting of an account may have changed.
    const begin = () => { if (!schoon) publiceer(); };
    return { begin, verwerk, publiceer, gezien, close() { dicht = true; } };
}
