// node --test agent-api/test/inlog-app.test.mjs
// Made-up programs, accounts, links and codes only. The tests that start a login need Linux with a systemd user session.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, webcrypto } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createInlogApp, bewaarInConfig, laadInlogApp, metersUit } from "../inlog-app.mjs";
import { nieuwId, ontsleutel, versleutel } from "../inlog-geheim.mjs";
import { createLoginService } from "../inlog.mjs";
import { accountHash, createMeters } from "../meters.mjs";
import { decrypt, encrypt } from "../server.mjs";
import { CODE, LINK, NEP, PLAKCODE } from "./nep-inlog.mjs";

const linux = { skip: process.platform !== "linux" && "start echte systemd-eenheden; dat kan alleen op Linux", timeout: 60000 };
const KOPPEL = "LT-PROEF1";
const hier = path.dirname(fileURLToPath(import.meta.url));
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat, ms = 15000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("duurt te lang: " + wat); await slaap(25); } }

// The browser code in a bare context: both sides must read each other's messages.
function browser(sleutel) {
    const opslag = new Map([["lt_inlog_sleutel", sleutel]]);
    const ctx = vm.createContext({ crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, atob, btoa, setTimeout, clearTimeout,
        localStorage: { getItem: k => opslag.get(k) ?? null, setItem: (k, v) => opslag.set(k, v), removeItem: k => opslag.delete(k) },
        location: { hash: "", pathname: "/", search: "" }, history: { replaceState() {} }, window: { addEventListener() {} }, document: { addEventListener() {} } });
    vm.runInContext(fs.readFileSync(path.join(hier, "..", "..", "lib", "inloggen.js"), "utf8"), ctx);
    return { ctx, opslag };
}

test("encryption: app and server read each other; another key, direction, id or number does not open it", async () => {
    const sleutel = randomBytes(32).toString("base64url"), id = nieuwId(), { ctx } = browser(sleutel);
    const vraag = await ctx.inlogVersleutel(id, "app", 5, { type: "start" });
    assert.deepEqual(await ontsleutel(sleutel, id, "app", vraag), { type: "start" });
    const antwoord = await versleutel(sleutel, id, "server", 7, { link: LINK.codex });
    assert.equal((await ctx.inlogOntsleutel(id, "server", antwoord)).link, LINK.codex);
    assert.ok(!JSON.stringify(antwoord).includes("openai"));
    assert.equal(await ontsleutel(randomBytes(32).toString("base64url"), id, "app", vraag), null);
    assert.equal(await ontsleutel(sleutel, id, "server", vraag), null);
    assert.equal(await ontsleutel(sleutel, nieuwId(), "app", vraag), null);
    assert.equal(await ontsleutel(sleutel, id, "app", { ...vraag, n: 6 }), null);
    for (const kapot of [null, {}, { n: 1, iv: "", d: "" }, "x"]) assert.equal(await ontsleutel(sleutel, id, "app", kapot), null);
    assert.notEqual(vraag.iv, (await ctx.inlogVersleutel(id, "app", 5, { type: "start" })).iv);
});

test("app: the key is never taken from a web address, and only official links are shown", () => {
    const { ctx, opslag } = browser(null), sleutel = "A".repeat(43);
    const wacht = () => vm.runInContext("inlog.nieuweSleutel", ctx);
    for (const adres of ["https://x.invalid/?lk=", "https://x.invalid/index.html?key=a&bin=b#lk=", "#lk=", "https://x.invalid/#usage-login:#lk="]) {
        ctx.inlogNeemSleutel(adres + sleutel);
        assert.equal(wacht(), null, adres);
    }
    ctx.inlogNeemSleutel("usage-login:?key=a&bin=b#lk=" + sleutel);
    assert.deepEqual([wacht(), opslag.get("lt_inlog_sleutel")], [sleutel, null], "not stored before a yes");
    const ok = link => vm.runInContext(`INLOG_LINK_RE.test(${JSON.stringify(link)})`, ctx);
    assert.deepEqual([LINK.codex, LINK.antigravity, "javascript:alert(1)", "https://auth.openai.com.evil.invalid/", "http://auth.openai.com/"].map(ok), [true, true, false, false, false]);
});

test("login link: the plain command shows no key; --link gives the text to paste and never makes a key", t => {
    const map = fs.mkdtempSync(path.join(os.tmpdir(), "inloglink-"));
    t.after(() => fs.rmSync(map, { recursive: true, force: true }));
    const config = path.join(map, "config.json"), bestand = path.join(map, "inlog-sleutel");
    const draai = (...args) => spawnSync(process.execPath, [path.join(hier, "..", "inlog-geheim.mjs"), ...args], { encoding: "utf8", env: { ...process.env, HOME: map, USERPROFILE: map, USAGE_API_CONFIG: config } });
    const zet = inhoud => fs.writeFileSync(config, JSON.stringify(inhoud));
    fs.writeFileSync(path.join(map, "sync.json"), JSON.stringify({ pairingKey: "LT PROEF&1", binId: "proef", dbUrl: "https://x.invalid" }));
    zet({ inlog_app: {} });
    let r = draai("--link");
    assert.deepEqual([r.status, r.stdout, fs.existsSync(bestand)], [1, "", false]);
    r = draai();
    const sleutel = fs.readFileSync(bestand, "utf8");
    assert.equal(r.status, 0);
    assert.match(sleutel, /^[\w-]{43}$/);
    assert.ok(!(r.stdout + r.stderr).includes(sleutel));
    r = draai("--link");
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, `usage-login:?key=LT+PROEF%261&bin=proef&provider=firebase#lk=${sleutel}\n`, ""]);
    zet({});
    r = draai("--link");
    assert.deepEqual([r.status, r.stdout, r.stderr.includes(sleutel)], [1, "", false], "switched off");
});

test("app: every reason the server can give has its own short text", () => {
    const { ctx } = browser(null), bron = fs.readFileSync(path.join(hier, "..", "inlog-app.mjs"), "utf8");
    const codes = new Set(["verlopen", "geannuleerd", "apparaatcode", "code", "programma", "afgebroken", "verbinding", ...[...bron.matchAll(/mislukt\("([a-z]+)"\)/g)].map(m => m[1])]);
    for (const code of ["controle", "opslag", "account", "dubbel", "bezig"]) assert.ok(codes.has(code), code);
    const teksten = vm.runInContext("INLOG_FOUTEN", ctx);
    for (const code of codes) assert.ok(teksten[code] && teksten[code].split(/\s+/).length <= 8, `text for ${code}`);
    assert.equal(new Set(Object.values(teksten)).size, Object.keys(teksten).length);
});

test("settings: a broken or missing login key switches the feature off without details in the log", t => {
    const regels = [];
    t.mock.method(console, "error", r => regels.push(r));
    assert.equal(laadInlogApp({ config: { inlog_app: { profielen: os.tmpdir(), sleutel_bestand: "/bestaat/niet" } }, configPath: path.resolve("config.json"), meters: { bijRonde() {} } }), null);
    assert.deepEqual(regels, ["usage-api: inlog_app is niet goed ingesteld en staat uit"]);
});

let volgnr = 0;
async function opstelling(t, { meters: begin = [], gedrag = {}, instelling = {}, meta = {}, accounts = [] } = {}) {
    const dir = fs.mkdtempSync(path.join(os.homedir(), ".cache", "inlog-test-")), profielen = path.join(dir, "profielen"), programma = path.join(dir, "nep.cjs");
    const eenheid = `inlog-proef${process.pid}n${++volgnr}`;
    fs.mkdirSync(profielen);
    fs.writeFileSync(programma, NEP, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "log"), "");
    const zet = g => fs.writeFileSync(path.join(dir, "gedrag.json"), JSON.stringify({ wie: "nieuw@example.invalid", ...g }));
    zet(gedrag);
    // Existing accounts with a working login.
    const meters = begin.map(({ soort, naam, wie }) => {
        const profielmap = path.join(profielen, `${soort}-${naam}`);
        fs.mkdirSync(profielmap);
        fs.writeFileSync(path.join(profielmap, "login"), wie);
        return { account: `${soort}-${naam}`, naam, soort, programma, profielmap, account_hash: accountHash(wie), aan: true };
    });
    const configPath = path.join(dir, "config.json");
    fs.writeFileSync(configPath, JSON.stringify({ poort: 1, meters }));
    const config = () => JSON.parse(fs.readFileSync(configPath, "utf8"));

    // Fake Firebase: one meta node with ETag and a stream. weg = connection lost.
    const db = { meta: { schema: 2, dashboardConfig: { x: 1 }, ...meta }, nr: 0, weg: false, later: 0, geschreven: [] }, open = new Set();
    const server = http.createServer((req, res) => {
        if (db.weg) return req.socket.destroy();
        if (req.headers.accept === "text/event-stream") {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write("event: put\ndata: {}\n\n");
            open.add(res); req.on("close", () => open.delete(res)); return;
        }
        if (req.method === "GET") { res.writeHead(200, { etag: "e" + db.nr }); return res.end(JSON.stringify({ data: encrypt(JSON.stringify(db.meta), KOPPEL) })); }
        let b = ""; req.on("data", c => (b += c)).on("end", () => {
            if (req.headers["if-match"] !== "e" + db.nr) { res.writeHead(412); return res.end("{}"); }
            schrijf(JSON.parse(decrypt(JSON.parse(b).data, KOPPEL))); res.end("{}");
        });
    });
    const schrijf = nieuw => { db.meta = nieuw; db.nr++; db.geschreven.push(JSON.stringify(nieuw)); for (const r of open) r.write("event: put\ndata: {}\n\n"); };
    await new Promise(r => server.listen(0, "127.0.0.1", r));

    const sleutel = randomBytes(32).toString("base64url"), stand = [];
    const m = createMeters(meters, { inname: async () => ({}), meterstand: async () => ({ rijen: stand }) });
    const app = createInlogApp({ meters: m, sleutel, eenheid, accounts, clock: () => Date.now() + db.later,
        instelling: { profielen, programmas: { codex: programma, antigravity: programma }, ...instelling },
        gebruikt: path.join(dir, "gebruikt.json"), leesMeters: metersUit(configPath), bewaarMeter: (...a) => { if (db.schijfVol) throw new Error("ENOSPC"); return bewaarInConfig(configPath, ...a); } });
    const dienst = createLoginService({}, { dbUrl: `http://127.0.0.1:${server.address().port}`, binId: "b", pairingKey: KOPPEL }, { app, profielen: () => ({ profielen: [] }) });
    const stroom = dienst.startStream();
    t.after(async () => {
        stroom.close(); server.closeAllConnections(); server.close();
        try { execFileSync("systemctl", ["--user", "stop", `${eenheid}-*`], { stdio: "ignore" }); } catch { /* none */ }
        await slaap(100);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    // A device: seals its messages with the key it has and reads the answers.
    function toestel(metSleutel = sleutel) {
        const id = nieuwId(); let n = 0;
        const stuur = async inhoud => { n = Math.max(n + 1, Date.now()); const b = await versleutel(metSleutel, id, "app", n, inhoud); schrijf({ ...db.meta, inlogVraag: { ...db.meta.inlogVraag, [id]: b } }); return b; };
        const lees = async () => db.meta.inlogAntwoord?.[id] && ontsleutel(sleutel, id, "server", db.meta.inlogAntwoord[id]);
        const stap = (...namen) => tot(async () => { const a = await lees(); return a && namen.includes(a.stap) && a; }, namen.join("/"));
        return { id, stuur, lees, stap, start: async v => { await stuur({ type: "start", ...v }); return stap("inloggen", "fout"); } };
    }
    return { stroom, dir, profielen, db, schrijf, open, config, zet, toestel, m, stand, app, eenheid, sleutel,
        akkoord: () => fs.writeFileSync(path.join(dir, "akkoord"), ""),
        starts: () => fs.readFileSync(path.join(dir, "log"), "utf8").split("\n").length - 1,
        login: naam => fs.readFileSync(path.join(profielen, naam, "login"), "utf8"),
        mappen: () => fs.readdirSync(profielen).sort(),
        eenheden: () => execFileSync("systemctl", ["--user", "list-units", "--all", "--plain", "--no-legend", `${eenheid}-*`], { encoding: "utf8" }).trim(),
        logins: async () => db.meta.inlogStand && (await ontsleutel(sleutel, db.meta.inlogStand.id, "stand", db.meta.inlogStand)).logins };
}
const ANNA = { naam: "anna", soort: "codex" }, BEN = { naam: "ben", soort: "antigravity" };
const oudBen = { soort: "antigravity", naam: "ben", wie: "ben@example.invalid" };

test("codex: new user logs in with link and code; folder, config and meter are ready without a restart", linux, async t => {
    const regels = [];
    for (const k of ["log", "error", "warn"]) t.mock.method(console, k, (...r) => regels.push(r.join(" ")));
    const f = await opstelling(t), a = f.toestel();
    const antwoord = await a.start(ANNA);
    assert.deepEqual([antwoord.stap, antwoord.link, antwoord.code, antwoord.plakken], ["inloggen", LINK.codex, CODE, false]);
    assert.deepEqual(f.config().meters, [], "nothing changes before the login succeeded");
    f.akkoord();
    await a.stap("gelukt");
    const [meter] = f.config().meters;
    assert.equal(meter.bestandslogin, undefined);
    assert.equal(meter.account, "codex-anna");
    assert.equal(meter.account_hash, accountHash("nieuw@example.invalid"));
    assert.equal(f.config().poort, 1);
    assert.equal(fs.statSync(meter.profielmap).mode & 0o777, 0o700);
    assert.deepEqual(f.mappen(), [path.basename(meter.profielmap)]);
    assert.deepEqual((await f.m.meet()).meters.map(m => [m.account, m.uitkomst]), [["codex-anna", "gemeten"]]);
    await tot(f.logins, "stand");
    assert.deepEqual(await f.logins(), [{ account: "codex-anna", naam: "anna", soort: "codex", pid: "meter-codex-anna", verlopen: false }]);
    assert.deepEqual(f.db.meta.inlogVraag, {});
    assert.deepEqual(f.db.meta.dashboardConfig, { x: 1 });
    const alles = f.db.geschreven.join("") + regels.join("");
    for (const geheim of [LINK.codex, CODE, "anna", "example.invalid", meter.account_hash, f.sleutel]) assert.ok(!alles.includes(geheim), "not readable in meta or log");
    assert.equal(f.eenheden(), "");
});

test("antigravity: the pasted code reaches the program; a wrong code leaves the old login alone", linux, async t => {
    const f = await opstelling(t, { meters: [oudBen], gedrag: { wie: oudBen.wie } });
    const fout = f.toestel();
    const antwoord = await fout.start({ account: "antigravity-ben" });
    assert.deepEqual([antwoord.link, antwoord.plakken, antwoord.code], [LINK.antigravity, true, undefined]);
    await fout.stuur({ type: "code", code: "helemaal-fout" });
    assert.equal((await fout.stap("fout")).fout, "code");
    // Not a code at all: refused at once, not after the time limit.
    const onzin = f.toestel();
    await onzin.start({ account: "antigravity-ben" });
    await onzin.stuur({ type: "code", code: "a b" });
    assert.equal((await onzin.stap("fout")).fout, "code");
    assert.equal(f.login("antigravity-ben"), oudBen.wie);
    assert.deepEqual(f.mappen(), ["antigravity-ben"]);
    fs.writeFileSync(path.join(f.profielen, "antigravity-ben", "oud"), "");
    const goed = f.toestel();
    await goed.start({ account: "antigravity-ben" });
    await goed.stuur({ type: "code", code: PLAKCODE });
    await goed.stap("gelukt");
    const [meter] = f.config().meters;
    assert.deepEqual(f.mappen(), ["antigravity-ben", path.basename(meter.profielmap)].sort(), "a folder that was not made here stays");
    assert.notEqual(path.basename(meter.profielmap), "antigravity-ben");
    assert.equal(meter.oude_map, undefined);
    assert.ok(!f.db.geschreven.join("").includes("plakcode"));
    assert.equal(f.config().meters[0].bestandslogin, true);
});

test("cancelled and expired: the program stops, the old login stays", linux, async t => {
    const f = await opstelling(t, { meters: [oudBen] });
    const a = f.toestel();
    await a.start({ account: "antigravity-ben" });
    await a.stuur({ type: "stop" });
    assert.equal((await a.stap("fout")).fout, "geannuleerd");
    // Cancelled right after the start, before there is a link.
    const b = f.toestel();
    await b.stuur({ type: "start", ...ANNA });
    await tot(() => f.app.lopend(), "gestart");
    await b.stuur({ type: "stop" });
    assert.equal((await b.stap("fout")).fout, "geannuleerd");
    const kort = await opstelling(t, { meters: [oudBen], instelling: { tijdslimiet_s: 1 } }), c = kort.toestel();
    await c.start({ account: "antigravity-ben" });
    assert.equal((await c.stap("fout")).fout, "verlopen");
    for (const x of [f, kort]) {
        assert.equal(x.login("antigravity-ben"), oudBen.wie);
        assert.deepEqual(x.mappen(), ["antigravity-ben"]);
        assert.equal(x.eenheden(), "");
    }
});

test("two attempts at once for one account: the second is refused, the first goes on; an id works once", linux, async t => {
    const f = await opstelling(t), a = f.toestel(), b = f.toestel();
    await a.start(ANNA);
    assert.equal((await b.start(ANNA)).fout, "bezig");
    f.akkoord();
    await a.stap("gelukt");
    assert.equal(f.starts(), 1);
    await a.stuur({ type: "start", naam: "carla", soort: "codex" });
    await tot(() => !f.db.meta.inlogVraag?.[a.id], "verzoek weg");
    assert.equal(f.starts(), 1);
    assert.equal((await f.toestel().start(ANNA)).fout, "bestaat");
});

test("a device without the login key starts nothing and cannot steer a running attempt", linux, async t => {
    const f = await opstelling(t), vreemd = f.toestel(randomBytes(32).toString("base64url")), a = f.toestel();
    await vreemd.stuur({ type: "start", ...ANNA });
    f.schrijf({ ...f.db.meta, inlogVraag: { ...f.db.meta.inlogVraag, [nieuwId()]: { type: "start", ...ANNA, n: Date.now() }, x: 1 } });
    await tot(() => !Object.keys(f.db.meta.inlogVraag).length, "verzoeken weg");
    assert.equal(f.starts(), 0);
    await a.start(BEN);
    const stop = await versleutel(randomBytes(32).toString("base64url"), a.id, "app", Date.now() + 1000, { type: "stop" });
    f.schrijf({ ...f.db.meta, inlogVraag: { [a.id]: stop } });
    await slaap(300);
    assert.equal(f.app.lopend(), 1);
    await a.stuur({ type: "code", code: PLAKCODE });
    await a.stap("gelukt");
    // An old request, for example from while the service was off.
    const oud = nieuwId();
    f.schrijf({ ...f.db.meta, inlogVraag: { [oud]: await versleutel(f.sleutel, oud, "app", Date.now() - 6 * 60000, { type: "start", ...ANNA }) } });
    await tot(() => !Object.keys(f.db.meta.inlogVraag).length, "oud verzoek weg");
    assert.equal(f.starts(), 1);
});

test("connection lost during the login: the attempt goes on after the stream is back", linux, async t => {
    const f = await opstelling(t), a = f.toestel();
    await a.start(BEN);
    f.db.weg = true;
    for (const r of f.open) r.destroy();
    await slaap(300);
    f.db.weg = false;
    await a.stuur({ type: "code", code: PLAKCODE });     // written while the service is not listening yet
    await a.stap("gelukt");
    // Lost while the result is being written: written again.
    const b = f.toestel();
    await b.start(ANNA);
    f.db.weg = true;
    f.zet({ wie: "ander@example.invalid" });
    f.akkoord();
    await slaap(1500);
    assert.equal(f.config().meters.length, 1, "nothing is replaced while a cancel could be waiting");
    f.db.weg = false;
    await b.stap("gelukt");
    // Away longer than the retries: written as soon as the stream is back.
    const c = f.toestel();
    await c.start({ naam: "carla", soort: "antigravity" });
    f.db.weg = true;
    for (const r of f.open) r.destroy();
    f.app.stop(c.id);
    await tot(() => !f.app.lopend(), "opgegeven", 20000);
    f.db.weg = false;
    assert.equal((await c.stap("fout")).fout, "geannuleerd");
});

test("cancelled while a measurement runs: the old login stays", linux, async t => {
    const f = await opstelling(t, { meters: [oudBen], gedrag: { wie: oudBen.wie } }), a = f.toestel();
    fs.writeFileSync(path.join(f.profielen, "antigravity-ben", "oud"), "");
    let door;
    f.m.vervang = async wissel => { await new Promise(r => { door = r; }); wissel(); };
    await a.start({ account: "antigravity-ben" });
    await a.stuur({ type: "code", code: PLAKCODE });
    await tot(() => door, "wacht op meting");
    f.app.stop(a.id);
    door();
    assert.equal((await a.stap("fout")).fout, "geannuleerd");
    assert.ok(fs.existsSync(path.join(f.profielen, "antigravity-ben", "oud")));
});

// Holds the swap until door(): as if a measurement keeps it waiting.
function houdTegen(f) {
    const echt = f.m.vervang, slot = {};
    f.m.vervang = async (...a) => { await new Promise(r => { slot.door = r; }); return echt(...a); };
    return slot;
}
test("too late or cancelled just before the swap: the old login stays, also when the message was not heard", linux, async t => {
    for (const [wat, fout] of [["laat", "verlopen"], ["stop", "geannuleerd"]]) {
        const f = await opstelling(t, { meters: [oudBen], gedrag: { wie: oudBen.wie } }), a = f.toestel(), slot = houdTegen(f);
        fs.writeFileSync(path.join(f.profielen, "antigravity-ben", "oud"), "");
        await a.start({ account: "antigravity-ben" });
        await a.stuur({ type: "code", code: PLAKCODE });
        await tot(() => slot.door, "wacht op meting");
        f.stroom.close();                       // no app, no stream
        if (wat === "laat") f.db.later = 920e3;  // 15 minutes and 20 seconds
        else await a.stuur({ type: "stop" });
        slot.door();
        const einde = await a.stap("gelukt", "fout");
        assert.deepEqual([einde.stap, einde.fout], ["fout", fout], wat);
        assert.ok(fs.existsSync(path.join(f.profielen, "antigravity-ben", "oud")), wat);
        assert.deepEqual(f.mappen(), ["antigravity-ben"]);
    }
});

test("cancel and log in again at once: the new attempt waits for the old one instead of being refused", linux, async t => {
    const f = await opstelling(t, { meters: [oudBen], gedrag: { wie: oudBen.wie } }), a = f.toestel(), b = f.toestel();
    await a.start({ account: "antigravity-ben" });
    await a.stuur({ type: "stop" });
    assert.equal((await b.start({ account: "antigravity-ben" })).stap, "inloggen");
    assert.equal((await a.stap("fout")).fout, "geannuleerd");
    await b.stuur({ type: "code", code: PLAKCODE });
    await b.stap("gelukt");
});

test("wrong or double account, full disk and services that are off change nothing", linux, async t => {
    const f = await opstelling(t, { meters: [oudBen] }), a = f.toestel(), voor = f.config();
    await a.start({ account: "antigravity-ben" });
    await a.stuur({ type: "code", code: PLAKCODE });
    assert.equal((await a.stap("fout")).fout, "account");
    f.zet({ wie: oudBen.wie });
    const b = f.toestel();
    await b.start({ naam: "bram", soort: "antigravity" });
    await b.stuur({ type: "code", code: PLAKCODE });
    assert.equal((await b.stap("fout")).fout, "dubbel");
    f.db.schijfVol = true;
    const c = f.toestel();
    await c.start({ account: "antigravity-ben" });
    await c.stuur({ type: "code", code: PLAKCODE });
    assert.equal((await c.stap("fout")).fout, "opslag");
    assert.deepEqual(f.config(), voor);
    assert.equal(f.login("antigravity-ben"), oudBen.wie);
    assert.deepEqual(f.mappen(), ["antigravity-ben"]);
    const starts = f.starts();
    for (const [vraag, fout] of [[{ naam: "anna", soort: "claude" }, "dienst"], [{ naam: "../x", soort: "codex" }, "naam"], [{ account: "weg" }, "onbekend"]]) {
        assert.equal((await f.toestel().start(vraag)).fout, fout);
    }
    assert.equal(f.starts(), starts);
    f.zet({ uit: true });
    assert.equal((await f.toestel().start(ANNA)).fout, "apparaatcode");
});

test("an expired login is reported with its tile, and gone after logging in again", linux, async t => {
    const f = await opstelling(t, { meters: [oudBen], gedrag: { wie: oudBen.wie }, accounts: [{ id: "antigravity-ben", naam: "Ben", profiel: "pid-ben" }] });
    const beeld = verlopen => [{ account: "antigravity-ben", naam: "ben", soort: "antigravity", pid: "pid-ben", verlopen }];
    f.stand.push({ account: "antigravity-ben", foutcode: "login", laatst_geprobeerd: new Date().toISOString(), laatst_gelukt: null });
    await f.m.meet();
    await tot(async () => (await f.logins())?.[0].verlopen, "verlopen gemeld");
    assert.deepEqual(await f.logins(), beeld(true));
    const a = f.toestel();
    await a.start({ account: "antigravity-ben" });
    // Changed by hand during the login: only the login itself is written.
    bewaarInConfig(path.join(f.dir, "config.json"), { account: "antigravity-ben", aan: false });
    await a.stuur({ type: "code", code: PLAKCODE });
    await a.stap("gelukt");
    assert.equal(f.config().meters[0].aan, false);
    await tot(async () => !(await f.logins())[0].verlopen, "weer goed");
    assert.deepEqual(await f.logins(), beeld(false));
});

test("restart of the service: a leftover attempt is closed and its folder removed", linux, async t => {
    const f = await opstelling(t), id = nieuwId();
    await f.app.begin();         // that service has nothing in its config: it must not clean up what follows
    // Left behind: a broken login, the login in use, one of a meter with a mistake in it, and folders that are not ours.
    const [weg, gebruikt, kapot, oudeMap] = ["login-0123456789abcdef", "login-1111111111111111", "login-2222222222222222", "login-3333333333333333"];
    for (const naam of [weg, gebruikt, kapot, oudeMap, "eigen-map"]) fs.mkdirSync(path.join(f.profielen, naam));
    const buiten = path.join(f.dir, "buiten"); fs.mkdirSync(buiten);
    const in_ = naam => path.join(f.profielen, naam), basis = { soort: "codex", programma: "/x", account_hash: "a".repeat(64) }, bewaard = [];
    const meters = [{ ...basis, account: "codex-anna", profielmap: in_(gebruikt), oude_map: in_(oudeMap) }, { account: "fout", profielmap: in_(kapot) }, { ...basis, account: "codex-b", profielmap: "/y", oude_map: buiten }];
    const app = createInlogApp({ meters: { stand: async () => ({ rijen: [] }), bijRonde() {} }, sleutel: f.sleutel, eenheid: f.eenheid + "x", gebruikt: path.join(f.dir, "gebruikt.json"), leesMeters: () => meters, bewaarMeter: m => bewaard.push(m),
        instelling: { profielen: f.profielen, programmas: {} } });
    const oud = nieuwId();
    let meta = { inlogVraag: { [oud]: await versleutel(f.sleutel, oud, "app", Date.now() - 2000, { type: "start", ...ANNA }) }, inlogAntwoord: { [id]: await versleutel(f.sleutel, id, "server", Date.now() - 1000, { stap: "inloggen", link: LINK.codex }) } };
    app.koppel({ readMeta: async () => ({ meta: structuredClone(meta) }), update: async fn => { const m = structuredClone(meta); fn(m); meta = m; return true; } });
    await app.verwerk();
    await tot(async () => (await ontsleutel(f.sleutel, id, "server", meta.inlogAntwoord[id]))?.fout === "afgebroken", "afgebroken");
    assert.deepEqual(f.mappen(), ["eigen-map", gebruikt, kapot].sort());
    assert.ok(fs.existsSync(buiten), "nothing outside our own folder is removed");
    assert.deepEqual(bewaard, ["codex-anna", "codex-b"].map(account => ({ account, oude_map: undefined })));
    assert.deepEqual([meta.inlogVraag, app.lopend()], [{}, 0], "a request from before the restart does not start again");
});

test("the login in use survives a start that reaches its folder through another path", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inlog-pad-")), echt = path.join(dir, "echt"), link = path.join(dir, "link"), eenheid = "inlog-proef-pad";
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const naam of ["login-1111111111111111", "login-2222222222222222"]) fs.mkdirSync(path.join(echt, naam), { recursive: true });
    fs.symlinkSync(echt, link, "junction");
    const app = createInlogApp({ meters: { stand: async () => ({ rijen: [] }), bijRonde() {} }, sleutel: randomBytes(32).toString("base64url"), eenheid, gebruikt: path.join(dir, "gebruikt.json"),
        leesMeters: () => [{ account: "codex-anna", soort: "codex", profielmap: path.join(echt, "login-1111111111111111") }], bewaarMeter() {}, instelling: { profielen: link } });
    await app.begin();
    assert.deepEqual(fs.readdirSync(echt), ["login-1111111111111111"]);
});

test("a kept request does not start again after a restart, also when the clock of the phone runs ahead", { timeout: 20000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inlog-id-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const sleutel = randomBytes(32).toString("base64url"), gebruikt = path.join(dir, "gebruikt.json"), voor = Date.now() + 4 * 60000;
    let meta = { schema: 2 }, klok = 0;
    const nieuw = pad => {
        const app = createInlogApp({ meters: { stand: async () => ({ rijen: [] }), bijRonde() {} }, sleutel, eenheid: "inlog-proef-id", gebruikt: pad, clock: () => Date.now() + klok, leesMeters: () => [], bewaarMeter() {}, instelling: { profielen: dir } });
        app.koppel({ readMeta: async () => ({ meta: structuredClone(meta) }), update: async fn => { const m = structuredClone(meta); fn(m); meta = m; return true; } });
        return app;
    };
    // An unknown service: it is refused at once, so nothing real starts here.
    const vraag = async (id = nieuwId(), n = voor) => { meta = { schema: 2, inlogVraag: { [id]: await versleutel(sleutel, id, "app", n, { type: "start", naam: "anna", soort: "geen" }) } }; return id; };
    const fout = async id => { await tot(() => meta.inlogAntwoord?.[id], "antwoord", 5000); return (await ontsleutel(sleutel, id, "server", meta.inlogAntwoord[id])).fout; };

    const id = await vraag(), bewaard = structuredClone(meta);
    await nieuw(gebruikt).verwerk();
    assert.equal(await fout(id), "dienst");
    meta = bewaard;
    await nieuw(gebruikt).verwerk(); await slaap(100);
    assert.deepEqual([meta.inlogVraag, meta.inlogAntwoord], [{}, undefined], "removed, not started");
    klok = 10 * 60000;
    await fout(await (async () => { const x = await vraag(undefined, voor + 6 * 60000 + 1000); await nieuw(gebruikt).verwerk(); return x; })());
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(gebruikt, "utf8"))).length, 1, "kept only as long as the request could count");
    klok = 0;
    const zonder = await vraag();
    await nieuw(path.join(dir, "bestaat-niet", "x.json")).verwerk();
    assert.equal(await fout(zonder), "opslag", "an id that cannot be kept does not start");
});

test("one failed read at the first publication does not hide Add user until the next measurement", { timeout: 20000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inlog-stand-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let meta = { schema: 2 }, gelezen = 0;
    const app = createInlogApp({ meters: { stand: async () => ({ rijen: [] }), bijRonde() {} }, sleutel: randomBytes(32).toString("base64url"), eenheid: "inlog-proef-stand", gebruikt: path.join(dir, "gebruikt.json"), leesMeters: () => [], bewaarMeter() {}, instelling: { profielen: dir } });
    app.koppel({ readMeta: async () => { if (!gelezen++) throw new Error("http 500"); return { meta: structuredClone(meta) }; }, update: async fn => { const m = structuredClone(meta); fn(m); meta = m; return true; } });
    await app.verwerk();
    await tot(() => meta.inlogStand, "stand", 5000);
});

// The whole route with a made-up program, on every system: nothing is started. ingreep changes config.json while the login
// runs ("login") or at the last moment, just before the swap ("wissel").
async function wijzigTijdens(t, { bestaand, moment, ingreep }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inlog-wijzig-")), profielen = path.join(dir, "profielen"), oud = path.join(profielen, bestaand ? "login-1111111111111111" : "eigen-map");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(oud, { recursive: true });
    fs.writeFileSync(path.join(oud, "login"), "oud");
    const programma = path.join(dir, "bestaat-niet"), hash = accountHash("anna@example.invalid"), configPath = path.join(dir, "config.json");
    const anna = { account: "codex-anna", naam: "anna", soort: "codex", programma, profielmap: oud, account_hash: hash, aan: true };
    fs.writeFileSync(configPath, JSON.stringify({ poort: 1, meters: bestaand ? [anna] : [] }));
    const lees = () => JSON.parse(fs.readFileSync(configPath, "utf8")), inhoud = () => fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : null;
    let na;
    const grijpIn = nu => { if (nu === moment) { ingreep({ configPath, lees, anna, zet: meters => fs.writeFileSync(configPath, JSON.stringify({ poort: 2, meters })) }); na = inhoud(); } };
    const m = createMeters(lees().meters, { inname: async () => ({}), meterstand: async () => ({ rijen: [] }) }), echt = m.vervang;
    m.vervang = (...a) => { grijpIn("wissel"); return echt(...a); };
    const sleutel = randomBytes(32).toString("base64url"), id = nieuwId();
    let meta = { schema: 2, inlogVraag: { [id]: await versleutel(sleutel, id, "app", Date.now() + 1000, { type: "start", ...(bestaand ? { account: anna.account } : ANNA) }) } };
    const app = createInlogApp({ meters: m, sleutel, eenheid: "inlog-proef-wijzig", gebruikt: path.join(dir, "gebruikt.json"),
        instelling: { profielen, programmas: { codex: programma } }, leesMeters: metersUit(configPath), bewaarMeter: (...a) => bewaarInConfig(configPath, ...a),
        systeem: { stopEenheden: async () => {}, opSchijf() {}, meetEen: async () => ({ hash }),
            draai: async meter => { fs.writeFileSync(path.join(meter.profielmap, "login"), "nieuw"); grijpIn("login"); return { code: 0, stdout: "", stderr: "" }; } } });
    grijpIn("begin");
    app.koppel({ readMeta: async () => ({ meta: structuredClone(meta) }), update: async fn => { const x = structuredClone(meta); fn(x); meta = x; return true; } });
    await app.verwerk();
    const antwoord = async () => meta.inlogAntwoord?.[id] && ontsleutel(sleutel, id, "server", meta.inlogAntwoord[id]);
    const einde = await tot(async () => { const a = await antwoord(); return ["gelukt", "fout"].includes(a?.stap) && a; }, "einde", 5000);
    return { einde, na, nu: inhoud(), lees, m, mappen: fs.readdirSync(profielen), oud: fs.existsSync(path.join(oud, "login")) && fs.readFileSync(path.join(oud, "login"), "utf8") };
}
for (const [wat, bestaand, fout, ingreep] of [
    ["the meter is removed", true, "gewijzigd", ({ zet }) => zet([])],
    ["the meter gets another folder", true, "gewijzigd", ({ zet, anna, configPath }) => zet([{ ...anna, profielmap: path.join(path.dirname(configPath), "elders") }])],
    ["a meter with the new name is added", false, "bestaat", ({ zet, anna }) => zet([{ ...anna, account_hash: null, aan: false }])],
    ["a meter with the new name is added that is not valid", false, "bestaat", ({ zet, anna }) => zet([{ account: anna.account }])],
    ["config.json is broken", true, "config", ({ configPath }) => fs.writeFileSync(configPath, '{ "meters": [')],
    ["the account is in it twice", true, "gewijzigd", ({ zet, anna }) => zet([{ account: anna.account }, anna])],
    ["config.json is gone", true, "config", ({ configPath }) => fs.rmSync(configPath)],
    ["config.json is broken, new account", false, "config", ({ configPath }) => fs.writeFileSync(configPath, '{ "meters": [')],
    ["config.json is gone, new account", false, "config", ({ configPath }) => fs.rmSync(configPath)]
]) for (const moment of ["login", "wissel"]) test(`changed during the login (${moment}): ${wat}: nothing is written, only the own new folder goes`, { timeout: 20000 }, async t => {
    const f = await wijzigTijdens(t, { bestaand, moment, ingreep });
    assert.deepEqual([f.einde.stap, f.einde.fout], ["fout", fout]);
    assert.equal(f.nu, f.na, "config as it was left");
    assert.deepEqual([f.mappen, f.oud], [[bestaand ? "login-1111111111111111" : "eigen-map"], "oud"]);
});
for (const moment of ["login", "wissel"]) test(`changed during the login (${moment}): what the login does not change comes from the config of now, also in memory`, { timeout: 20000 }, async t => {
    const ander = { account: "codex-ben", soort: "codex", aan: false };
    const f = await wijzigTijdens(t, { bestaand: true, moment, ingreep: ({ zet, anna }) => zet([ander, { ...anna, naam: "anders", aan: false, extra: 1 }]) });
    assert.equal(f.einde.stap, "gelukt");
    const { poort, meters: [ben, anna] } = f.lees();
    assert.deepEqual([poort, ben, anna.naam, anna.aan, anna.extra, anna.oude_map], [2, ander, "anders", false, 1, undefined]);
    assert.deepEqual(f.mappen, [path.basename(anna.profielmap)]);
    assert.deepEqual((await f.m.meet()).meters, [], "off stays off");
});

// What happens to the old folder. Names: two folders as this makes them (L1 in use before), and others around and in it.
const L1 = "login-1111111111111111", L2 = "login-2222222222222222";
for (const [wat, oude, ander, blijft, extra] of [
    ["our own folder, not used any more: gone", L1, "elders", false],
    ["another login in it", L1, `${L1}/binnen`, true],
    ["another login deep in it, that is off and not valid", L1, `${L1}/a/b`, true, { aan: false, programma: "x" }],
    ["another login that is the same folder through a link", L1, "koppeling", true],
    ["another login in it through a link", L1, "koppeling/binnen", true],
    ["another login around it", L1, ".", true],
    ["another login by way of a link that is in it", L1, `${L1}/weg`, true],
    ["a name that starts the same is something else: gone", L1, `${L1}x`, false],
    ["not made by this feature", "codex-anna", "elders", true],
    ["made by this feature, but not directly in our folder", `sub/${L1}`, "elders", true]
]) test(`old folder: ${wat}`, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inlog-oud-")), profielen = path.join(dir, "profielen"), in_ = naam => path.join(profielen, naam);
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const regels = []; t.mock.method(console, "error", r => regels.push(r));
    for (const map of [in_(oude), in_(L2), path.join(dir, "buiten")]) fs.mkdirSync(map, { recursive: true });
    if (ander.startsWith("koppeling")) fs.symlinkSync(in_(L1), in_("koppeling"), "junction");
    if (ander.endsWith("weg")) fs.symlinkSync(path.join(dir, "buiten"), in_(ander), "junction");
    fs.mkdirSync(in_(ander), { recursive: true });
    fs.writeFileSync(path.join(in_(ander), "login"), "ander"); fs.writeFileSync(path.join(in_(oude), "login"), "oud");
    const basis = { soort: "codex", programma: path.join(dir, "x"), aan: true }, configPath = path.join(dir, "config.json");
    fs.writeFileSync(configPath, JSON.stringify({ meters: [{ ...basis, account: "codex-anna", profielmap: in_(L2), oude_map: in_(oude) }, { ...basis, account: "codex-ben", profielmap: in_(ander), ...extra }] }));
    const lees = () => JSON.parse(fs.readFileSync(configPath, "utf8")).meters;
    const app = createInlogApp({ meters: { stand: async () => ({ rijen: [] }), bijRonde() {} }, sleutel: randomBytes(32).toString("base64url"), eenheid: "inlog-proef-oud", gebruikt: path.join(dir, "gebruikt.json"),
        leesMeters: metersUit(configPath), bewaarMeter: (...a) => bewaarInConfig(configPath, ...a), instelling: { profielen }, systeem: { stopEenheden: async () => {} } });
    await app.begin();
    assert.deepEqual([fs.existsSync(path.join(in_(oude), "login")), fs.existsSync(path.join(in_(ander), "login")), fs.existsSync(in_(L2))], [blijft, true, true]);
    assert.equal(regels.filter(r => r.includes("oude inlogmap")).length, blijft ? 1 : 0, "said once when it stays");
    assert.ok(!regels.join("").includes(dir) && !regels.join("").includes("anna"), "without a name or path");
    assert.equal(!!lees()[0].oude_map, blijft && oude === L1, "only one of our own is tried again");
});

test("used ids: a file with something else in it counts as empty", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inlog-id2-")), gebruikt = path.join(dir, "gebruikt.json"), sleutel = randomBytes(32).toString("base64url");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const inhoud of ["null", "7", "[]", "{"]) {
        fs.writeFileSync(gebruikt, inhoud);
        const id = nieuwId();
        let meta = { schema: 2, inlogVraag: { [id]: await versleutel(sleutel, id, "app", Date.now() + 1000, { type: "start", naam: "anna", soort: "geen" }) } };
        const app = createInlogApp({ meters: { stand: async () => ({ rijen: [] }), bijRonde() {} }, sleutel, eenheid: "inlog-proef-id2", gebruikt, leesMeters: () => [], bewaarMeter() {}, instelling: { profielen: dir }, systeem: { stopEenheden: async () => {} } });
        app.koppel({ readMeta: async () => ({ meta: structuredClone(meta) }), update: async fn => { const m = structuredClone(meta); fn(m); meta = m; return true; } });
        await app.verwerk();
        await tot(() => meta.inlogAntwoord?.[id], "antwoord", 3000);
        assert.equal((await ontsleutel(sleutel, id, "server", meta.inlogAntwoord[id])).fout, "dienst", inhoud);
    }
});

test("config: changed between reading and writing: that change stays", t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inlog-config-")), configPath = path.join(dir, "config.json");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(configPath, '{ "meters": [] }');
    assert.throws(() => bewaarInConfig(configPath, { account: "codex-anna", profielmap: "/x" }, () => fs.writeFileSync(configPath, '{ "meters": [], "poort": 2 }')), { code: "gewijzigd" });
    assert.equal(fs.readFileSync(configPath, "utf8"), '{ "meters": [], "poort": 2 }');
    assert.deepEqual(fs.readdirSync(dir), ["config.json"]);
});

// Everything the login reads or writes back must have the right form, or the file stays exactly as it is.
const VORMEN = {
    "the whole": ["[]", "null", "7", '"tekst"', "true"],
    "meters": ['"tekst"', "7", "true", "null", "{}", '["tekst"]', "[null]", "[7]", "[[]]"].map(m => `{ "poort": 2,  "meters": ${m} }`),
    "accounts": ['"tekst"', "7", "null", "{}", '["tekst"]', "[null]", '[{ "id": 7 }]', '[{ "naam": {} }]', '[{ "profiel": [] }]'].map(a => anna => `{ "accounts": ${a},  "meters": ${anna} }`),
    ...Object.fromEntries(Object.entries({ account: [7, null, {}], soort: [7, null, []], programma: [7, null, {}], profielmap: [7, null, ["x"]], account_hash: [7, {}], naam: [7, []], ingelogd_op: [7, {}], oude_map: [7, {}],
        bestandslogin: ["true", 1, null], aan: ["true", 1, null], tijdslimiet_s: ["30", null] }).flatMap(([veld, waarden]) => [
        [`${veld} of the meter itself`, waarden.map(w => anna => `{ "meters":  ${anna.replace(/}]$/, `, ${JSON.stringify(veld)}: ${JSON.stringify(w)} }]`)} }`)],
        [`${veld} of another meter`, waarden.map(w => anna => `{ "meters":  ${anna.replace(/]$/, `${anna === "[]" ? "" : ", "}${JSON.stringify({ account: "codex-ben", [veld]: w })}]`)} }`)]]))
};
for (const [wat, vormen] of Object.entries(VORMEN)) for (const bestaand of [true, false]) if (bestaand || !wat.endsWith("itself")) test(`config with a wrong form: ${wat}, ${bestaand ? "existing" : "new"} account: the file stays the same`, { timeout: 60000 }, async t => {
    for (const vorm of vormen) for (const moment of ["begin", "login", "wissel"]) {
        const f = await wijzigTijdens(t, { bestaand, moment, ingreep: ({ configPath, anna }) => fs.writeFileSync(configPath, typeof vorm === "string" ? vorm : vorm(bestaand ? JSON.stringify([anna]) : "[]")) });
        assert.equal(f.nu, f.na, `${moment}: ${f.na}`);
        assert.deepEqual([f.einde.stap, f.einde.fout, f.mappen, f.oud], ["fout", "config", [bestaand ? "login-1111111111111111" : "eigen-map"], "oud"], `${moment}: ${f.na}`);
    }
});
