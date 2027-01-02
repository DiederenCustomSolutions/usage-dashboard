// Access rules. All names are made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { laadToegang, maakToegang } from "../toegang.mjs";

const AAN = { toegang: true };
const BASIS = {
    beheerder: "anna",
    personen: [{ id: "anna", naam: "Anna" }, { id: "bram", naam: "Bram" }, { id: "cleo", naam: "Cleo" }, { id: "dirk", naam: "Dirk" }],
    groepen: [
        { id: "werk", naam: "Werk", leden: ["anna"], accounts: ["a-claude", "a-gpt", "a-agy", "a-gemini"] },
        { id: "samen", naam: "Samen", leden: ["anna", "bram"], accounts: ["a-claude", "b-claude", "b-gpt"] },
        { id: "leeg", naam: "Leeg", leden: ["cleo"], accounts: [] },
        { id: "zonder-leden", naam: "Zonder leden", leden: [], accounts: ["d-zai"] }
    ],
    accounts: [
        { id: "a-claude", naam: "Anna", eigenaar: "anna", profiel: "chrome-a", dienst: "claude", usage: "claude" },
        { id: "a-gpt", naam: "Anna", eigenaar: "anna", profiel: "chrome-a", dienst: "chatgpt", usage: "account1" },
        { id: "a-agy", naam: "Anna", eigenaar: "anna", profiel: "chrome-a", dienst: "antigravity", usage: "agy1", tegel: "meter-agy1" },
        { id: "a-gemini", naam: "Anna", eigenaar: "anna", profiel: "chrome-a", dienst: "gemini" },
        { id: "b-claude", naam: "Bram", eigenaar: "bram", profiel: "chrome-b", dienst: "claude" },
        { id: "b-gpt", naam: "Bram", eigenaar: "bram", profiel: "chrome-b", dienst: "chatgpt", usage: "account2" },
        { id: "d-zai", naam: "Dirk", eigenaar: "dirk", profiel: "chrome-d", dienst: "zai" },
        { id: "los", naam: "Los", eigenaar: "anna", profiel: "chrome-d", dienst: "claude" }
    ]
};
// Written out by hand: the expectation must not come from the code under test.
const ZIET = {
    anna: ["a-claude", "a-gpt", "a-agy", "a-gemini", "b-claude", "b-gpt"],
    bram: ["a-claude", "b-claude", "b-gpt"],
    cleo: [], dirk: [], onbekend: [], constructor: [], __proto__x: []
};
const VREEMD = [undefined, null, "", 0, {}, ["anna"], "Anna", "__proto__"];

function map(t, data = BASIS) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toegang-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    if (data) maakToegang(dir, structuredClone(data));
    return dir;
}
const pad = (dir, naam = "toegang.json") => path.join(dir, naam);
const lees = (dir, naam) => JSON.parse(fs.readFileSync(pad(dir, naam), "utf8"));
const zet = (dir, inhoud, naam) => fs.writeFileSync(pad(dir, naam), typeof inhoud === "string" ? inhoud : JSON.stringify(inhoud));
const laad = (dir, config = AAN, log) => laadToegang({ config, map: dir, log });

// ---------------------------------------------------------------------------
// Every field of every service with a value that occurs only once.

const DIENSTEN = ["claude", "chatgpt", "codex", "antigravity", "gemini", "zai"];
const PLEKKEN = ["chrome-a", "chrome-b", "chrome-d", "chrome-x", "meter-agy1"];
let teller = 0;
const n = () => 1_000_000_000 + ++teller;                 // number or time
const p = () => Number((++teller / 1000).toFixed(3));     // percentage
const s = () => `t${++teller}.`;                          // text
const c = () => `c-${++teller}-x`;                        // code
const usageVan = { "chrome-a": "account1", "chrome-b": "account2" };
const limieten = () => ({ pctRemaining5h: p(), pctRemainingWeekly: p(), reset5hAbsoluteTs: n(), resetWeeklyAbsoluteTs: n() });
const dagen = () => [{ date: "2026-12-30", models: { "model-a": n(), "model-b": n() } }];
const DOOR = () => ({
    ...limieten(), lastSynced: n(), pctRemaining: p(), pctRemainingMonthly: p(), usedPercent5h: p(),
    resetSessionAbsoluteTs: n(), resetMonthlyAbsoluteTs: n(), reset5hAt: n(),
    resetSession: s(), reset5h: s(), resetWeekly: s(), resetMonthly: s(),
    tokensUsed: n(), messagesUsed: n(), limitReached: true, estimated: false, plan: s(), source: c(),
    resetCredits: { count: n(), usableNow: n(), checkedAt: n(), items: [{ title: s(), expiresAt: n() }] }
});
const EXTRA = {
    claude: () => ({ usageBreakdown: { rows: [{ name: s(), pct: p() }], since: n(), checkedAt: n() }, scopedWeekly: [{ name: s(), pctUsed: p(), resetsAt: n() }] }),
    chatgpt: () => ({ modelUsage: { days: dagen(), units: s(), checkedAt: n() },
        modelUsageLog: { days: dagen(), hours: [{ t: "2026-12-30T10:00:00Z", models: { "model-a": n() } }], units: s(), source: c(), checkedAt: n() },
        modelUsageLimitRises: [{ from: n(), to: n(), week: p(), fiveHour: p() }] }),
    antigravity: () => ({ thirdParty: limieten() })
};
// What must never come out, in every object and for everybody.
function metGeheim(x) {
    if (Array.isArray(x)) return x.map(metGeheim);
    if (x === null || typeof x !== "object") return x;
    const uit = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === "models" ? v : metGeheim(v)]));
    return { ...uit, nieuwVeld: "GEHEIM", account: "GEHEIM", summary: "GEHEIM" };
}
function maakBeeld() {
    const ruw = {}, goed = {};
    for (const plek of PLEKKEN) {
        ruw[plek] = { label: `Chrome ${plek}`, lastSeen: 9e15, appVersion: "1.2.3", lastError: "GEHEIM", pcOnline: true, syncStatus: { ended: { nieuw: "GEHEIM" }, nieuweDienst: { plan: "GEHEIM" } } };
        goed[plek] = {};
        for (const dienst of DIENSTEN) {
            const veld = { ...DOOR(), ...EXTRA[dienst]?.() }, ended = n();
            goed[plek][dienst] = { veld, ended };
            const vuil = { ...metGeheim(veld), account: `${plek}.${dienst}@voorbeeld.test` };
            if (vuil.modelUsageLog) vuil.modelUsageLog.account = usageVan[plek] ?? "account9";
            ruw[plek].syncStatus[dienst] = vuil;
            ruw[plek].syncStatus.ended[dienst] = ended;
        }
    }
    ruw["meter-agy1"].meter = { dienst: "antigravity", fout: "login", voor: "chrome-a", nieuw: "GEHEIM" };
    return { ruw, goed };
}
const vanAccount = a => [a.profiel, ...(a.tegel ? [a.tegel] : [])].flatMap(plek => [a.dienst, ...(a.dienst === "chatgpt" ? ["codex"] : [])].map(dienst => [plek, dienst]));
const bladeren = x => x !== null && typeof x === "object" ? Object.values(x).flatMap(bladeren) : typeof x === "boolean" || /^2026-/.test(x) ? [] : [x];

test("elke persoon maal elk account maal elk veld", t => {
    const toegang = laad(map(t)), { ruw, goed } = maakBeeld();
    const voor = structuredClone(ruw);
    let gezien = 0, geweigerd = 0;
    for (const [persoon, accounts] of Object.entries(ZIET)) {
        const uit = toegang.status(persoon, ruw), waarden = new Set(bladeren(uit));
        assert.ok(!JSON.stringify(uit).includes("GEHEIM"), persoon);
        const mag = new Set(BASIS.accounts.filter(a => accounts.includes(a.id)).flatMap(vanAccount).map(x => x.join("/")));
        for (const a of BASIS.accounts) {
            assert.equal(toegang.ziet(persoon, a.id), accounts.includes(a.id), `${persoon} ${a.id}`);
            assert.equal(toegang.magInloggen(persoon, a.id), accounts.includes(a.id) && a.eigenaar === persoon, `login ${persoon} ${a.id}`);
        }
        for (const plek of PLEKKEN) for (const dienst of DIENSTEN) {
            const { veld, ended } = goed[plek][dienst], zichtbaar = mag.has(`${plek}/${dienst}`);
            const kreeg = uit[plek]?.syncStatus[dienst];
            for (const [naam, waarde] of Object.entries(veld)) {
                const log = naam === "modelUsageLog" && !usageVan[plek];
                // The admin gets the log with the account it names.
                const verwacht = naam === "modelUsageLog" && persoon === "anna" ? { ...waarde, account: usageVan[plek] } : waarde;
                if (zichtbaar && !log) { assert.deepEqual(kreeg[naam], verwacht, `${persoon} ${plek} ${dienst} ${naam}`); gezien++; }
                else {
                    assert.equal(kreeg?.[naam], undefined, `${persoon} ${plek} ${dienst} ${naam}`);
                    for (const w of bladeren(waarde)) assert.ok(!waarden.has(w), `${persoon} ${plek} ${dienst} ${naam}`);
                    geweigerd++;
                }
            }
            // The login name only for the owner of that account.
            const eigenaar = zichtbaar && BASIS.accounts.some(a => a.eigenaar === persoon && vanAccount(a).some(([p, d]) => p === plek && d === dienst));
            assert.equal(kreeg?.account, eigenaar ? `${plek}.${dienst}@voorbeeld.test` : undefined);
            if (!eigenaar) assert.ok(!waarden.has(`${plek}.${dienst}@voorbeeld.test`), `${persoon} ${plek} ${dienst}`);
            if (zichtbaar) assert.deepEqual(Object.keys(kreeg).sort(), [...Object.keys(veld), ...(eigenaar ? ["account"] : [])].sort());
            assert.equal(uit[plek]?.syncStatus.ended?.[dienst], zichtbaar ? ended : undefined);
        }
        for (const [plek, s] of Object.entries(uit)) assert.deepEqual([s.label === `Chrome ${plek}`, s.appVersion, s.pcOnline, s.lastSeen === 9e15], persoon === "anna" ? [true, "1.2.3", true, true] : [false, undefined, undefined, false]);
        assert.deepEqual(Object.keys(uit).sort(), [...new Set([...mag].map(x => x.split("/")[0]))].sort());
    }
    assert.ok(gezien > 200 && geweigerd > 2000, `${gezien} ${geweigerd}`);
    assert.deepEqual(ruw, voor);                          // the input stays as it was
});

test("naam, laatst gezien en meter komen alleen van zichtbare accounts", t => {
    const toegang = laad(map(t)), { ruw, goed } = maakBeeld();
    const bram = toegang.status("bram", ruw), anna = toegang.status("anna", ruw);
    assert.equal(bram["chrome-a"].label, "Anna");
    assert.equal(bram["chrome-a"].lastSeen, goed["chrome-a"].claude.veld.lastSynced);
    assert.deepEqual(Object.keys(bram["chrome-a"]).sort(), ["label", "lastSeen", "syncStatus"]);
    assert.deepEqual(anna["meter-agy1"].meter, { dienst: "antigravity", fout: "login", voor: "chrome-a" });
    ruw["meter-agy1"].meter = { dienst: "claude", fout: "x y", voor: "chrome-b" };
    assert.equal(toegang.status("anna", ruw)["meter-agy1"].meter, undefined);
    ruw["meter-agy1"].meter.dienst = "antigravity";
    assert.deepEqual(toegang.status("anna", ruw)["meter-agy1"].meter, { dienst: "antigravity", fout: null });
});

test("een verkeerde waarde in een toegestaan veld gaat niet mee", t => {
    const toegang = laad(map(t));
    const claude = { plan: "iemand@voorbeeld.test", pctRemaining: 101, pctRemainingWeekly: "50", lastSynced: -1, limitReached: "ja", source: { x: 1 },
        resetCredits: "veel", usageBreakdown: { rows: { a: 1 } }, scopedWeekly: [null, 4, { name: "a\u0000b", pctUsed: 5 }], resetWeekly: "x".repeat(81) };
    assert.deepEqual(toegang.status("bram", { "chrome-b": { syncStatus: { claude } } })["chrome-b"].syncStatus.claude, { usageBreakdown: {}, scopedWeekly: [{ pctUsed: 5 }] });
    const chatgpt = { modelUsage: { days: [{ date: "gisteren", models: JSON.parse('{"__proto__":1,"iemand@voorbeeld.test":2,"model-a":3,"model-b":"x"}') }] } };
    assert.deepEqual(toegang.status("bram", { "chrome-b": { syncStatus: { chatgpt } } })["chrome-b"].syncStatus.chatgpt, { modelUsage: { days: [{ models: { "model-a": 3 } }] } });
    for (const raar of [null, undefined, [], "x", { "chrome-b": null }, { "chrome-b": [] }, Object.create({ "chrome-b": { syncStatus: {} } })]) assert.deepEqual(toegang.status("bram", raar), {});
    assert.deepEqual(toegang.status("bram", { "chrome-b": { syncStatus: null } })["chrome-b"].syncStatus, {});
});

test("het pc-log gaat alleen mee als het zelf het goede account noemt", t => {
    const toegang = laad(map(t)), log = account => ({ "chrome-b": { syncStatus: { chatgpt: { modelUsageLog: { units: "tokens", account } } } } });
    const kreeg = account => toegang.status("bram", log(account))["chrome-b"].syncStatus.chatgpt.modelUsageLog;
    assert.deepEqual(kreeg("account2"), { units: "tokens" });
    for (const fout of ["account1", undefined, null, "Account2"]) assert.equal(kreeg(fout), undefined);
});

test("onbekende personen en onbekende accounts krijgen hetzelfde als verboden", t => {
    const toegang = laad(map(t)), { ruw } = maakBeeld();
    for (const wie of VREEMD) {
        assert.deepEqual(toegang.status(wie, ruw), {});
        assert.deepEqual(toegang.accounts(wie), []);
        assert.deepEqual(toegang.groepen(wie), []);
        assert.equal(toegang.isBeheerder(wie), false);
        for (const a of BASIS.accounts) assert.equal(toegang.ziet(wie, a.id) || toegang.magInloggen(wie, a.id), false);
    }
    for (const wat of [...VREEMD, "bestaat-niet", "a-gpt"]) for (const vraag of ["ziet", "magInloggen"]) assert.equal(toegang[vraag]("bram", wat), false);
});

test("lege groepen, een account in twee groepen en een account zonder groep", t => {
    const toegang = laad(map(t));
    for (const [persoon, ids] of Object.entries(ZIET)) assert.deepEqual(toegang.accounts(persoon).map(a => a.id), ids);   // each once
    assert.deepEqual(toegang.groepen("anna").map(g => g.id), ["werk", "samen"]);
    assert.deepEqual(toegang.groepen("bram").map(g => g.id), ["samen"]);
    assert.deepEqual(toegang.groepen("cleo"), [{ id: "leeg", naam: "Leeg", accounts: [] }]);
    for (const persoon of Object.keys(ZIET)) assert.equal(toegang.ziet(persoon, "los"), false);
    assert.equal(toegang.magInloggen("anna", "los"), false);
    // Out of one of the two groups: still visible for who is in the other one.
    toegang.wijzig(d => { d.groepen[1].accounts = ["b-claude", "b-gpt"]; });
    assert.deepEqual([toegang.ziet("anna", "a-claude"), toegang.ziet("bram", "a-claude")], [true, false]);
});

test("verbruik: alleen zekere accounts en vaste velden", t => {
    const toegang = laad(map(t)), cijfers = () => ({ dag: "2026-12-30", uur: "2026-12-30T10:00:00Z", model: "model-a", regels: n(), input: n(), output: n(),
        cache_lees: n(), cache_schrijf: n(), usd: n(), usd_bekend: n(), regels_zonder_prijs: n(), bron: "codex" });
    const geheim = { klus: "GEHEIM", sessie: "GEHEIM", titel: "GEHEIM", project: "GEHEIM", pc: "GEHEIM", nieuw: "GEHEIM" };
    const goed = { account1: cijfers(), account2: cijfers(), agy1: cijfers() };
    const rijen = [...Object.entries(goed).map(([account, r]) => ({ ...r, ...geheim, account })),
        ...[null, undefined, "", "account9", "a-gpt", "claude", "__proto__"].map(account => ({ ...cijfers(), ...geheim, account })), { ...cijfers(), ...geheim },
        { ...cijfers(), account: "account2", bron: "claude" }, null, 4];
    const verwacht = { anna: [["account1", "a-gpt"], ["account2", "b-gpt"], ["agy1", "a-agy"]], bram: [["account2", "b-gpt"]] };
    for (const wie of [...Object.keys(ZIET), ...VREEMD]) assert.deepEqual(toegang.verbruik(wie, rijen),
        (typeof wie === "string" && Object.hasOwn(verwacht, wie) ? verwacht[wie] : []).map(([usage, account]) => ({ account, ...goed[usage] })));
    for (const raar of [null, undefined, {}, "x"]) assert.deepEqual(toegang.verbruik("anna", raar), []);
});

// ---------------------------------------------------------------------------
// The file

function dicht(toegang, waarom) {
    assert.ok(toegang, waarom);                            // never null: that would mean off
    assert.equal(toegang.open(), false, waarom);
    const { ruw } = maakBeeld();
    for (const persoon of Object.keys(ZIET)) {
        assert.deepEqual([toegang.status(persoon, ruw), toegang.accounts(persoon), toegang.groepen(persoon), toegang.verbruik(persoon, [{ account: "account1" }])], [{}, [], [], []], waarom);
        assert.equal(toegang.isBeheerder(persoon), false, waarom);
        for (const a of BASIS.accounts) assert.equal(toegang.ziet(persoon, a.id) || toegang.magInloggen(persoon, a.id), false, waarom);
    }
    assert.throws(() => toegang.wijzig(() => {}), waarom);
}

test("de schakelaar: uit is null, een onduidelijke stand is dicht", t => {
    const dir = map(t);
    for (const config of [{}, { toegang: false }]) assert.equal(laad(dir, config), null);
    assert.equal(laad(dir).open(), true);
    for (const stand of ["true", "false", 1, 0, null, {}, []]) dicht(laad(dir, { toegang: stand }), JSON.stringify(stand));
});

test("ontbrekend of kapot bestand: alles dicht", t => {
    dicht(laad(map(t, null)), "ontbreekt");
    const dir = map(t), goed = lees(dir), regels = [];
    for (const inhoud of ["", "{", "null", "[]", "{}", "GEHEIM", fs.readFileSync(pad(dir), "utf8").slice(0, -3)]) { zet(dir, inhoud); dicht(laad(dir, AAN, r => regels.push(r)), inhoud); }
    assert.ok(regels.length && !regels.join().includes("GEHEIM"));
    const fouten = {
        versie: d => { d.v = 2; }, nummer: d => { d.nummer = "1"; }, nul: d => { d.nummer = 0; }, extra: d => { d.nieuw = 1; },
        "geen groepen": d => { delete d.groepen; }, "personen geen lijst": d => { d.personen = {}; },
        "onbekende beheerder": d => { d.beheerder = "x"; }, "geen beheerder": d => { delete d.beheerder; },
        "persoon dubbel": d => { d.personen.push(d.personen[0]); }, "groep dubbel": d => { d.groepen.push(d.groepen[0]); }, "account dubbel": d => { d.accounts.push(d.accounts[0]); },
        "id met hoofdletter": d => { d.personen[3].id = "Dirk"; }, "lege naam": d => { d.personen[0].naam = " "; },
        "onbekend lid": d => { d.groepen[0].leden.push("x"); }, "lid dubbel": d => { d.groepen[0].leden.push("anna"); }, "onbekend account": d => { d.groepen[0].accounts.push("x"); },
        "onbekende eigenaar": d => { d.accounts[0].eigenaar = "x"; }, "onbekende dienst": d => { d.accounts[0].dienst = "nieuw"; }, "codex los": d => { d.accounts[6].dienst = "codex"; },
        "plek dubbel": d => { d.accounts[4].profiel = "chrome-a"; }, "tegel dubbel": d => { d.accounts[3].dienst = "antigravity"; d.accounts[3].profiel = "meter-agy1"; },
        "usage dubbel": d => { d.accounts[5].usage = "account1"; }, "extra accountveld": d => { d.accounts[0].mail = "x"; }, "raar profiel": d => { d.accounts[0].profiel = "__proto__"; }
    };
    for (const [naam, maak] of Object.entries(fouten)) { const d = structuredClone(goed); maak(d); zet(dir, d); dicht(laad(dir), naam); }
    zet(dir, goed);
    assert.equal(laad(dir).open(), true);
});

test("een bestand dat later verdwijnt of kapot gaat, sluit bij herladen en opent weer na herstel", t => {
    const dir = map(t), toegang = laad(dir), goed = lees(dir);
    fs.rmSync(pad(dir)); assert.equal(toegang.herlaad(), false); dicht(toegang, "weg");
    zet(dir, "{"); assert.equal(toegang.herlaad(), false); dicht(toegang, "kapot");
    zet(dir, goed); assert.equal(toegang.herlaad(), true); assert.equal(toegang.ziet("bram", "b-gpt"), true);
});

test("een teruggezet bestand brengt geen verwijderd lid terug", t => {
    const dir = map(t), toegang = laad(dir), oud = lees(dir), oudMerk = lees(dir, "toegang-nummer.json");
    toegang.wijzig(d => { d.groepen[1].leden = ["anna"]; });
    assert.deepEqual([lees(dir).nummer, lees(dir, "toegang-nummer.json").nummer, toegang.ziet("bram", "b-gpt")], [2, 2, false]);
    zet(dir, oud);
    dicht(laad(dir), "na herstart");
    zet(dir, oudMerk, "toegang-nummer.json");              // both put back: the running server still knows
    assert.equal(toegang.herlaad(), false); dicht(toegang, "terwijl hij draait");
});

test("zonder leesbaar hoogste nummer blijft alles dicht", t => {
    const dir = map(t);
    for (const merk of ["", "{}", '{"nummer":"1"}', '{"nummer":-1}', '{"nummer":1,"x":1}']) { zet(dir, merk, "toegang-nummer.json"); dicht(laad(dir), merk); }
    fs.rmSync(pad(dir, "toegang-nummer.json")); dicht(laad(dir), "weg");
});

test("een hoger nummer telt meteen als het hoogste", t => {
    const dir = map(t), d = lees(dir);
    zet(dir, { ...d, nummer: 7 }); assert.equal(laad(dir).open(), true);
    assert.equal(lees(dir, "toegang-nummer.json").nummer, 7);
    zet(dir, { ...d, nummer: 6 }); dicht(laad(dir), "6 na 7");
});

test("kan het hoogste nummer niet op schijf, dan blijft het dicht", t => {
    const dir = map(t), toegang = laad(dir), echt = fs.renameSync;
    t.mock.method(fs, "renameSync", (van, naar) => { if (naar.endsWith("toegang-nummer.json")) throw Object.assign(new Error("vol"), { code: "ENOSPC" }); return echt(van, naar); });
    assert.throws(() => toegang.wijzig(d => { d.groepen[1].leden = ["anna"]; }));
    dicht(toegang, "vol");
    t.mock.restoreAll();
    assert.equal(toegang.herlaad(), true);
    assert.equal(toegang.ziet("bram", "b-gpt"), false);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["toegang-nummer.json", "toegang.json"]);
});

test("een foute wijziging verandert niets", t => {
    const dir = map(t), toegang = laad(dir), voor = fs.readFileSync(pad(dir), "utf8");
    for (const fout of [d => { d.personen.shift(); }, d => { d.beheerder = "weg"; }, d => { d.groepen[0].leden.push("x"); }, () => { throw new Error("stop"); }]) assert.throws(() => toegang.wijzig(fout));
    assert.equal(fs.readFileSync(pad(dir), "utf8"), voor);
    assert.equal(toegang.ziet("bram", "b-gpt"), true);
    toegang.wijzig(d => { d.nummer = 1; d.groepen[2].accounts = ["d-zai"]; });     // the number is not up to the caller
    assert.equal(lees(dir).nummer, 2);
    assert.equal(toegang.ziet("cleo", "d-zai"), true);
});

test("een wijziging met async geeft een fout en verandert niets", t => {
    const dir = map(t), toegang = laad(dir), voor = fs.readFileSync(pad(dir), "utf8");
    assert.throws(() => toegang.wijzig(async d => { d.groepen[1].leden = ["anna"]; }), /async/);
    assert.equal(fs.readFileSync(pad(dir), "utf8"), voor);
    assert.equal(toegang.ziet("bram", "b-gpt"), true);
});

test("plekken, eigenaar en archief per plek", t => {
    const toegang = laad(map(t));
    assert.deepEqual(toegang.personen(), ["anna", "bram", "cleo", "dirk"]);
    assert.deepEqual([toegang.plekken("anna"), toegang.plekken("bram"), toegang.plekken("cleo"), toegang.plekken("x")], [["chrome-a", "meter-agy1", "chrome-b"], ["chrome-a", "chrome-b"], [], []]);
    assert.deepEqual([["anna", "meter-agy1", "antigravity"], ["anna", "meter-agy1", "claude"], ["bram", "chrome-b", "chatgpt"], ["anna", "chrome-b", "chatgpt"], ["bram", "chrome-a", "claude"], ["dirk", "chrome-d", "zai"]].map(a => toegang.isEigenaarVan(...a)),
        [true, false, true, false, false, false]);
    // Only the owner of everything in that Chrome, and the admin where he sees everything.
    assert.deepEqual(["anna", "bram", "cleo"].map(p => ["chrome-a", "chrome-b", "chrome-d", "chrome-x"].filter(c => toegang.magArchief(p, c))), [["chrome-a", "chrome-b"], ["chrome-b"], []]);
});

test("wat eruit komt, verandert de regels niet", t => {
    const toegang = laad(map(t));
    toegang.groepen("bram")[0].accounts.push("a-gpt");
    toegang.accounts("bram")[0].id = "a-gpt";
    assert.equal(toegang.ziet("bram", "a-gpt"), false);
});

test("aanmaken gaat nooit over een bestaand bestand en telt na verlies door", t => {
    const dir = map(t);
    assert.throws(() => maakToegang(dir, BASIS), /bestaat al/);
    laad(dir).wijzig(() => {});
    fs.rmSync(pad(dir));
    maakToegang(dir, BASIS);
    assert.equal(lees(dir).nummer, 3);
    assert.equal(laad(dir).open(), true);
    if (process.platform !== "win32") for (const naam of ["toegang.json", "toegang-nummer.json"]) assert.equal(fs.statSync(pad(dir, naam)).mode & 0o777, 0o600);
});
