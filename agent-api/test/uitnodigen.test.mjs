// node --test agent-api/test/uitnodigen.test.mjs
// Inviting, devices, own accounts, removing and a new key (uitnodigen.mjs, personen.mjs), in the whole service. Made-up names.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { nieuwId } from "../inlog-geheim.mjs";
import { createKluis } from "../kluis.mjs";
import { beide, dienst, lang, slaap, tot, waarden } from "./nep-dienst.mjs";

const { subtle } = webcrypto, b64 = x => Buffer.from(x).toString("base64url");
const config = f => JSON.parse(fs.readFileSync(f.pad("config.json"), "utf8")), regels = f => JSON.parse(fs.readFileSync(f.pad("toegang.json"), "utf8"));
const resten = f => fs.readdirSync(f.pad("personen")).filter(n => n.endsWith(".oud"));

// The old address counts as empty: that is for a later part, here only the answer of the database matters.
function oudLeeg(f) { const { lees } = f.d; f.d.lees = pad => pad === "profiles/oud" ? null : lees(pad); }
async function klaar(t, { dicht = true } = {}) {
    const f = await dienst(t);
    f.extra = { oude_adres_dicht: true };
    if (dicht) oudLeeg(f);
    await f.start();
    return Object.assign(f, await beide(f));
}
// What a screen asks about the access, and the answer: null, or the code of the error.
async function vraag(p, doe, rest = {}, id = nieuwId()) {
    p.vraag({ toegang: { id, op: Date.now(), doe, ...rest } });
    return (await tot(() => p.meta()?.toegangAntwoord?.[id], doe)).fout;
}
const codes = p => p.meta().toegang.uitnodigingen;
async function nodigUit(f, naam = "Cleo") {
    assert.equal(await vraag(f.anna, "uitnodigen", { naam, groep: "samen" }), null);
    return tot(() => codes(f.anna).find(u => u.naam === naam), "code");
}
// The side of a new device, with the encryption of a browser.
async function toestel(f, tekst, naam = "telefoon-0001") {
    const [code, vinger] = tekst.split("."), kluis = createKluis(code), basis = `profiles/${kluis.adres}`, paar = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const s = { naam, code: tekst, kluis, basis, pub: b64(await subtle.exportKey("raw", paar.publicKey)),
        zie: () => { const m = f.d.lees(`${basis}/server/meta`); return m && kluis.open("server/meta", "server", m); },
        vraag: (x = {}) => f.d.zet(`${basis}/verzoek/${naam}`, kluis.sluit(`verzoek/${naam}`, naam, Date.now(), { pub: s.pub, ...x })),
        // null: not for this device, or not from the server of the link.
        async open(a = s.zie()) {
            if (a?.stand !== "gebruikt" || (vinger && createHash("sha256").update(a.server, "base64url").digest("base64url").slice(0, 22) !== vinger)) return null;
            const geheim = await subtle.deriveBits({ name: "ECDH", public: await subtle.importKey("raw", Buffer.from(a.server, "base64url"), { name: "ECDH", namedCurve: "P-256" }, false, []) }, paar.privateKey, 256);
            const slot = await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: Buffer.from(`usage-uitnodiging-v1|${kluis.adres}|${a.voor}|${a.server}`) }, await subtle.importKey("raw", geheim, "HKDF", false, ["deriveBits"]), 256);
            return createKluis(b64(slot)).open("sleutel", "server", a.sleutel);
        },
        sleutel: () => tot(() => s.open(), "sleutel") };
    return s;
}

test("uitnodigen kan pas als het oude adres echt dicht is", lang, async t => {
    const f = await dienst(t), { lees } = f.d;
    await f.start();
    const { anna } = await beide(f);
    oudLeeg(f);
    assert.deepEqual([await vraag(anna, "uitnodigen", { naam: "Cleo", groep: "samen" }), anna.meta().toegang.uitnodigen], ["oud-adres", false], "empty, but no setting");
    f.d.lees = lees;
    f.extra = { oude_adres_dicht: true };
    await f.herstart();
    assert.equal(await vraag(anna, "sleutel", { persoon: "bram" }), "oud-adres", "also gives a link to somebody else");
    assert.equal(await vraag(anna, "uitnodigen", { naam: "Cleo", groep: "samen" }), "oud-adres", "the setting, but the old address still has something");
    oudLeeg(f);
    const u = await nodigUit(Object.assign(f, { anna }));
    // Open again before it is used: nobody gets in.
    f.d.lees = (lees => pad => pad === "profiles/oud" ? { meta: 1 } : lees(pad))(f.d.lees);
    const s = await toestel(f, u.code);
    s.vraag(); await slaap(300);
    assert.deepEqual([s.zie().stand, regels(f).personen.length], ["open", 2]);
});

test("een nieuwe persoon zonder herstart, terwijl een ander inlogt", lang, async t => {
    const f = await klaar(t), { anna, bram } = f, gestopt = f.gestopt;
    f.wie = "bram@example.invalid";
    const login = await bram.login({ account: "codex-bram" }), draai = f.draai;
    const u = await nodigUit(f);
    assert.ok(Math.abs(u.tot - Date.now() - 24 * 3600000) < 60000);
    assert.ok(!JSON.stringify(bram.alles()).includes(u.code.slice(0, 43)) && !JSON.stringify(bram.meta()).includes("Cleo"), "only who made it sees it");
    const s = await toestel(f, u.code);
    await tot(() => s.zie(), "uitnodiging");
    assert.deepEqual([s.zie().stand, s.zie().naam, s.zie().groep], ["open", "Cleo", "Samen"]);
    // What the request says about person and group does not count.
    s.vraag({ persoon: "anna", groep: "werk", naam: "Anna", soort: "toestel" });
    const { sleutel, persoon } = await s.sleutel(), cleo = f.persoon(persoon);
    assert.equal(sleutel, f.sleutel(persoon));
    await tot(() => cleo.meta()?.toegang && cleo.namen().length === 4, "eigen adres");
    assert.deepEqual([cleo.meta().toegang.ik, cleo.meta().toegang.groepen.map(g => g.id), cleo.meta().toegang.personen], [{ id: persoon, naam: "Cleo", beheerder: false }, ["samen"], undefined]);
    for (const [, x] of cleo.alles()) for (const w of waarden(x)) assert.ok(!f.c.g.is(w), String(w));
    await tot(() => anna.meta().toegang.personen.some(p => p.id === persoon && p.groepen[0] === "samen"), "Anna sees who came");
    // The login of Bram was never touched.
    assert.deepEqual([f.gestopt, (await login.lees()).stap], [gestopt, "inloggen"]);
    draai();
    await login.stap("gelukt");
    // Received: code and address are gone.
    s.vraag({ klaar: true });
    await tot(() => !f.d.lees(s.basis) && !regels(f).uitnodigingen.length && !resten(f).length, "opgeruimd");
    // A second device, by herself, and the key works there.
    assert.equal(await vraag(cleo, "toestel"), null);
    const c2 = await tot(() => codes(cleo)[0], "code"), twee = await toestel(f, c2.code, "laptop-00002");
    assert.ok(c2.tot - Date.now() <= 10 * 60000);
    twee.vraag();
    assert.equal((await twee.sleutel()).sleutel, sleutel);
    // The same after a restart.
    await f.herstart();
    cleo.vraag({ toestel: { label: "Telefoon" } });
    await tot(() => Object.values(cleo.meta().clients ?? {})[0]?.label === "Telefoon", "na herstart");
    assert.equal(f.sleutel(persoon), sleutel);
    for (const geheim of [sleutel, cleo.kluis.adres, u.code.slice(0, 43), s.kluis.adres]) assert.ok(!f.log.join("\n").includes(geheim));
});

test("een code werkt een keer: dubbel, tegelijk, herhaald, verlopen en ingetrokken", lang, async t => {
    const f = await klaar(t), { anna } = f, u = await nodigUit(f);
    const a = await toestel(f, u.code, "toestel-000a"), b = await toestel(f, u.code, "toestel-000b");
    a.vraag(); b.vraag();
    await tot(() => a.zie()?.stand === "gebruikt", "gebruikt");
    await slaap(200);
    const [van, leeg] = a.zie().voor === a.pub ? [a, b] : [b, a];
    assert.deepEqual([await leeg.open(), !!await van.open(), regels(f).personen.length], [null, true, 3]);
    // Later, or the caught request again under another name or with another key: the winner stays.
    const gevangen = f.d.lees(`${van.basis}/verzoek/${van.naam}`);
    leeg.vraag({ klaar: true }); await slaap(100); f.d.zet(`${van.basis}/verzoek/${leeg.naam}`, gevangen);
    f.d.zet(`${van.basis}/verzoek/${van.naam}`, van.kluis.sluit(`verzoek/${van.naam}`, van.naam, Date.now(), { pub: leeg.pub }));
    await slaap(300);
    assert.deepEqual([van.zie().voor, regels(f).personen.length], [van.pub, 3]);
    // The same device again, also with the very same message: the same key.
    const n = f.d.lees(`${van.basis}/server/meta`).n;
    f.d.zet(`${van.basis}/verzoek/${van.naam}`, gevangen);
    await tot(() => f.d.lees(`${van.basis}/server/meta`).n > n, "nog eens");
    assert.ok(await van.open());
    // Gone: nothing comes back with an old message.
    van.vraag({ klaar: true });
    await tot(() => !f.d.lees(van.basis), "weg");
    f.d.zet(`${van.basis}/verzoek/${van.naam}`, gevangen); await slaap(200);
    assert.deepEqual([van.zie(), regels(f).personen.length], [null, 3]);

    // Too late, by the clock of the server, also when nothing was cleaned yet; and after a restart it is cleaned.
    const laat = await nodigUit(f, "Laat"), c = await toestel(f, laat.code);
    f.toegang().wijzig(d => { d.uitnodigingen[0].tot = Date.now() - 1; });
    c.vraag(); await slaap(300);
    assert.deepEqual([await c.open(), regels(f).personen.length], [null, 3]);
    await f.herstart();
    await tot(() => !f.d.lees(`${c.basis}/server`) && !regels(f).uitnodigingen.length, "verlopen");
    // By itself, at its end, without any message. Rules broken at that moment: nothing stops, and it goes at the next start.
    const goed = async naam => { const u = await nodigUit(f, naam), x = await toestel(f, u.code); await f.lopend.stop(); f.toegang().wijzig(d => { d.uitnodigingen[0].tot = Date.now() + 1500; }); await f.start(); await tot(() => x.zie(), "open"); return x; };
    const kort = await goed("Kort");
    await tot(() => !f.d.lees(`${kort.basis}/server`) && !regels(f).uitnodigingen.length, "vanzelf");
    const stuk = await goed("Stuk"), tekst = fs.readFileSync(f.pad("toegang.json"), "utf8");
    fs.writeFileSync(f.pad("toegang.json"), "{"); await slaap(1700);
    fs.writeFileSync(f.pad("toegang.json"), tekst); await f.herstart();
    await tot(() => !f.d.lees(`${stuk.basis}/server`) && !regels(f).uitnodigingen.length, "na de start");
    // Withdrawn.
    const fout = await nodigUit(f, "Fout"), d = await toestel(f, fout.code);
    assert.equal(await vraag(anna, "intrekken", { uitnodiging: fout.id }), null);
    d.vraag(); await slaap(200);
    assert.deepEqual([d.zie(), codes(anna), regels(f).personen.length], [null, [], 3]);
});

test("afluisteren: wie de code en alle berichten heeft, krijgt de sleutel niet en kan de server niet nadoen", lang, async t => {
    const f = await klaar(t), u = await nodigUit(f), s = await toestel(f, u.code), dief = await toestel(f, u.code, "dief-000001");
    s.vraag();
    const { sleutel } = await s.sleutel(), alles = f.d.puts.filter(x => x.pad.startsWith(s.basis) && x.inhoud).map(x => s.kluis.open("server/meta", "server", x.inhoud));
    assert.ok(alles.length >= 2 && alles.every(Boolean));
    for (const a of alles) { assert.ok(!JSON.stringify(a).includes(sleutel)); assert.ok(!await dief.open(a).catch(() => null)); }
    assert.ok(!JSON.stringify(f.d.puts).includes(sleutel));
    // An answer that the thief makes: the fingerprint in the link is of another key.
    const eigen = await toestel(f, u.code, "dief-000002"), vals = { ...s.zie(), server: eigen.pub };
    assert.equal(await s.open(vals), null);
    // A key that is not on the curve, or no key: nothing happens.
    const v = await nodigUit(f, "Vals"), x = await toestel(f, v.code);
    for (const pub of [b64(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)])), "x", 5, null]) x.vraag({ pub });
    await slaap(200);
    assert.equal(x.zie().stand, "open");
});

test("herstart halverwege: alleen hetzelfde toestel krijgt zijn antwoord, en een oude kopie brengt niets terug", lang, async t => {
    const f = await klaar(t), u = await nodigUit(f), s = await toestel(f, u.code), b = await toestel(f, u.code, "toestel-000b"), oud = fs.readFileSync(f.pad("toegang.json"));
    // Used is on disk; the database goes away before the answer, and then the service.
    const { zet } = f.d; f.d.zet = (pad, x) => { if (pad !== `${s.basis}/server/meta`) zet(pad, x); };
    s.vraag();
    await tot(() => regels(f).uitnodigingen[0].gebruikt, "op schijf");
    await f.lopend.stop(); f.d.zet = zet;
    const { persoon } = regels(f).uitnodigingen[0];
    fs.rmSync(f.pad("personen", `${persoon}.sleutel`), { force: true });       // also when it stopped before the key was made
    assert.equal(await s.open(), null);
    b.vraag();
    await f.start();
    assert.equal((await s.sleutel()).sleutel, f.sleutel(persoon));
    assert.deepEqual([await b.open().catch(() => null), regels(f).personen.length], [null, 3]);
    // The rules of before the use: refused, so the code is not new again.
    await f.lopend.stop();
    fs.writeFileSync(f.pad("toegang.json"), oud);
    await f.start(); b.vraag(); await slaap(400);
    assert.equal(regels(f).personen.length, 2);
    assert.equal(await b.open().catch(() => null), null);
});

test("wie geen beheerder is kan niet meer dan eigen dingen", lang, async t => {
    const f = await klaar(t), { anna, bram } = f, u = await nodigUit(f), voor = regels(f), sleutels = [f.sleutel("anna"), f.sleutel("bram")];
    for (const [doe, rest] of [["uitnodigen", { naam: "X", groep: "samen" }], ["uitnodigen", { naam: "X", groep: "werk" }], ["verwijderen", { persoon: "anna" }], ["verwijderen", { persoon: "bram" }], ["verwijderen", { persoon: "bestaat-niet" }],
        ["intrekken", { uitnodiging: u.id }], ["sleutel", { persoon: "anna" }], ["sleutel", {}], ["sleutel", { code: u.code.slice(0, 43), pub: "x" }]]) assert.equal(await vraag(bram, doe, rest), "onbekend", doe);
    // The admin cannot remove himself, and the form of the request is checked.
    for (const [doe, rest] of [["verwijderen", { persoon: "anna" }], ["verwijderen", {}], ["uitnodigen", { naam: "X", groep: "bestaat-niet" }], ["uitnodigen", { naam: 5, groep: "samen" }]]) assert.equal(await vraag(anna, doe, rest), "onbekend", doe);
    assert.equal(await vraag(anna, "uitnodigen", { naam: "x@example.invalid", groep: "samen" }), "opslag");
    bram.vraag({ toegang: { id: nieuwId(), op: Date.now(), doe: "constructor" } }); bram.vraag({ toegang: { id: nieuwId(), op: Date.now() - 3600000, doe: "toestel" } }); await slaap(200);
    assert.deepEqual([regels(f), [f.sleutel("anna"), f.sleutel("bram")]], [voor, sleutels]);
    // One id counts once, also when the screen sends it again and after a restart.
    const id = nieuwId();
    await vraag(bram, "toestel", {}, id); await vraag(bram, "toestel", {}, id); await f.herstart(); await vraag(bram, "toestel", {}, id); await slaap(200);
    assert.equal(codes(bram).length, 1);
    assert.ok(!JSON.stringify(anna.meta()).includes(codes(bram)[0].code));
    const eerste = codes(bram)[0].id;
    await vraag(bram, "toestel");
    await tot(() => codes(bram).length === 1 && codes(bram)[0].id !== eerste, "a next code replaces it");
    // The text to paste for the first device of the admin; for nobody else.
    const link = execFileSync(process.execPath, [fileURLToPath(new URL("../inlog-geheim.mjs", import.meta.url)), "--beheerder"], { encoding: "utf8", env: { ...process.env, USAGE_API_CONFIG: f.pad("config.json") } });
    assert.equal(link.trim(), `usage-login:#lk=${f.sleutel("anna")}`);
});

test("zelf een account toevoegen: de server bepaalt id, eigenaar en groep", lang, async t => {
    const f = await klaar(t), { anna, bram } = f;
    f.wie = "nieuw@example.invalid";
    const a = await bram.login({ soort: "codex", naam: "geheim", account_hash: "x", eigenaar: "anna" });
    f.draai(); await a.stap("gelukt");
    const nieuw = regels(f).accounts.at(-1);
    assert.match(nieuw.id, /^codex-[0-9a-f]{12}$/);
    assert.deepEqual([nieuw.eigenaar, nieuw.naam, nieuw.profiel, regels(f).groepen.map(g => g.accounts.includes(nieuw.id))], ["bram", "Bram 2", `meter-${nieuw.id}`, [false, true]]);
    assert.ok(config(f).meters.some(m => m.account === nieuw.id && m.account_hash));
    await tot(() => anna.namen().includes(nieuw.profiel) && bram.namen().includes(nieuw.profiel), "tegel");
    await tot(async () => (await bram.logins()).some(l => l.account === nieuw.id), "zelf opnieuw inloggen");
    assert.ok(!(await anna.logins()).some(l => l.account === nieuw.id));
    // The same login once more, or one that is hidden.
    for (const wie of [f.wie, "geheim@example.invalid"]) { f.wie = wie; const b = await bram.login({ soort: "codex" }); f.draai(); assert.equal((await b.stap("gelukt", "fout")).fout, "onbekend"); }
    // Who is in more groups says which one; never one of somebody else.
    for (const groep of [undefined, "bestaat-niet", ["samen"]]) assert.equal((await anna.login({ soort: "codex", groep })).eerste.fout, "onbekend");
    f.wie = "werk@example.invalid";
    const c = await anna.login({ soort: "codex", groep: "werk" }); f.draai(); await c.stap("gelukt");
    const werk = regels(f).accounts.at(-1);
    assert.deepEqual([werk.eigenaar, regels(f).groepen.map(g => g.accounts.includes(werk.id))], ["anna", [true, false]]);
    await tot(() => anna.namen().includes(werk.profiel), "tegel");
    assert.ok(!JSON.stringify(bram.alles()).includes(werk.id));
    // Out of the group while it runs: not stored, in neither file.
    const stand = () => [regels(f).accounts.length, config(f).meters.length], voor = stand();
    f.wie = "laat@example.invalid";
    const d = await bram.login({ soort: "codex" });
    f.toegang().wijzig(x => { x.groepen[1].leden = ["anna"]; });
    f.draai(); assert.equal((await d.stap("gelukt", "fout")).fout, "onbekend");
    assert.deepEqual(stand(), voor);
    f.toegang().wijzig(x => { x.groepen[1].leden = ["anna", "bram"]; });
    // config.json cannot be written: the rule goes back too.
    const e = await bram.login({ soort: "codex" });
    fs.mkdirSync(f.pad("config.json.deel"));
    f.draai(); assert.equal((await e.stap("gelukt", "fout")).fout, "opslag");
    fs.rmdirSync(f.pad("config.json.deel"));
    assert.deepEqual(stand(), voor);
    // Stopped between the two: only the rule is there, and it goes at the start.
    await f.lopend.stop();
    f.config.meters = config(f).meters;
    f.toegang().wijzig(x => { x.accounts.push({ id: "codex-0123456789ab", naam: "Half", eigenaar: "bram", profiel: "meter-codex-0123456789ab", dienst: "chatgpt" }); x.groepen[1].accounts.push("codex-0123456789ab"); });
    await f.start();
    assert.deepEqual(stand(), voor);
});

test("verwijderen: rechten, login, adres en dan de sleutel; de rest merkt niets", lang, async t => {
    const f = await klaar(t), { anna, bram } = f;
    await vraag(bram, "toestel");
    const s = await toestel(f, (await tot(() => codes(bram)[0], "code")).code);
    f.wie = "geheim@example.invalid";
    const vanAnna = await anna.login({ account: "codex-geheim" }), draai = f.draai;
    f.wie = "bram@example.invalid";
    await bram.login({ account: "codex-bram" });
    const gestopt = f.gestopt, adres = `profiles/${bram.kluis.adres}`;
    assert.equal(await vraag(anna, "verwijderen", { persoon: "bram" }), null);
    assert.deepEqual([f.d.lees(adres), f.d.lees(s.basis), fs.readdirSync(f.pad("personen")).filter(n => n.startsWith("bram") || n.endsWith(".oud"))], [null, null, []]);
    const r = regels(f);
    assert.deepEqual([r.personen.map(p => p.id), r.uitnodigingen, r.accounts.some(a => a.eigenaar === "bram"), JSON.stringify(r.groepen).includes("bram")], [["anna"], [], false, false]);
    assert.deepEqual([config(f).meters.find(m => m.account === "codex-bram").aan, f.gestopt], [false, gestopt]);
    const vooraf = f.gemeten.length;
    bram.vraag({ ververs: Date.now(), knop: true }); s.vraag(); f.seintje(); await slaap(400);
    assert.deepEqual([bram.meta(), s.zie(), f.gemeten.length], [null, null, vooraf]);
    f.wie = "geheim@example.invalid"; draai();
    await vanAnna.stap("gelukt");
});

test("verwijderen zonder netwerk: rechten meteen weg, het adres bij de volgende start", lang, async t => {
    const f = await klaar(t), { anna, bram } = f, adres = `profiles/${bram.kluis.adres}`;
    f.d.weiger = (pad, hoe) => hoe === "PUT" && pad === adres;
    anna.vraag({ toegang: { id: nieuwId(), op: Date.now(), doe: "verwijderen", persoon: "bram" } });
    await tot(() => resten(f).length, "sleutel bewaard");
    assert.ok(f.d.lees(adres) && !fs.existsSync(f.pad("personen", "bram.sleutel")) && regels(f).personen.length === 1);
    await f.lopend.stop(); f.d.weiger = null;
    await f.start();
    await tot(() => !f.d.lees(adres) && !resten(f).length, "leeg");
});

test("verwijderen, gestopt voor de meter uit was: die gaat uit bij de start", lang, async t => {
    const f = await klaar(t), { anna, bram } = f, uit = f.pad("personen", "bram.uit"), aan = () => config(f).meters.filter(m => m.aan).map(m => m.account);
    await vraag(bram, "toestel");
    const s = await toestel(f, (await tot(() => codes(bram)[0], "code")).code), alle = aan();
    f.d.weiger = (pad, hoe) => hoe === "PUT" && pad === s.basis;         // the removal waits here: the rules are written, the meter is still on
    anna.vraag({ toegang: { id: nieuwId(), op: Date.now(), doe: "verwijderen", persoon: "bram" } });
    await tot(() => regels(f).personen.length === 1, "regels");
    assert.deepEqual(aan(), alle);
    const bewaard = fs.readFileSync(uit);
    await f.lopend.stop(); f.d.weiger = null;
    await tot(() => !fs.existsSync(uit), "the rest of the removal, that a real stop would not do");
    fs.writeFileSync(uit, bewaard);
    await f.start();             // with the meter on again
    await tot(() => !fs.existsSync(uit), "na de start");
    assert.deepEqual(aan(), alle.filter(a => a !== "codex-bram"));
});

// A person asks a new key for himself, on a device that made the code.
async function nieuweSleutel(f, p, naam) {
    const code = b64(webcrypto.getRandomValues(new Uint8Array(32))), s = await toestel(f, code, naam);
    p.vraag({ toegang: { id: nieuwId(), op: Date.now(), doe: "sleutel", code, pub: s.pub } }, naam);
    return s;
}

test("sleutel van de beheerder vervangen: open codes die de oude sleutel liet lezen werken niet meer", lang, async t => {
    const f = await klaar(t), { anna } = f, u = await nodigUit(f);
    assert.equal(await vraag(anna, "sleutel", { persoon: "bram" }), null);
    const v = await tot(() => codes(anna).find(x => x.persoon === "bram"), "code"), dief = [await toestel(f, u.code, "dief-000001"), await toestel(f, v.code, "dief-000002")];
    await tot(() => dief.every(d => d.zie()?.stand === "open"), "open");
    const s = await nieuweSleutel(f, anna, "telefoon-0002");
    assert.equal((await s.sleutel()).sleutel, f.sleutel("anna"));
    for (const d of dief) d.vraag();
    await slaap(300);
    assert.deepEqual([dief.map(d => d.zie()), regels(f).personen.length, regels(f).uitnodigingen.length], [[null, null], 2, 1]);
});

test("toestel kwijt zonder klaar-melding: dat toestel krijgt de nieuwe sleutel niet", lang, async t => {
    const f = await klaar(t), { anna } = f, u = await nodigUit(f), s = await toestel(f, u.code);
    s.vraag();
    const { sleutel, persoon } = await s.sleutel();
    await tot(() => anna.meta().toegang.personen.some(p => p.id === persoon), "erbij");
    assert.equal(await vraag(anna, "sleutel", { persoon }), null);
    s.vraag(); await slaap(300);
    assert.ok(f.sleutel(persoon) !== sleutel);
    assert.equal(await s.open(), null);
    assert.ok(!regels(f).uitnodigingen.some(x => x.id === u.id));
});

test("twee keer een nieuwe sleutel met dezelfde oude: alleen de eerste telt", lang, async t => {
    const f = await klaar(t), { anna, bram } = f, u = await nodigUit(f), weg = (await toestel(f, u.code)).basis;
    f.d.weiger = (pad, hoe) => hoe === "PUT" && pad === weg;             // keeps the turn busy, so both wait behind it
    anna.vraag({ toegang: { id: nieuwId(), op: Date.now(), doe: "intrekken", uitnodiging: u.id } });
    await tot(() => !regels(f).uitnodigingen.length, "bezig");
    const s = await nieuweSleutel(f, bram, "telefoon-0003"), dief = await nieuweSleutel(f, bram, "dief-000003");
    await slaap(200);
    assert.equal(f.sleutel("bram"), bram.sleutel, "nobody had a turn yet");
    f.d.weiger = null;
    const { sleutel } = await s.sleutel();
    await tot(() => f.persoon("bram").meta()?.toegang, "nieuw adres"); await slaap(300);
    assert.deepEqual([f.sleutel("bram"), dief.zie()], [sleutel, null]);
});

test("toestel kwijt: een nieuwe sleutel, de oude geeft niets meer", lang, async t => {
    const f = await klaar(t), { anna, bram } = f, oud = bram.sleutel, adres = `profiles/${bram.kluis.adres}`;
    bram.vraag({ instellingen: { labels: { "pid-b|claude": "mijn" }, updatedAt: Date.now() }, toestel: { label: "Kwijt" } });
    await tot(() => bram.meta().dashboardConfig?.labels, "instelling");
    // By himself. The thief has the old key and reads the request, with the code in it.
    const code = b64(webcrypto.getRandomValues(new Uint8Array(32))), s = await toestel(f, code), dief = await toestel(f, code, "dief-000001"), server = bram.meta().toegang.server;
    bram.vraag({ toegang: { id: nieuwId(), op: Date.now(), doe: "sleutel", code, pub: s.pub } }, s.naam);
    const { sleutel } = await s.sleutel();
    assert.equal(s.zie().server, server, "the screen knew this key already");
    dief.vraag(); await slaap(200);
    assert.ok(!await dief.open().catch(() => null));
    assert.ok(sleutel !== oud && sleutel === f.sleutel("bram"));
    const nieuw = f.persoon("bram");
    await tot(() => nieuw.namen().length === 4 && nieuw.meta()?.toegang && !f.d.lees(adres) && !resten(f).length, "over");
    assert.deepEqual([nieuw.meta().dashboardConfig.labels, nieuw.meta().clients], [{ "pid-b|claude": "mijn" }, undefined]);
    const gestart = f.starts.length;
    bram.vraag({ ververs: Date.now(), toegang: { id: nieuwId(), op: Date.now(), doe: "toestel" } }); f.seintje(); await slaap(300);
    assert.deepEqual([bram.meta(), codes(nieuw), f.starts.length], [null, [], gestart]);
    // By the admin, for somebody without any device left. Codes of before do not count any more.
    await vraag(nieuw, "toestel");
    const eerder = await toestel(f, (await tot(() => codes(nieuw)[0], "code")).code, "toestel-oud1");
    assert.equal(await vraag(anna, "sleutel", { persoon: "bram" }), null);
    const c = await toestel(f, (await tot(() => codes(anna).find(u => u.persoon === "bram"), "code")).code), c2 = await toestel(f, c.code, "toestel-nog1");
    eerder.vraag(); c.vraag(); c2.vraag();
    await tot(() => c.zie()?.stand === "gebruikt", "gebruikt"); await slaap(200);
    // Two at the same moment: never an answer for both.
    const voor = f.d.puts.filter(p => p.pad === `${c.basis}/server/meta` && p.inhoud).map(p => c.kluis.open("server/meta", "server", p.inhoud)?.voor).filter(Boolean);
    assert.equal(new Set(voor).size, 1);
    assert.equal((await (voor[0] === c.pub ? c : c2).sleutel()).sleutel, f.sleutel("bram"));
    assert.ok(f.sleutel("bram") !== sleutel && !eerder.zie());
    // Stopped after the new key was made, before the old address was empty; and before the new key was there.
    await f.lopend.stop();
    fs.writeFileSync(f.pad("personen", "00.oud"), sleutel); fs.writeFileSync(f.pad("personen", "01.oud"), f.sleutel("bram"));
    f.d.zet(`profiles/${createKluis(sleutel).adres}/server/meta`, { x: 1 });
    await f.start();
    await tot(() => !f.d.lees(`profiles/${createKluis(sleutel).adres}`) && !resten(f).length, "opgeruimd");
    await slaap(300);
    assert.ok(f.persoon("bram").meta());
    // A damaged key: that person is off, the others and the service go on.
    await f.lopend.stop();
    fs.writeFileSync(f.pad("personen", "bram.sleutel"), "x");
    const n = f.d.lees(`profiles/${anna.kluis.adres}/server/meta`).n;
    await f.start();
    await tot(() => f.d.lees(`profiles/${anna.kluis.adres}/server/meta`).n > n, "anna");
});
