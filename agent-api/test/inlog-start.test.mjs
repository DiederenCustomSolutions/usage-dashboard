// node --test agent-api/test/inlog-start.test.mjs
// The real service (server.mjs) with a made-up database: starting, being switched off, and being killed during a login.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nieuwId, ontsleutel, versleutel } from "../inlog-geheim.mjs";
import { accountHash } from "../meters.mjs";
import { decrypt, encrypt } from "../server.mjs";
import { NEP, PLAKCODE } from "./nep-inlog.mjs";

const hier = path.dirname(fileURLToPath(import.meta.url)), KOPPEL = "LT-PROEF1";
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat, ms = 20000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("duurt te lang: " + wat); await slaap(25); } }
const vrijePoort = () => new Promise(r => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });
const ANNA = { naam: "anna", pid: "pid-a", diensten: ["claude"], start: "unit", debugpoort: 9301, webpoort: 6901, extern: false };
const BEN = { ...ANNA, naam: "ben", pid: "pid-b", debugpoort: 9302, webpoort: 6902 };

// One folder with everything the service needs, and a database that can be away.
async function opstelling(t, { meta = {}, profielen = [], meters = [] } = {}) {
    const dir = fs.mkdtempSync(path.join(process.platform === "linux" ? path.join(os.homedir(), ".cache") : os.tmpdir(), "inlog-start-"));
    const db = { nr: 0, weg: false, stromen: 0, status: {}, meta: { schema: 2, clients: { x: 1 }, ...meta } }, open = new Set();
    const server = http.createServer((req, res) => {
        if (db.weg) return req.socket.destroy();
        if (req.url.endsWith("/status.json")) return res.end(JSON.stringify(db.status));
        if (!req.url.includes("/meta.json")) { if (req.method === "PUT") delete db.status[req.url.split("/").at(-1).replace(".json", "")]; return res.end("null"); }
        if (req.headers.accept === "text/event-stream") {
            db.stromen++;
            res.writeHead(200, { "content-type": "text/event-stream" });
            open.add(res); req.on("close", () => open.delete(res));
            return res.write("event: put\ndata: {}\n\n");
        }
        if (req.method === "GET") { res.writeHead(200, { etag: "e" + db.nr }); return res.end(JSON.stringify({ data: encrypt(JSON.stringify(db.meta), KOPPEL) })); }
        let b = ""; req.on("data", c => (b += c)).on("end", () => {
            if (req.headers["if-match"] !== "e" + db.nr) { res.writeHead(412); return res.end("{}"); }
            schrijf(JSON.parse(decrypt(JSON.parse(b).data, KOPPEL))); res.end("{}");
        });
    });
    const schrijf = nieuw => { db.meta = nieuw; db.nr++; for (const r of open) r.write("event: put\ndata: {}\n\n"); };
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const pad = naam => path.join(dir, naam), zet = (naam, inhoud) => fs.writeFileSync(pad(naam), typeof inhoud === "string" ? inhoud : JSON.stringify(inhoud));
    const sleutel = randomBytes(32).toString("base64url"), eenheid = `inlog-start${randomBytes(4).toString("hex")}`;
    const inlog_app = { profielen: pad("profielen"), eenheid, programmas: { codex: pad("nep.cjs"), antigravity: pad("nep.cjs") } };
    fs.mkdirSync(pad("profielen"));
    zet("inlog-sleutel", sleutel); fs.chmodSync(pad("inlog-sleutel"), 0o600);
    zet("sync.json", { dbUrl: `http://127.0.0.1:${server.address().port}`, binId: "b", pairingKey: KOPPEL });
    zet("token", "x"); zet("profielen.json", { profielen });
    zet("config.json", { poort: await vrijePoort(), accounts: [], backup_map: pad("backup"), meters });
    const config = () => JSON.parse(fs.readFileSync(pad("config.json"), "utf8"));

    const diensten = new Set();
    async function start({ aan = false, chrome, stap } = {}) {
        const { inlog_app: _, ...rest } = config();
        zet("config.json", { ...rest, ...(aan ? { inlog_app } : {}), ...(chrome === undefined ? {} : { chrome_inlog: chrome }) });
        const kind = spawn(process.execPath, [...(stap ? ["--import", pathToFileURL(path.join(hier, "onderbreek.mjs")).href] : []), path.join(hier, "..", "server.mjs")], { stdio: ["ignore", "pipe", "pipe"],
            env: { ...process.env, USAGE_API_CONFIG: pad("config.json"), USAGE_PROFIELEN: pad("profielen.json"), USAGE_PROEF_STAP: String(stap ?? ""), USAGE_PROEF_MAP: dir } });
        const d = { uitvoer: "", dood: false, einde: new Promise(r => kind.once("exit", () => { d.dood = true; diensten.delete(d); r(); })) };
        for (const s of [kind.stdout, kind.stderr]) s.on("data", x => (d.uitvoer += x));
        d.stop = () => { kind.kill("SIGKILL"); return d.einde; };
        d.meet = async () => (await (await fetch(`http://127.0.0.1:${config().poort}/v1/meting`, { method: "POST", headers: { authorization: "Bearer x" } })).json());
        diensten.add(d);
        await tot(() => d.dood || d.uitvoer.includes("listening on"), "dienst gestart");
        return d;
    }
    t.after(async () => {
        await Promise.all([...diensten].map(d => d.stop()));
        server.closeAllConnections(); server.close();
        if (process.platform === "linux") try { execFileSync("systemctl", ["--user", "stop", `${eenheid}-*`], { stdio: "ignore" }); } catch { /* none */ }
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    return { dir, pad, zet, db, schrijf, open, config, start, sleutel };
}

// An invalid name is refused by the Chrome route itself, so nothing real can start here.
const chromeVraag = () => ({ addRequests: { a1: { name: "!", at: Date.now() } }, loginRequests: { onbekend: { at: Date.now() } }, chromeInlog: true });
const oudeStand = { inlogStand: { id: "a", n: 1 }, inlogVraag: { a: {} }, inlogAntwoord: { a: {} } };

// The Chrome route has its own setting. Without it, or without a measuring profile, no request of it is ever handled.
for (const aan of [false, true]) for (const [wat, profielen, chrome] of [["not set, two profiles", [ANNA, BEN], undefined], ["\"true\" as text", [ANNA, BEN], "true"], ["on, no profiles", [], true], ["on, two profiles", [ANNA, BEN], true]]) {
    test(`start with waiting Chrome requests: app login ${aan ? "on" : "off"}, Chrome ${wat}`, { timeout: 40000 }, async t => {
        const vraag = chromeVraag(), mag = chrome === true && profielen.length > 0, f = await opstelling(t, { profielen, meta: { ...vraag, ...oudeStand } });
        await f.start({ aan, chrome });
        if (aan) await tot(() => f.db.meta.inlogStand?.d, "stand geschreven");
        else await tot(() => !f.db.meta.inlogStand, "stand gewist");
        if (mag) await tot(() => f.db.meta.addResults && f.db.meta.loginLinks, "verzoeken beantwoord");
        else await tot(() => !f.db.meta.chromeInlog, "app weet dat het uit staat");
        await slaap(500);
        if (mag) assert.deepEqual([f.db.meta.addResults.a1.error, f.db.meta.chromeInlog], ["invalid name", true]);
        else assert.deepEqual([f.db.meta.addResults, f.db.meta.loginLinks, f.db.meta.addRequests, f.db.meta.loginRequests], [undefined, undefined, vraag.addRequests, vraag.loginRequests], "not handled");
        assert.equal(f.db.stromen, mag || aan ? 1 : 0, "a stream only when there is something to listen for");
        if (!aan) assert.ok(!["inlogStand", "inlogVraag", "inlogAntwoord"].some(v => v in f.db.meta));
    });
}

test("switched off while the database is away at the start: cleaned as soon as it answers", { timeout: 40000 }, async t => {
    const f = await opstelling(t, { meta: oudeStand });
    f.db.weg = true;
    await f.start();
    await slaap(700);
    f.db.weg = false;
    await tot(() => !f.db.meta.inlogStand, "stand gewist");
    assert.deepEqual(f.db.meta, { schema: 2, clients: { x: 1 } });
});

test("everything off: a question to the API reads the tiles, and one that is not of a meter goes", { timeout: 40000 }, async t => {
    const f = await opstelling(t);
    await f.start(); await slaap(300);
    const tegel = { data: encrypt(JSON.stringify({ syncStatus: {} }), KOPPEL) };
    f.db.status = { "pid-a": tegel, "meter-nep": tegel }; f.schrijf({ ...f.db.meta, meterTegels: { "meter-nep": { dienst: "chatgpt" } } });
    await fetch(`http://127.0.0.1:${f.config().poort}/v1/usage`, { headers: { authorization: "Bearer x" } });
    await tot(() => !f.db.status["meter-nep"] && !f.db.meta.meterTegels, "opgeruimd", 5000);
    assert.deepEqual([Object.keys(f.db.status), f.db.stromen], [["pid-a"], 0]);
});

test("a list of measuring profiles that cannot be read does not stop the service", { timeout: 40000 }, async t => {
    const f = await opstelling(t);
    f.zet("profielen.json", "{");
    const d = await f.start();
    await slaap(700);
    assert.equal(d.dood, false);
    assert.deepEqual((await d.meet()).meters, []);
});

// Killed before every single change on disk, during a login that replaces a working one. After each: started again with the
// feature off and on, with and without the database. The account must be measured every time.
const SOORTEN = { codex: "wie@example.invalid", antigravity: "wie@example.invalid" };
async function onderbroken(t, soort, stap) {
    const account = `${soort}-p${process.pid}s${stap}`, wie = SOORTEN[soort], f = await opstelling(t);
    const oud = path.join(f.dir, "profielen", "login-0000000000000000");   // as an earlier login left it
    fs.mkdirSync(oud); fs.writeFileSync(path.join(oud, "login"), wie);
    f.zet("nep.cjs", NEP); fs.chmodSync(f.pad("nep.cjs"), 0o755);
    f.zet("gedrag.json", { wie }); f.zet("akkoord", "");
    f.zet("config.json", { ...f.config(), meters: [{ account, soort, programma: f.pad("nep.cjs"), profielmap: oud, account_hash: accountHash(wie), aan: true }] });

    const d = await f.start({ aan: true, stap }), id = nieuwId();
    let n = 0;
    const stuur = async inhoud => { n = Math.max(n + 1, Date.now()); const b = await versleutel(f.sleutel, id, "app", n, inhoud); f.schrijf({ ...f.db.meta, inlogVraag: { ...f.db.meta.inlogVraag, [id]: b } }); };
    const antwoord = async () => { const a = f.db.meta.inlogAntwoord?.[id]; return a && ontsleutel(f.sleutel, id, "server", a); };
    await tot(() => d.dood || f.open.size, "stroom open");
    await stuur({ type: "start", account });
    if (soort === "antigravity") {
        await tot(async () => d.dood || (await antwoord())?.stap === "inloggen", "link");
        await stuur({ type: "code", code: PLAKCODE });
    }
    const einde = await tot(async () => d.dood ? { stap: "dood" } : ["gelukt", "fout"].includes((await antwoord())?.stap) && antwoord(), "einde");
    await d.stop();
    const waar = /onderbroken voor \w+/.exec(d.uitvoer)?.[0] ?? einde.stap;

    const fouten = [];
    for (const [aan, weg] of [[false, true], [false, false], [true, true], [true, false]]) {
        f.db.weg = weg;
        for (const naam of fs.readdirSync(f.dir)) if (naam.startsWith("historie")) fs.rmSync(f.pad(naam));   // or the figure counts as recent
        const weer = await f.start({ aan }), uit = (await weer.meet()).meters?.[0];
        if (uit?.uitkomst !== "gemeten") fouten.push(`stap ${stap} (${waar}), inloggen ${aan ? "aan" : "uit"}, database ${weg ? "weg" : "er"}: ${uit?.foutcode}`);
        if (aan && !weg) await tot(() => fs.readdirSync(f.pad("profielen")).length === 1, `alleen de geldige map over na stap ${stap} (${waar})`).catch(e => fouten.push(e.message));
        await weer.stop();
    }
    return { waar, fouten, klaar: einde.stap !== "dood", einde };
}
for (const soort of Object.keys(SOORTEN)) {
    test(`${soort}: killed at any step of a login, there is always a login that works`, { skip: process.platform !== "linux" && "start echte systemd-eenheden; dat kan alleen op Linux", timeout: 170000 }, async t => {
        const uit = [];
        // Four at a time, until an attempt has no steps left to be killed at.
        for (let stap = 1; !uit.some(u => u.klaar); stap += 4) uit.push(...await Promise.all([0, 1, 2, 3].map(i => onderbroken(t, soort, stap + i))));
        t.diagnostic(uit.map(u => u.waar.replace("onderbroken voor ", "")).join(", "));
        assert.deepEqual(uit.flatMap(u => u.fouten), []);
        for (const u of uit.filter(u => u.klaar)) assert.equal(u.einde.stap, "gelukt");
        assert.ok(uit.length > 4);
    });
}
