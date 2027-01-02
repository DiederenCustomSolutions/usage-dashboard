// Who may see which account. Rules only; personen.mjs uses them for the address of every person.
// An account is one service in one measuring Chrome, never a whole Chrome. Persons, groups and accounts have fixed ids;
// names are only for display. Everything that is not on a list here stays out: persons, accounts, services and fields.
// config.json: "toegang": true turns it on. On, but toegang.json missing, broken or put back: nobody gets anything.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

const DIENSTEN = ["claude", "chatgpt", "zai", "gemini", "antigravity"];
const BIJ = { chatgpt: ["codex"] };                // codex holds the month limit of the ChatGPT account
const isObject = x => x !== null && typeof x === "object" && !Array.isArray(x);
const eigen = (o, k) => isObject(o) && Object.hasOwn(o, k) ? o[k] : undefined;

// ---------------------------------------------------------------------------
// Fields. Each check gives the value to pass on, or undefined: then the field is gone.

const mag = test => x => test(x) ? x : undefined;
const ofNull = vorm => x => x === null ? null : vorm(x);
const getal = ofNull(mag(x => Number.isFinite(x) && x >= 0));
const pct = ofNull(mag(x => Number.isFinite(x) && x >= 0 && x <= 100));
const janee = mag(x => typeof x === "boolean");
const patroon = re => mag(x => typeof x === "string" && re.test(x));
const tekst = patroon(/^[^@\p{Cc}]{0,80}$/u);       // never an e-mail address
const loginnaam = patroon(/^[^\p{Cc}]{1,120}$/u);
const code = patroon(/^[a-z0-9][a-z0-9-]{0,39}$/);
const moment = x => getal(x) ?? tekst(x) ?? (x === null ? null : undefined);
const MODEL = /^[a-z0-9][a-z0-9 ._:()-]{0,79}$/i;

const velden = vorm => x => {
    if (!isObject(x)) return undefined;
    const uit = {};
    for (const [veld, kies] of Object.entries(vorm)) {
        const waarde = kies(eigen(x, veld));
        if (waarde !== undefined) uit[veld] = waarde;
    }
    return uit;
};
const lijst = (vorm, max) => x => Array.isArray(x) ? x.slice(0, max).map(vorm).filter(w => w !== undefined) : undefined;
const perModel = x => isObject(x) ? Object.fromEntries(Object.entries(x).filter(([naam, n]) => MODEL.test(naam) && Number.isFinite(n) && n >= 0)) : undefined;

const DAG = patroon(/^\d{4}-\d{2}-\d{2}$/), UUR = patroon(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/);
const DAGEN = lijst(velden({ date: DAG, models: perModel }), 400), UREN = lijst(velden({ t: UUR, models: perModel }), 400);
const LIMIETEN = { pctRemaining5h: pct, pctRemainingWeekly: pct, reset5hAbsoluteTs: getal, resetWeeklyAbsoluteTs: getal };
// Not here on purpose: summary (free text) and account (the login name): that one has its own form, see status().
const STAND = {
    ...LIMIETEN, lastSynced: getal, pctRemaining: pct, pctRemainingMonthly: pct, usedPercent5h: pct,
    resetSessionAbsoluteTs: getal, resetMonthlyAbsoluteTs: getal, reset5hAt: moment,
    resetSession: tekst, reset5h: tekst, resetWeekly: tekst, resetMonthly: tekst,
    tokensUsed: getal, messagesUsed: getal, limitReached: janee, estimated: janee, plan: tekst, source: code,
    resetCredits: velden({ count: getal, usableNow: getal, checkedAt: getal, items: ofNull(lijst(velden({ title: tekst, expiresAt: moment }), 100)) })
};
const PER_DIENST = {
    claude: {
        usageBreakdown: velden({ rows: lijst(velden({ name: tekst, pct }), 50), since: moment, checkedAt: getal }),
        scopedWeekly: lijst(velden({ name: tekst, pctUsed: pct, resetsAt: moment }), 50)
    },
    chatgpt: {
        modelUsage: velden({ days: DAGEN, units: tekst, checkedAt: moment }),
        modelUsageLog: velden({ days: DAGEN, hours: UREN, units: tekst, source: code, checkedAt: getal }),
        modelUsageLimitRises: lijst(velden({ from: getal, to: getal, week: pct, fiveHour: pct }), 256)
    },
    antigravity: { thirdParty: velden(LIMIETEN) }
};
const standVan = Object.fromEntries([...DIENSTEN, "codex"].map(d => [d, velden({ ...STAND, ...PER_DIENST[d] })]));
const heleChrome = velden({ label: patroon(/^[^\p{Cc}]{1,80}$/u), lastSeen: getal, pcOnline: janee, appVersion: patroon(/^\d+(\.\d+){1,3}$/) });
// Never a title, project, task or session.
const verbruikVan = velden({
    dag: DAG, uur: x => UUR(x) ?? mag(Number.isSafeInteger)(x), model: patroon(MODEL), bron: code, regels: getal,
    input: getal, output: getal, cache_lees: getal, cache_schrijf: getal, usd: getal, usd_bekend: getal, regels_zonder_prijs: getal
});

// ---------------------------------------------------------------------------
// toegang.json. Any doubt about the form throws.

const eis = (ok, wat) => { if (!ok) throw new Error(wat); };
const vorm = (x, verplicht, mogelijk = []) => isObject(x) && verplicht.every(k => Object.hasOwn(x, k)) &&
    Object.keys(x).every(k => verplicht.includes(k) || mogelijk.includes(k));
const isId = x => code(x) !== undefined;
const isNaam = x => typeof x === "string" && x.trim() !== "" && tekst(x) !== undefined;
const isSleutel = x => typeof x === "string" && /^[\w-]{1,128}$/.test(x) && x !== "__proto__";
const uniek = rij => new Set(rij).size === rij.length;
const isCode = x => typeof x === "string" && /^[A-Za-z0-9_-]{43}$/.test(x);
const isNummer = x => Number.isSafeInteger(x) && x > 0;

function controleer(d) {
    eis(vorm(d, ["v", "nummer", "beheerder", "personen", "groepen", "accounts"], ["uitnodigingen"]) && d.v === 1 && isNummer(d.nummer), "vorm");
    for (const soort of ["personen", "groepen", "accounts"]) eis(Array.isArray(d[soort]), soort);
    eis(d.personen.every(p => vorm(p, ["id", "naam"]) && isId(p.id) && isNaam(p.naam)), "personen");
    eis(d.accounts.every(a => vorm(a, ["id", "naam", "eigenaar", "profiel", "dienst"], ["tegel", "usage"]) && isId(a.id) && isNaam(a.naam) &&
        DIENSTEN.includes(a.dienst) && isSleutel(a.profiel) && (a.tegel === undefined || isSleutel(a.tegel)) && (a.usage === undefined || isSleutel(a.usage))), "accounts");
    eis(d.groepen.every(g => vorm(g, ["id", "naam", "leden", "accounts"]) && isId(g.id) && isNaam(g.naam) && Array.isArray(g.leden) && Array.isArray(g.accounts)), "groepen");
    for (const soort of ["personen", "groepen", "accounts"]) eis(uniek(d[soort].map(x => x.id)), `${soort} dubbel`);
    const personen = new Set(d.personen.map(p => p.id)), accounts = new Set(d.accounts.map(a => a.id));
    eis(personen.has(d.beheerder), "beheerder");
    eis(d.accounts.every(a => personen.has(a.eigenaar)), "eigenaar");
    eis(d.groepen.every(g => uniek(g.leden) && uniek(g.accounts) && g.leden.every(p => personen.has(p)) && g.accounts.every(a => accounts.has(a))), "verwijzing");
    // One place belongs to one account; otherwise the figures of one could come out under the other.
    eis(uniek(d.accounts.flatMap(a => [...new Set([a.profiel, a.tegel ?? a.profiel])].map(plek => `${plek}/${a.dienst}`))), "plek dubbel");
    eis(uniek(d.accounts.map(a => a.usage).filter(u => u !== undefined)), "usage dubbel");
    // Open invitations (uitnodigen.mjs). In this file, so an old copy does not bring back a used code, and a new person and the
    // used code are one write. persoon: who it is for; made when the code is used. door: who made it.
    const open = d.uitnodigingen ?? [];
    eis(Array.isArray(open) && open.every(u => vorm(u, ["id", "soort", "persoon", "naam", "groep", "door", "code", "tot", "gebruikt"]) && isId(u.id) && isId(u.persoon) && isNaam(u.naam) &&
        personen.has(u.door) && isCode(u.code) && isNummer(u.tot) && (u.gebruikt === null || (vorm(u.gebruikt, ["toestel", "pub"]) && isSleutel(u.gebruikt.toestel) && isSleutel(u.gebruikt.pub))) &&
        (u.soort === "toestel" ? u.groep === null && personen.has(u.persoon) : u.soort === "persoon" && d.groepen.some(g => g.id === u.groep) && personen.has(u.persoon) === (u.gebruikt !== null))), "uitnodigingen");
    eis(uniek(open.map(u => u.id)) && uniek(open.map(u => u.code)), "uitnodigingen dubbel");
    return d;
}

const leesJson = bestand => JSON.parse(fs.readFileSync(bestand, "utf8"));
function leesHoogste(bestand) {
    const d = leesJson(bestand);
    eis(vorm(d, ["nummer"]) && isNummer(d.nummer), "nummer");
    return d.nummer;
}
function schrijf(bestand, inhoud) {
    const deel = `${bestand}.${randomBytes(4).toString("hex")}.deel`;
    try { fs.writeFileSync(deel, JSON.stringify(inhoud, null, 2), { mode: 0o600, flush: true }); fs.renameSync(deel, bestand); }
    catch (error) { try { fs.rmSync(deel, { force: true }); } catch { /* only waste */ } throw error; }
}
const bestanden = map => ({ bestand: path.join(map, "toegang.json"), merk: path.join(map, "toegang-nummer.json") });

// The first toegang.json. Never over an existing one; after a lost file the number goes on where it was.
export function maakToegang(map, { beheerder, personen, groepen, accounts }) {
    const { bestand, merk } = bestanden(map);
    eis(!fs.existsSync(bestand), "toegang.json bestaat al");
    const nummer = (fs.existsSync(merk) ? leesHoogste(merk) : 0) + 1;
    const nieuw = controleer({ v: 1, nummer, beheerder, personen, groepen, accounts });
    schrijf(merk, { nummer });
    schrijf(bestand, nieuw);
}

// null: switched off. Otherwise the rules, which let nothing through as long as the file cannot be trusted.
export function laadToegang({ config, map, log = () => {} }) {
    const stand = eigen(config, "toegang");
    if (stand === undefined || stand === false) return null;
    const { bestand, merk } = bestanden(map);
    let data = null, hoogste = 0;

    function herlaad() {
        data = null;
        try {
            eis(stand === true, "schakelaar");
            const nieuw = controleer(leesJson(bestand));
            hoogste = Math.max(hoogste, leesHoogste(merk));      // no highest number: an old copy would not show
            eis(nieuw.nummer >= hoogste, "teruggezet");
            if (nieuw.nummer > hoogste) schrijf(merk, { nummer: nieuw.nummer });   // first on disk, then in use
            hoogste = nieuw.nummer;
            data = nieuw;
        } catch (error) {
            // A message of JSON.parse can quote the file.
            log(`toegang: dicht (${error instanceof SyntaxError ? "onleesbaar" : error.code ?? error.message})`);
        }
        return data !== null;
    }

    // All changes go through here: read again, check, one number higher. fn gets a copy to change.
    function wijzig(fn) {
        eis(herlaad(), "toegang dicht");
        const nieuw = structuredClone(data);
        eis(typeof fn(nieuw)?.then !== "function", "wijzig werkt niet met async");     // it would change the copy too late
        nieuw.nummer = hoogste + 1;
        controleer(nieuw);
        schrijf(bestand, nieuw);
        eis(herlaad(), "toegang dicht");
    }

    const zichtbaar = persoon => {
        if (!data?.personen.some(p => p.id === persoon)) return [];
        const ids = new Set(data.groepen.filter(g => g.leden.includes(persoon)).flatMap(g => g.accounts));
        return data.accounts.filter(a => ids.has(a.id));
    };
    const plekkenVan = a => [...new Set([a.profiel, a.tegel ?? a.profiel])];
    const isBeheerder = persoon => data !== null && data.beheerder === persoon;
    const ziet = (persoon, account) => zichtbaar(persoon).some(a => a.id === account);

    // statussen: key of a Chrome or meter tile -> its state. Gives the same form with only what this person may see.
    function status(persoon, statussen) {
        const perPlek = new Map(), uit = {}, beheer = isBeheerder(persoon);
        for (const a of zichtbaar(persoon)) for (const plek of plekkenVan(a)) perPlek.set(plek, [...perPlek.get(plek) ?? [], a]);
        for (const [plek, accounts] of perPlek) {
            const node = eigen(statussen, plek);
            if (!isObject(node)) continue;
            const syncStatus = {}, ended = {}, sync = eigen(node, "syncStatus");
            for (const [a, dienst] of accounts.flatMap(a => [a.dienst, ...BIJ[a.dienst] ?? []].map(d => [a, d]))) {
                const s = standVan[dienst](eigen(sync, dienst)), op = getal(eigen(eigen(sync, "ended"), dienst));
                const naam = loginnaam(eigen(eigen(sync, dienst), "account"));      // for every member of the group, as Rob decided
                if (s) syncStatus[dienst] = { ...s, ...(naam ? { account: naam } : {}) };
                if (op) ended[dienst] = op;
            }
            // The log of the PCs counts only when it says itself that it belongs to this account. The admin gets it with what it
            // says, as before: the app then does that check.
            const gpt = accounts.find(a => a.dienst === "chatgpt"), van = eigen(eigen(eigen(sync, "chatgpt"), "modelUsageLog"), "account");
            if (beheer && syncStatus.chatgpt?.modelUsageLog) Object.assign(syncStatus.chatgpt.modelUsageLog, code(van) ? { account: van } : {});
            else if (syncStatus.chatgpt && (gpt?.usage === undefined || van !== gpt.usage)) delete syncStatus.chatgpt.modelUsageLog;
            // Name, version and last seen of the whole Chrome could tell about hidden services: only for the admin.
            uit[plek] = { label: [...new Set(accounts.map(a => a.naam))].join(", "),
                lastSeen: Math.max(0, ...Object.values(syncStatus).map(s => s.lastSynced ?? 0)),
                syncStatus: { ...syncStatus, ...(Object.keys(ended).length ? { ended } : {}) },
                ...(beheer ? heleChrome(node) : {}) };
            const meter = eigen(node, "meter"), eigenMeter = accounts.find(a => a.dienst === eigen(meter, "dienst"));
            if (eigenMeter) uit[plek].meter = { dienst: eigenMeter.dienst, fout: code(eigen(meter, "fout")) ?? null,
                ...(eigenMeter.profiel !== plek && eigen(meter, "voor") === eigenMeter.profiel ? { voor: eigenMeter.profiel } : {}) };
        }
        return uit;
    }

    // Rows of /v1/verbruik. Claude messages have no owner yet, so those go to nobody.
    function verbruik(persoon, rijen) {
        const van = new Map(zichtbaar(persoon).filter(a => a.usage !== undefined && a.dienst !== "claude").map(a => [a.usage, a.id]));
        return (Array.isArray(rijen) ? rijen : []).filter(r => van.has(eigen(r, "account")) && eigen(r, "bron") !== "claude")
            .map(r => ({ account: van.get(r.account), ...verbruikVan(r) }));
    }

    herlaad();
    return {
        herlaad, wijzig, ziet, status, verbruik,
        open: () => data !== null,
        accounts: persoon => zichtbaar(persoon).map(({ id, naam, dienst, eigenaar }) => ({ id, naam, dienst, eigen: eigenaar === persoon })),
        groepen: persoon => (data?.groepen ?? []).filter(g => g.leden.includes(persoon)).map(({ id, naam, accounts }) => ({ id, naam, accounts: [...accounts] })),
        // Unknown and forbidden give the same answer. The admin gets no extra right to log in.
        magInloggen: (persoon, account) => ziet(persoon, account) && data.accounts.some(a => a.id === account && a.eigenaar === persoon),
        isBeheerder,
        personen: () => (data?.personen ?? []).map(p => p.id),
        naam: persoon => data?.personen.find(p => p.id === persoon)?.naam ?? null,
        groepNaam: groep => data?.groepen.find(g => g.id === groep)?.naam ?? null,
        uitnodigingen: () => structuredClone(data?.uitnodigingen ?? []),
        // What belongs to this person, as it is in the file: for changes, not for screens.
        vanPersoon: persoon => structuredClone((data?.accounts ?? []).filter(a => a.eigenaar === persoon)),
        // For the screen: who you are, your groups with their tiles, and for the admin everybody.
        overzicht(persoon) {
            const ik = data?.personen.find(p => p.id === persoon);
            if (!ik) return undefined;
            const van = id => data.groepen.filter(g => g.leden.includes(id));
            return { ik: { ...ik, beheerder: isBeheerder(persoon) },
                groepen: van(persoon).map(g => ({ id: g.id, naam: g.naam, tegels: data.accounts.filter(a => g.accounts.includes(a.id)).flatMap(a => plekkenVan(a).map(plek => `${plek}/${a.dienst}`)) })),
                ...(isBeheerder(persoon) ? { personen: data.personen.map(p => ({ ...p, groepen: van(p.id).map(g => g.id) })) } : {}) };
        },
        // By place: the Chromes and meter tiles with something this person may see, and who owns what is there.
        plekken: persoon => [...new Set(zichtbaar(persoon).flatMap(plekkenVan))],
        isEigenaarVan: (persoon, plek, dienst) => zichtbaar(persoon).some(a => a.eigenaar === persoon && a.dienst === dienst && plekkenVan(a).includes(plek)),
        // The measuring history is of a whole Chrome: for who owns every account in it, and for the admin if he sees them all.
        magArchief(persoon, plek) {
            const hier = (data?.accounts ?? []).filter(a => plekkenVan(a).includes(plek)), ziet = zichtbaar(persoon);
            return hier.length > 0 && hier.every(a => ziet.includes(a) && (a.eigenaar === persoon || isBeheerder(persoon)));
        }
    };
}
