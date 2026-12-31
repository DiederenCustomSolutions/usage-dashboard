// node --test agent-api/test/inlog-app.test.mjs
// Made-up programs, accounts, links and codes only. The tests that start a login need Linux with a systemd user session.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, webcrypto } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createInlogApp, bewaarInConfig, laadInlogApp } from "../inlog-app.mjs";
import { nieuwId, ontsleutel, versleutel } from "../inlog-geheim.mjs";
import { createLoginService } from "../inlog.mjs";
import { accountHash, createMeters, geldigeMeters } from "../meters.mjs";
import { decrypt, encrypt } from "../server.mjs";

const linux = { skip: process.platform !== "linux" && "start echte systemd-eenheden; dat kan alleen op Linux", timeout: 60000 };
const KOPPEL = "LT-PROEF1", CODE = "AAAA-BBBBB", PLAKCODE = "verzonnen/plakcode";
const LINK = { codex: "https://auth.openai.com/verzonnen", antigravity: "https://accounts.google.com/verzonnen?proef=1" };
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

test("app: the key is taken from the part after the #, and only official links are shown", () => {
    const { ctx, opslag } = browser(null), sleutel = "A".repeat(43);
    assert.equal(ctx.inlogBewaarSleutel("https://x.invalid/index.html?key=a&bin=b#lk=" + sleutel), true);
    assert.equal(opslag.get("lt_inlog_sleutel"), sleutel);
    assert.equal(ctx.inlogBewaarSleutel("https://x.invalid/?lk=" + sleutel), false, "never from the query");
    const ok = link => vm.runInContext(`INLOG_LINK_RE.test(${JSON.stringify(link)})`, ctx);
    assert.deepEqual([LINK.codex, LINK.antigravity, "javascript:alert(1)", "https://auth.openai.com.evil.invalid/", "http://auth.openai.com/"].map(ok), [true, true, false, false, false]);
});

test("app: every reason the server can give has its own short text", () => {
    const { ctx } = browser(null), bron = fs.readFileSync(path.join(hier, "..", "inlog-app.mjs"), "utf8");
    const codes = new Set(["verlopen", "geannuleerd", "apparaatcode", "code", "programma", "afgebroken", "verbinding", ...[...bron.matchAll(/mislukt\("([a-z]+)"\)/g)].map(m => m[1])]);
    for (const code of ["controle", "opslag", "account", "dubbel", "bezig"]) assert.ok(codes.has(code), code);
    const teksten = vm.runInContext("INLOG_FOUTEN", ctx);
    for (const code of codes) assert.ok(teksten[code] && teksten[code].split(/\s+/).length <= 8, `text for ${code}`);
    assert.equal(new Set(Object.values(teksten)).size, Object.keys(teksten).length);
});

// The real service, with a made-up database: with the feature off (again) nothing of it may stay in meta.
for (const [wat, profielen] of [["with measuring profiles", [{ naam: "anna", pid: "pid-a", diensten: ["claude"], start: "unit", debugpoort: 9301, webpoort: 6901, extern: false }]], ["without a stream", []]]) {
    test(`switched off: the service removes what an earlier login service left, ${wat}`, { timeout: 30000 }, async t => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inlog-uit-")), db = { nr: 0, vanaf: Date.now() + 1500, meta: { schema: 2, clients: { x: 1 }, inlogStand: { id: "a", n: 1 }, inlogVraag: { a: {} }, inlogAntwoord: { a: {} } } };
        const server = http.createServer((req, res) => {
            if (Date.now() < db.vanaf) return req.socket.destroy();
            if (!req.url.includes("/meta.json")) return res.end("null");
            if (req.headers.accept === "text/event-stream") { res.writeHead(200, { "content-type": "text/event-stream" }); return res.write("event: put\ndata: {}\n\n"); }
            if (req.method === "GET") { res.writeHead(200, { etag: "e" + db.nr }); return res.end(JSON.stringify({ data: encrypt(JSON.stringify(db.meta), KOPPEL) })); }
            let b = ""; req.on("data", c => (b += c)).on("end", () => { db.meta = JSON.parse(decrypt(JSON.parse(b).data, KOPPEL)); db.nr++; res.end("{}"); });
        });
        await new Promise(r => server.listen(0, "127.0.0.1", r));
        const zet = (naam, inhoud) => fs.writeFileSync(path.join(dir, naam), typeof inhoud === "string" ? inhoud : JSON.stringify(inhoud));
        zet("config.json", { poort: 20000 + Math.floor(Math.random() * 10000), accounts: [], backup_map: path.join(dir, "backup") });
        zet("sync.json", { dbUrl: `http://127.0.0.1:${server.address().port}`, binId: "b", pairingKey: KOPPEL });
        zet("token", "x"); zet("profielen.json", { profielen });
        const dienst = spawn(process.execPath, [path.join(hier, "..", "server.mjs")], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, USAGE_API_CONFIG: path.join(dir, "config.json"), USAGE_PROFIELEN: path.join(dir, "profielen.json") } });
        t.after(async () => {
            const uit = new Promise(r => dienst.once("exit", r)); dienst.kill(); await uit;
            server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        });
        await tot(() => !db.meta.inlogStand, "stand gewist", 15000);
        assert.deepEqual(db.meta, { schema: 2, clients: { x: 1 } });
    });
}

test("settings: a broken or missing login key switches the feature off without details in the log", t => {
    const regels = [];
    t.mock.method(console, "error", r => regels.push(r));
    assert.equal(laadInlogApp({ config: { inlog_app: { profielen: os.tmpdir(), sleutel_bestand: "/bestaat/niet" } }, configPath: path.resolve("config.json"), meters: {} }).aan, false);
    assert.deepEqual(regels, ["usage-api: inlog_app is niet goed ingesteld en staat uit"]);
});

// Fake codex and agy in one. Behaviour in gedrag.json next to the program; the login is a file in the profile folder.
const NEP = `#!${process.execPath}
const fs = require("fs"), path = require("path"), [a, b] = process.argv.slice(2);
const g = JSON.parse(fs.readFileSync(path.join(__dirname, "gedrag.json"), "utf8")), codex = !!process.env.CODEX_HOME;
const wie = () => { try { return fs.readFileSync("login", "utf8"); } catch { return null; } };
if (a === "login" && b !== "--status") {
    fs.appendFileSync(path.join(__dirname, "log"), "start\\n");
    if (codex) {
        if (!fs.readFileSync("config.toml", "utf8").includes('"file"')) process.exit(9);
        if (g.uit) { console.error("Error: device code login is not enabled for this Codex server."); process.exit(1); }
        console.log("Open this link\\n   \\x1b[94m${LINK.codex}\\x1b[0m\\n\\nEnter this code\\n   \\x1b[94m${CODE}\\x1b[0m");
        const kijk = setInterval(() => { if (fs.existsSync(path.join(__dirname, "akkoord"))) { clearInterval(kijk); fs.writeFileSync("login", g.wie); } }, 20);
    } else {
        if (process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE !== "1" || !process.env.DBUS_SESSION_BUS_ADDRESS.endsWith("/dev/null")) process.exit(9);
        console.log("Open this URL\\n\\n  ${LINK.antigravity}\\n\\nPaste the code:");
        require("readline").createInterface({ input: process.stdin }).once("line", r => {
            if (r !== "${PLAKCODE}") { console.error("Error: token exchange failed"); process.exit(1); }
            fs.writeFileSync("login", g.wie); process.exit(0);
        });
    }
} else if (a === "login") { console.log("Signed in as " + wie() + " (Google OAuth)."); process.exit(wie() ? 0 : 1); }
else if (a === "usage") console.log(JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [{ buckets: ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"].map(id => ({ id, remaining_fraction: 1 })) }] } } }));
else require("readline").createInterface({ input: process.stdin }).on("line", r => {
    const { id } = JSON.parse(r);
    if (id === 1) console.log('{"id":1,"result":{}}');
    if (id === 2) console.log(JSON.stringify({ id, result: { account: wie() ? { type: "chatgpt" } : null } }));
    if (id === 3) console.log(JSON.stringify({ id, result: { accountId: wie(), rateLimitResetCredits: null, rateLimits: { primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: null }, secondary: null } } }));
});
`;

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
        lijst: () => geldigeMeters(config().meters), bewaarMeter: meter => { if (db.schijfVol) throw new Error("ENOSPC"); bewaarInConfig(configPath, meter); } });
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
    assert.deepEqual(f.mappen(), ["codex-anna"]);
    assert.deepEqual((await f.m.meet()).meters.map(m => [m.account, m.uitkomst]), [["codex-anna", "gemeten"]]);
    await tot(f.logins, "stand");
    assert.deepEqual(await f.logins(), [{ account: "codex-anna", naam: "anna", soort: "codex", verlopen: false }]);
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
    assert.deepEqual(f.mappen(), ["antigravity-ben"]);
    assert.ok(!fs.existsSync(path.join(f.profielen, "antigravity-ben", "oud")), "replaced by the new folder");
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
    f.m.vervang = async (_, wissel) => { await new Promise(r => { door = r; }); wissel(); };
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
    await a.stuur({ type: "code", code: PLAKCODE });
    await a.stap("gelukt");
    await tot(async () => !(await f.logins())[0].verlopen, "weer goed");
    assert.deepEqual(await f.logins(), beeld(false));
});

test("restart of the service: a leftover attempt is closed and its folder removed", linux, async t => {
    const f = await opstelling(t), id = nieuwId();
    fs.mkdirSync(path.join(f.profielen, ".poging-0123456789abcdef"));
    fs.mkdirSync(path.join(f.profielen, "codex-anna.vorige-1700000000000"));     // stopped halfway through the swap
    const app = createInlogApp({ meters: { stand: async () => ({ rijen: [] }), bijRonde() {} }, sleutel: f.sleutel, eenheid: f.eenheid + "x", lijst: () => [{ account: "codex-anna", soort: "codex", profielmap: path.join(f.profielen, "codex-anna"), account_hash: "x" }], bewaarMeter() {},
        instelling: { profielen: f.profielen, programmas: {} } });
    const oud = nieuwId();
    let meta = { inlogVraag: { [oud]: await versleutel(f.sleutel, oud, "app", Date.now() - 2000, { type: "start", ...ANNA }) }, inlogAntwoord: { [id]: await versleutel(f.sleutel, id, "server", Date.now() - 1000, { stap: "inloggen", link: LINK.codex }) } };
    app.koppel({ readMeta: async () => ({ meta: structuredClone(meta) }), update: async fn => { const m = structuredClone(meta); fn(m); meta = m; return true; } });
    await app.verwerk();
    await tot(async () => (await ontsleutel(f.sleutel, id, "server", meta.inlogAntwoord[id]))?.fout === "afgebroken", "afgebroken");
    assert.deepEqual(f.mappen(), ["codex-anna"]);
    assert.deepEqual([meta.inlogVraag, app.lopend()], [{}, 0], "a request from before the restart does not start again");
});
