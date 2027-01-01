// node --test agent-api/test/kluis-app.test.mjs
// The browser side of the new address (lib/kluis.js) in a bare context, with the fixed examples of the server.
// What needs a real browser is in meetscripts/test-nieuw-adres.cjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { createKluis } from "../kluis.mjs";

const VOORBEELD = JSON.parse(fs.readFileSync(new URL("./kluis-voorbeelden.json", import.meta.url), "utf8")), kluis = createKluis(VOORBEELD.sleutel);
const bron = naam => fs.readFileSync(new URL(`../../lib/${naam}`, import.meta.url), "utf8");
// One tab. opslag: what the tabs of one device share.
function tab(opslag = {}, { klok = 0, fetch = async () => { throw new Error("offline"); } } = {}) {
    const koekjes = {};
    for (const [naam, fn] of Object.entries({ getItem: k => opslag[k] ?? null, setItem: (k, v) => { opslag[k] = String(v); }, removeItem: k => { delete opslag[k]; } })) Object.defineProperty(opslag, naam, { value: fn, configurable: true });
    class Date2 extends Date { static now() { return Date.now() + klok; } }
    const ctx = vm.createContext({ crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, atob, btoa, setTimeout, clearTimeout, AbortSignal, Date: Date2, fetch, navigator: {}, localStorage: opslag,
        location: { hash: "", pathname: "/", search: "" }, history: { replaceState() {} }, window: { addEventListener() {} }, document: { addEventListener() {}, getElementById: () => null },
        DB: { isExtension: false }, CookieStorage: { get: k => koekjes[k] ?? null, set: (k, v) => { koekjes[k] = v; }, remove: k => { delete koekjes[k]; } },
        FIREBASE_DB_URL: "https://db.invalid", APP_VERSION: "0.0.0", CS2_SCHEMA: 2, pwaDeviceId: () => "scherm-0001", pwaDeviceName: () => "", pwaDeviceLabel: () => "PC",
        placeMeterTiles: p => p, meterNumber: x => (typeof x === "number" ? x : null), meterTileShown: () => true });
    vm.runInContext(bron("inloggen.js") + "\n" + bron("kluis.js"), ctx);
    return { ctx, js: code => vm.runInContext(code, ctx), opslag };
}
const metSleutel = (o, opties) => { o.lt_inlog_sleutel ??= VOORBEELD.sleutel; o.lt_kluis_alleen ??= "1"; return tab(o, opties); };
const gewoon = x => JSON.parse(JSON.stringify(x));

test("the fixed examples open in the app, and the server opens what the app makes; anything moved or changed does not", async () => {
    const { ctx } = tab(), deur = await ctx.kluisDeur(VOORBEELD.sleutel);
    assert.ok(deur.url("server/meta").includes(`/profiles/${VOORBEELD.adres}/server/meta.json`));
    const ivs = new Set();
    for (const { tak, schrijver, inhoud, bericht } of VOORBEELD.berichten) {
        assert.deepEqual(gewoon(await deur.open(tak, schrijver, bericht)), inhoud);
        for (let i = 0; i < 50; i++) { const b = await deur.sluit(tak, schrijver, 7 + i, inhoud); ivs.add(b.iv); if (i < 2) assert.deepEqual(kluis.open(tak, schrijver, gewoon(b)), inhoud); }
        for (const [a, b, m] of [[`${tak}x`, schrijver, bericht], [tak, "ander-0001", bericht], [tak, "ander-0001", { ...bericht, s: "ander-0001" }], [tak, schrijver, { ...bericht, n: bericht.n + 1 }], [tak, schrijver, { ...bericht, v: 2 }],
            [tak, schrijver, { ...bericht, d: bericht.d.slice(0, 20) }], [tak, schrijver, { ...bericht, iv: "" }], [tak, schrijver, { ...bericht, n: "1" }], [tak, schrijver, null]]) assert.equal(await deur.open(a, b, m), null);
    }
    assert.equal(ivs.size, 50 * VOORBEELD.berichten.length, "no nonce twice");
    const groot = { logs: Array.from({ length: 9000 }, (_, i) => ({ id: `log-${i}`, tekst: "ë€ proef" })) };
    assert.deepEqual(kluis.open("archief/pid-a", "server", gewoon(await deur.sluit("archief/pid-a", "server", 5, groot))), groot);
});

test("lower numbers and false messages change nothing: not after a reload, not in another tab", async () => {
    const opslag = {}, een = metSleutel(opslag), twee = metSleutel(opslag), STATUS = "server/status/pid-a";
    const neem = (t, tak, n, inhoud) => t.ctx.kluisNeem(tak, kluis.sluit(tak, "server", n, inhoud));
    const ziet = async t => { await t.ctx.kluisBinnen(); return gewoon(t.js("kluisDoc()"))?.profiles["pid-a"]?.label; };
    await een.ctx.kluisBinnen(); await twee.ctx.kluisBinnen();
    await neem(een, "server/meta", 10, { profielen: ["pid-a"] }); await neem(een, STATUS, 10, { label: "tien" });
    assert.equal(await ziet(een), "tien");
    assert.equal(await neem(een, STATUS, 9, { label: "negen" }), false);
    assert.equal(await een.ctx.kluisNeem(STATUS, { ...kluis.sluit(STATUS, "server", 11, { label: "elf" }), n: 12 }), false, "altered");
    assert.equal(await een.ctx.kluisNeem(STATUS, kluis.sluit("server/status/pid-b", "server", 13, { label: "ander" })), false, "of another tile");
    assert.equal(await een.ctx.kluisNeem(STATUS, null), false);
    assert.equal(await ziet(een), "tien");
    assert.equal(await neem(twee, STATUS, 9, { label: "negen" }), false, "the other tab knows the number");
    assert.equal(await ziet(metSleutel(opslag)), "tien", "after a reload, before there is a connection");
    await neem(een, "server/status/pid-vreemd", 20, { label: "x" });
    assert.deepEqual(Object.keys(gewoon(een.js("kluisDoc()")).profiles), ["pid-a"], "only what the server lists");
    // Another key: nothing of the previous one.
    opslag.lt_inlog_sleutel = Buffer.alloc(32, 9).toString("base64url");
    assert.equal(await ziet(metSleutel(opslag)), undefined);
    assert.ok(!Object.keys(opslag).some(k => k.startsWith("lt_kluis:")));
});

test("the mark comes back from the cookie, goes only with Unpair, and the old pairing does not return", () => {
    const t = metSleutel({});
    t.js("CookieStorage.set('lt_sync_client_config', {}); localStorage.setItem('lt_sync_client_config', '{}'); kluisRuimOp()");
    assert.deepEqual([t.js("CookieStorage.get('lt_sync_client_config')"), t.opslag.lt_sync_client_config], [null, undefined]);
    for (const k of Object.keys(t.opslag)) delete t.opslag[k];
    assert.ok(t.js("kluisAlleen()"));
    assert.equal(t.opslag.lt_kluis_alleen, "1");
    t.js("kluisVergeet()");
    assert.deepEqual([t.js("kluisAlleen()"), Object.keys(t.opslag)], [false, []]);
    assert.equal(tab({ lt_kluis_alleen: "1" }).js("DB.isExtension = true; kluisAlleen()"), false, "not in the extension");
});

test("Unpair while a message is on its way leaves nothing behind", async () => {
    const t = metSleutel({}, { fetch: async () => ({ ok: true }) });
    await t.ctx.kluisBinnen();
    const onderweg = [t.ctx.kluisStuur({ ververs: 1 }), t.ctx.kluisStuur()].map(p => p.catch(() => {}));
    t.js("localStorage.removeItem('lt_inlog_sleutel'); kluisVergeet()");
    await Promise.all(onderweg);
    assert.deepEqual(Object.keys(t.opslag), []);
});

// The server as it treats a request: too far off means no answer about it.
const verstuurd = lijst => async (url, { body }) => { lijst.push(kluis.open("verzoek/scherm-0001", "scherm-0001", JSON.parse(body))); return { ok: true }; };
const meta = (t, n, inhoud) => t.ctx.kluisNeem("server/meta", kluis.sluit("server/meta", "server", n, { profielen: [], ...inhoud }));

test("settings go along until the server has them, and what it may have missed goes along for a short time", async () => {
    const uit = [], t = metSleutel({}, { fetch: verstuurd(uit) });
    await t.ctx.kluisBinnen(); await meta(t, Date.now(), {});
    await t.ctx.kluisStuur({ archief: { "pid-a": 5 } });
    t.js("kluisWijzig({ labels: { a: 'x' }, blocks: {}, providersOff: {}, vreemd: 1 })");
    while (uit.length < 2) await new Promise(r => setTimeout(r, 5));
    await t.ctx.kluisStuur({ ververs: 7 });
    assert.deepEqual(uit.map(u => [u.archief?.["pid-a"], u.instellingen?.labels.a, u.ververs, u.toestel.label]), [[5, undefined, undefined, "PC"], [5, "x", undefined, "PC"], [5, "x", 7, "PC"]]);
    assert.deepEqual(Object.keys(uit[1].instellingen).sort(), ["blocks", "labels", "providersOff", "updatedAt"]);
    const nummers = Number(t.opslag.lt_kluis_eigen);
    await meta(t, Date.now() + 5, { clients: { "scherm-0001": { lastSeen: Date.now() } }, dashboardConfig: uit[1].instellingen }); t.js("kluisBijMeta()");
    await t.ctx.kluisStuur();
    assert.deepEqual(Object.keys(uit[3]), ["toestel"]);
    assert.ok(Number(t.opslag.lt_kluis_eigen) > nummers);
    // No connection: the caller hears it, and nothing is written in another way.
    const weg = metSleutel({});
    await weg.ctx.kluisBinnen();
    await assert.rejects(weg.ctx.kluisStuur({ ververs: 1 }), /^Error: No connection$/);
});

for (const [naam, klok] of [["10 minutes ahead", 6e5], ["10 minutes behind", -6e5], ["3 days ahead", 3 * 864e5]]) test(`a clock that is ${naam}: settings and the refresh go again with the time of the server`, async () => {
    const uit = [], t = metSleutel({}, { klok, fetch: verstuurd(uit) }), dag = klok > 864e5;
    await t.ctx.kluisBinnen(); await meta(t, Date.now() - 36e5, {});
    t.js("kluisBewaar({ labels: { a: 'x' } })");
    await t.ctx.kluisStuur({ ververs: t.js("kluisNu()") });
    const nu = Date.now();
    await meta(t, nu, dag ? {} : { clients: { "scherm-0001": { lastSeen: nu } } });
    if (dag) t.ctx.kluisKlokVer(nu); else t.js("kluisBijMeta()");
    for (let i = 0; i < 200 && uit.length < 2; i++) await new Promise(r => setTimeout(r, 5));
    assert.equal(uit.length, 2, "once");
    for (const op of [uit[1].ververs, uit[1].instellingen.updatedAt, ...(dag ? [Number(t.opslag.lt_kluis_eigen)] : [])]) assert.ok(Math.abs(op - Date.now()) < 5000, String(op - Date.now()));
});

// S1: what is left of a server that was switched off, or was put back, is no reason to move over.
for (const [naam, klok] of [["right", 0], ["3 days ahead", 3 * 864e5], ["10 minutes behind", -6e5]]) test(`only an answer to the question of this moment counts, clock ${naam}`, async () => {
    const puts = [], stromen = [], nu = Date.now();
    const zegel = (n, vraag) => kluis.sluit("server/meta", "server", n, { clients: { "scherm-0001": { lastSeen: n, ...(vraag ? { vraag } : {}) } } });
    const t = tab({}, { klok, fetch: async (url, { body } = {}) => { if (body) puts.push(JSON.parse(body)); return { ok: true, status: 200, json: async () => zegel(nu - 1000) }; } });
    t.ctx.EventSource = class { static CLOSED = 2; constructor() { this.f = {}; stromen.push(this); } addEventListener(s, fn) { this.f[s] = fn; } close() { this.dicht = true; } };
    const stuur = (es, data) => es.f.put({ data: JSON.stringify({ path: "/", data }) }), even = () => new Promise(r => setTimeout(r, 30));
    const keer = async () => { const k = stromen.length; let uit = "wacht"; const p = t.ctx.kluisKijk(VOORBEELD.sleutel).then(t.ctx.kluisVraagServer).then(x => { uit = x; }); while (stromen.length === k) await even(); return { es: stromen[k], p, uit: () => uit, vraag: kluis.open("verzoek/scherm-0001", "scherm-0001", puts.at(-1)).toestel.vraag }; };
    const een = await keer();
    assert.match(een.vraag, /^[A-Za-z0-9_-]{22}$/);
    assert.ok(puts[0].n > nu - 1000 && puts[0].n < Date.now() + 864e5, "a number that the server takes");
    for (const oud of [null, zegel(nu - 1000), zegel(Date.now() + 5), zegel(Date.now() + 5, "x".repeat(22)), { ...zegel(Date.now() + 5, een.vraag), n: 1 }]) stuur(een.es, oud);
    await even(); assert.equal(een.uit(), "wacht");
    const antwoord = zegel(Date.now() + 9, een.vraag);
    stuur(een.es, antwoord); await een.p; assert.deepEqual([een.uit(), een.es.dicht], [true, true]);
    const twee = await keer();
    assert.ok(twee.vraag !== een.vraag && puts[1].n > puts[0].n);
    stuur(twee.es, antwoord); await even(); assert.equal(twee.uit(), "wacht", "the answer of an earlier time");
    twee.es.f.cancel(); await twee.p; assert.equal(twee.uit(), false);
});
