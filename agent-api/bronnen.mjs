// Which source leads for an account: the measuring Chrome ("chrome", the default) or its meter ("meter"). One setting per
// account in config.json, for the tile, the API and the MCP alike:
//   accounts[]: { "id": "account1", ..., "bron": "meter", "meter": "codex-anna" }
// "meter" is only needed when the meter has another id than the account. Rows of the two sources are never mixed: the
// leading one gives the figure, the other stays in the history and is asked for with ?bron=.
import { METERSOORTEN } from "./meters.mjs";

export const BRONNEN = ["chrome", "meter"];
// Everything a meter writes; any other name in the history came from Chrome or from the Codex logs.
export const METERBRONNEN = Object.values(METERSOORTEN).map(s => s.bron);

const DIENSTEN = Object.values(METERSOORTEN).map(s => s.dienst);
const NAAM = /^[\w:.-]{1,64}$/;

// Only accounts with a meter or with this setting; all others keep every row they have, as before.
// A setting that is not right never falls back to the other source in silence: it is reported.
export function leesBronnen({ accounts = [], meters = [] }) {
    const lijst = [], fouten = [], ids = new Set(accounts.map(a => a.id)), bezet = new Set();
    const alle = Array.isArray(meters) ? meters : [];
    for (const def of accounts) {
        const fout = tekst => fouten.push(`bron van ${def.id}: ${tekst}`);
        let bron = def.bron ?? "chrome", meter = def.meter ?? def.id;
        if (!BRONNEN.includes(bron)) { fout("kies chrome of meter; het blijft chrome"); bron = "chrome"; }
        if (bron === "meter" && !DIENSTEN.includes(def.dienst)) { fout("voor deze dienst is er geen meter; het blijft chrome"); bron = "chrome"; }
        const soort = alle.find(m => m?.account === meter)?.soort;
        const reden = typeof meter !== "string" || !NAAM.test(meter) ? "ongeldige naam"
            : meter !== def.id && ids.has(meter) ? "dat is zelf een account"
            : bezet.has(meter) ? "die hoort al bij een ander account"
            : soort !== undefined && METERSOORTEN[soort]?.dienst !== def.dienst ? "die meet een andere dienst" : null;
        if (reden) { fout(`koppeling met de meter genegeerd: ${reden}`); meter = null; }
        else {
            bezet.add(meter);
            if (soort === undefined && (bron === "meter" || def.meter !== undefined)) fout(`er is geen meter ${meter}`);
        }
        if (bron === "meter" || (meter && (def.meter !== undefined || soort !== undefined))) {
            lijst.push({ account: def.id, meter, bron, dienst: def.dienst, profiel: def.profiel ?? null, naam: def.naam ?? def.id });
        }
    }
    return { lijst, fouten };
}

// Which rows answer a question about an account: van = the id they are stored under, meter = true (only the meter),
// false (everything but the meter) or null (all). gevraagd = ?bron=, or null for the leading one.
export function zichtOp(lijst, account, gevraagd = null) {
    const koppeling = lijst.find(k => k.account === account), bron = gevraagd ?? koppeling?.bron ?? null;
    if (bron === "meter") return { van: koppeling ? koppeling.meter : account, meter: true };
    return { van: account, meter: bron === null ? null : false };
}

const MIN = 60000;
// The figures of one account of /v1/quota that is read from its meter, in the form that /v1/usage and the tile need.
// The last measurement counts, also when it is old: then betrouwbaar is false and reden says why.
export function meterCijfers(account, { now, maxMin = 15 }) {
    const vensters = {}, poging = account?.laatste_poging ?? null;
    for (const v of account?.vensters ?? []) {
        if (v.toestand === "niet in abonnement") continue;
        // An unused window has no reset time yet; its figure is newer than the last one that had.
        const los = v.nieuwer_zonder_reset;
        const pct = los ? los.pct : v.gebruikt_pct ?? v.voor_reset_pct;
        if (pct === undefined || pct === null) continue;
        vensters[v.venster] = { pct, reset: los ? null : v.reset_op, op: (los ?? v).gemeten_op, bron: (los ?? v).bron,
            twijfel: !los && v.reset_op ? v.onbetrouwbaar_omdat ?? null : null };
    }
    const alle = Object.values(vensters), op = alle.map(v => v.op).sort().at(-1) ?? null;
    const reden = poging?.foutcode ? `meten mislukt: ${poging.foutcode}`
        : !alle.length ? "nog nooit gemeten"
        : alle.some(v => v.reset && Date.parse(v.reset) <= now) ? "reset voorbij"
        : alle.some(v => now - Date.parse(v.op) > maxMin * MIN) ? "meting te oud"
        : alle.find(v => v.twijfel)?.twijfel ?? null;     // what /v1/quota says about it, such as a drop within the window
    return { vensters, op, bron: alle.find(v => v.op === op)?.bron ?? null, foutcode: poging?.foutcode ?? null, geprobeerd: poging?.op ?? null, reden };
}
