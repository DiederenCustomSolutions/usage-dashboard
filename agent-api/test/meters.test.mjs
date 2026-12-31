// node --test agent-api/test/meters.test.mjs
// Made-up output only. The tests that start programs need Linux (process groups, /proc).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accountHash, geldigeMeters, leesAgy, leesAgyAccount, leesCodex } from "../meters.mjs";
import { createServer, createStore } from "../server.mjs";

const NU = Date.parse("2026-12-31T12:00:00Z"), SEC = NU / 1000;
const linux = { skip: process.platform !== "linux" && "alleen Linux" };
const TOKEN = "lees-token", MAIL = "iemand@example.invalid", WERKRUIMTE = "werkruimte-1";
const code = verwacht => error => error.code === verwacht;

const codexAccount = (account = { type: "chatgpt", email: MAIL, planType: "prolite" }) => ({ id: 2, result: { account } });
const codexLimiet = (over = {}, week = {}) => ({ id: 3, result: {
    accountId: WERKRUIMTE,
    rateLimits: { primary: { usedPercent: 77, windowDurationMins: 10080, resetsAt: SEC + 86400, ...week }, secondary: null },
    rateLimitResetCredits: { availableCount: 1, credits: [
        { id: "geheim-id", status: "available", title: "Reset", expiresAt: SEC + 9 * 86400 }, { id: "x", status: "redeemed", expiresAt: null }] },
    ...over
} });
const agyUsage = (wijzig = b => b) => ({ code: 0, stderr: "", stdout: JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [
    { buckets: [{ id: "gemini-weekly", remaining_fraction: 0.21242055, reset_time: "2027-01-01T10:25:21Z" },
        { id: "gemini-5h", remaining_fraction: 0.9564908, reset_time: "2026-12-31T17:48:45Z" }] },
    { buckets: [{ id: "3p-weekly", remaining_fraction: 0, reset_time: "2027-01-02T10:03:23+01:00" }, { id: "3p-5h", remaining_fraction: 1 }] }
].map(g => ({ buckets: g.buckets.map(wijzig).filter(Boolean) })) } } }) });

test("codex reader: window by length, resets and credits without ids", () => {
    const { identiteit, lees } = leesCodex(codexAccount(), codexLimiet(), NU);
    assert.equal(identiteit, WERKRUIMTE);
    const uit = lees();
    assert.deepEqual(uit.limieten, [{ venster: "week", gebruikt_pct: 77, reset_op: "2027-01-01T12:00:00.000Z" }]);
    assert.deepEqual(uit.tegoeden, { aantal: 1, items: [{ title: "Reset", expiresAt: NU + 9 * 86400e3 }] });
    const beide = leesCodex(codexAccount(), codexLimiet({ rateLimitResetCredits: null, rateLimits: {
        primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: null }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: SEC } } }), NU).lees();
    assert.deepEqual(beide.limieten.map(l => [l.venster, l.gebruikt_pct]), [["5u", 0], ["week", 100]]);
    assert.equal(beide.limieten[0].reset_op, null);
    assert.equal(beide.tegoeden, null);
});

test("codex reader: login, other account type, unknown account and doubtful figures give a code", () => {
    assert.throws(() => leesCodex(codexAccount(null), codexLimiet(), NU), code("login"));
    assert.throws(() => leesCodex(codexAccount(), { id: 3, error: { message: "codex account authentication required to read rate limits" } }, NU), code("login"));
    assert.throws(() => leesCodex(codexAccount(), { id: 3, error: { message: "connection reset" } }, NU), code("programma"));
    assert.throws(() => leesCodex(codexAccount({ type: "apiKey" }), codexLimiet(), NU), code("verkeerd-account"));
    assert.throws(() => leesCodex(codexAccount(), codexLimiet({ accountId: null }), NU), code("account-onbekend"));
    for (const week of [{ usedPercent: "77" }, { usedPercent: 101 }, { usedPercent: null }, { windowDurationMins: 60 }, { resetsAt: NU }, { resetsAt: "morgen" }]) {
        assert.throws(() => leesCodex(codexAccount(), codexLimiet({}, week), NU).lees(), code("onleesbaar"), JSON.stringify(week));
    }
    assert.throws(() => leesCodex(codexAccount(), codexLimiet({ rateLimits: { primary: null, secondary: null } }), NU).lees(), code("onleesbaar"));
    assert.throws(() => leesCodex(codexAccount(), codexLimiet({ rateLimitResetCredits: { availableCount: -1 } }), NU).lees(), code("onleesbaar"));
});

test("agy reader: four windows, used instead of remaining, no reset at a full limit", () => {
    assert.deepEqual(leesAgy(agyUsage()).limieten, [
        { venster: "gemini:5u", gebruikt_pct: 4.35, reset_op: "2026-12-31T17:48:45.000Z" },
        { venster: "gemini:week", gebruikt_pct: 78.76, reset_op: "2027-01-01T10:25:21.000Z" },
        { venster: "3p:5u", gebruikt_pct: 0, reset_op: null },
        { venster: "3p:week", gebruikt_pct: 100, reset_op: "2027-01-02T09:03:23.000Z" }]);
    assert.equal(leesAgyAccount({ code: 0, stdout: `Signed in as ${MAIL} (Google OAuth).\n`, stderr: "" }), MAIL);
});

test("agy reader: login, unknown account and doubtful figures give a code", () => {
    assert.throws(() => leesAgyAccount({ code: 1, stdout: "", stderr: "Error: not signed in; run 'agy login' to sign in" }), code("login"));
    assert.throws(() => leesAgyAccount({ code: 1, stdout: "", stderr: "no network" }), code("programma"));
    assert.throws(() => leesAgyAccount({ code: 0, stdout: "Signed in.", stderr: "" }), code("account-onbekend"));
    assert.throws(() => leesAgy({ code: 1, stdout: "", stderr: "Error: Please sign in to view account usage." }), code("login"));
    assert.throws(() => leesAgy({ code: 0, stdout: "Weekly: 21%", stderr: "" }), code("onleesbaar"));
    for (const fout of [{ remaining_fraction: undefined }, { remaining_fraction: 1.2 }, { reset_time: "Jan 1, 5am" }, { id: "nieuw" }]) {
        assert.throws(() => leesAgy(agyUsage(b => b.id === "gemini-5h" ? { ...b, ...fout } : b)), code("onleesbaar"), JSON.stringify(fout));
    }
});

test("config: Claude, relative paths and a shared account or profile folder are refused", t => {
    const regels = [];
    t.mock.method(console, "error", regel => regels.push(regel));
    const goed = { account: "a", soort: "codex", programma: path.resolve("codex"), profielmap: path.resolve("p") };
    const los = { ...goed, account: "b", profielmap: path.resolve("q") };
    assert.deepEqual(geldigeMeters([goed, { ...los, soort: "claude" }, { ...los, programma: "codex" }, { ...los, account: "a" },
        { ...los, profielmap: goed.profielmap }, { ...los, account_hash: MAIL }, null, los]), [goed, los]);
    assert.equal(regels.length, 6);
    assert.ok(regels.every(regel => !regel.includes("@")));
    assert.deepEqual(geldigeMeters(undefined), []);
});

// The fake program reads its behaviour from its profile folder and writes down every start and end.
const NEP = `#!${process.execPath}
const fs = require("fs"), { spawn } = require("child_process");
const g = JSON.parse(fs.readFileSync("gedrag.json", "utf8"));
const log = soort => fs.appendFileSync(g.log, soort + " " + g.naam + " " + process.pid + "\\n");
fs.writeFileSync("omgeving.json", JSON.stringify(process.env));
log("start");
process.on("exit", () => log("eind"));
if (g.kind) {
    const kind = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: ["ignore", "inherit", "inherit"] });
    fs.writeFileSync("kind.pid", String(kind.pid)); kind.unref();
}
if (g.hangt) { process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); }
else if (process.argv[2] === "app-server") {
    require("readline").createInterface({ input: process.stdin }).on("line", regel => {
        const { id } = JSON.parse(regel);
        if (id === 1) console.log('{"method":"configWarning","params":{}}\\ngeen json\\n{"id":1,"result":{}}');
        else if (id) console.log(JSON.stringify(g.antwoorden[id]));
    });
} else {
    const uit = g[process.argv[2]];
    setTimeout(() => { process.stdout.write(uit.stdout); process.stderr.write(uit.stderr); process.exitCode = uit.code; }, g.wacht ?? 0);
}
`;

async function opstelling(t, { codex = {}, agy = {}, meter = {}, aan = true } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meters-test-")), log = path.join(dir, "log");
    const programma = path.join(dir, "nep.cjs");
    fs.writeFileSync(programma, NEP, { mode: 0o755 });
    fs.writeFileSync(log, "");
    const gedrag = {
        codex: { antwoorden: { 2: codexAccount(), 3: codexLimiet({ rateLimitResetCredits: { availableCount: 0, credits: [] } }, { resetsAt: null }) }, ...codex },
        agy: { login: { code: 0, stdout: `Signed in as ${MAIL} (Google OAuth).\n`, stderr: "" }, usage: agyUsage(), ...agy }
    };
    const zet = (naam, wijziging) => fs.writeFileSync(path.join(dir, naam, "gedrag.json"),
        JSON.stringify(Object.assign(gedrag[naam], wijziging, { naam, log })));
    for (const naam of ["codex", "agy"]) { fs.mkdirSync(path.join(dir, naam)); zet(naam, {}); }
    const meters = [
        { account: "account2", soort: "codex", programma, profielmap: path.join(dir, "codex"), account_hash: accountHash(WERKRUIMTE), aan, ...meter },
        { account: "antigravity-rob", soort: "antigravity", programma, profielmap: path.join(dir, "agy"), account_hash: accountHash(MAIL), aan, ...meter }];
    const klok = { nu: NU }, historyFile = path.join(dir, "historie.sqlite");
    const config = { accounts: [], backup_map: path.join(dir, "backup"), toegestaan: ["127.0.0.1"], meters };
    const store = createStore(config, { dbUrl: "https://fake.invalid", binId: "b", pairingKey: "k" },
        { fetchImpl: async () => { throw new Error("offline"); }, historyFile, clock: () => klok.nu });
    const server = createServer({ config, token: TOKEN, store });
    const port = await new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        await store.close();
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const post = (token = TOKEN) => fetch(`http://127.0.0.1:${port}/v1/meting`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    return { dir, klok, store, zet, post,
        meet: async () => (await (await post()).json()).meters.map(m => [m.account, m.uitkomst, m.foutcode]),
        log: () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(r => r.split(" ")),
        async rijen(sql) {
            const { DatabaseSync } = await import("node:sqlite");
            const db = new DatabaseSync(historyFile, { timeout: 5000 });
            try { return db.prepare(sql).all().map(rij => ({ ...rij })); } finally { db.close(); }
        } };
}
const leeft = pid => { try { process.kill(pid, 0); return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, "utf8")); } catch { return false; } };
const GEMETEN = [["account2", "gemeten", null], ["antigravity-rob", "gemeten", null]];

test("measurement: both meters fill the tables under their own source, in a bare environment", linux, async t => {
    process.env.METERS_TEST_GEHEIM = "x";
    t.after(() => { delete process.env.METERS_TEST_GEHEIM; });
    const f = await opstelling(t);
    assert.deepEqual(await f.meet(), GEMETEN);
    const op = "2026-12-31T12:00:00.000000Z";
    assert.deepEqual(await f.rijen("SELECT account, dienst, venster, gebruikt_pct, gemeten_op, pc, bron FROM limieten ORDER BY account, venster"), [
        ["account2", "chatgpt", "week", 77, "codex-cli"], ["antigravity-rob", "antigravity", "3p:5u", 0, "agy-cli"],
        ["antigravity-rob", "antigravity", "3p:week", 100, "agy-cli"], ["antigravity-rob", "antigravity", "gemini:5u", 4.35, "agy-cli"],
        ["antigravity-rob", "antigravity", "gemini:week", 78.76, "agy-cli"]
    ].map(([account, dienst, venster, gebruikt_pct, bron]) => ({ account, dienst, venster, gebruikt_pct, gemeten_op: op, pc: os.hostname(), bron })));
    assert.deepEqual(await f.rijen("SELECT account, aantal, items_json, bron FROM tegoeden"), [{ account: "account2", aantal: 0, items_json: "[]", bron: "codex-cli" }]);
    assert.deepEqual(await f.rijen("SELECT laatst_geprobeerd AS p, laatst_gelukt AS g, foutcode AS f FROM meterstand"), [{ p: op, g: op, f: null }, { p: op, g: op, f: null }]);
    // The old route does not see them.
    assert.deepEqual((await f.store.verloop()).metingen, []);
    assert.deepEqual((await f.store.usage()).accounts, []);
    const omgeving = JSON.parse(fs.readFileSync(path.join(f.dir, "codex", "omgeving.json"), "utf8"));
    assert.deepEqual(Object.keys(omgeving).sort(), ["CODEX_HOME", "HOME", "LANG", "PATH", "USAGE_METER_ID"]);
    assert.equal(omgeving.HOME, path.join(f.dir, "codex"));
});

test("measurement: not signed in, wrong account and unreadable output store a code and no figure", linux, async t => {
    const f = await opstelling(t, {
        codex: { antwoorden: { 2: codexAccount(null), 3: { id: 3, error: { message: "authentication required" } } } },
        agy: { login: { code: 1, stdout: "", stderr: "Error: not signed in; run 'agy login' to sign in" } } });
    const stap = async (codexUit, agyUit) => {
        f.klok.nu += 1000;
        assert.deepEqual(await f.meet(), [["account2", "mislukt", codexUit], ["antigravity-rob", "mislukt", agyUit]]);
        assert.deepEqual(await f.rijen("SELECT foutcode, laatst_gelukt FROM meterstand ORDER BY account"),
            [codexUit, agyUit].map(foutcode => ({ foutcode, laatst_gelukt: null })));
        assert.deepEqual(await f.rijen("SELECT account FROM limieten UNION ALL SELECT account FROM tegoeden"), []);
    };
    await stap("login", "login");
    f.zet("codex", { antwoorden: { 2: codexAccount(), 3: codexLimiet({ accountId: "andere-werkruimte" }) } });
    f.zet("agy", { login: { code: 0, stdout: "Signed in as ander@example.invalid (Google OAuth).", stderr: "" } });
    await stap("verkeerd-account", "verkeerd-account");
    f.zet("codex", { antwoorden: { 2: codexAccount(), 3: codexLimiet({}, { usedPercent: "?" }) } });
    f.zet("agy", { login: { code: 0, stdout: `Signed in as ${MAIL} (Google OAuth).`, stderr: "" }, usage: { code: 0, stdout: "kapot", stderr: "" } });
    await stap("onleesbaar", "onleesbaar");
});

test("measurement: without an expected account, folder or program nothing is stored", linux, async t => {
    for (const [meter, foutcode] of [[{ account_hash: undefined }, "account-niet-ingesteld"], [{ programma: "/bestaat/niet" }, "programma"]]) {
        const f = await opstelling(t, { meter });
        assert.deepEqual(await f.meet(), GEMETEN.map(([account]) => [account, "mislukt", foutcode]));
        assert.deepEqual(await f.rijen("SELECT * FROM limieten"), []);
    }
    const f = await opstelling(t);
    fs.rmSync(path.join(f.dir, "codex"), { recursive: true });
    assert.deepEqual((await f.meet())[0], ["account2", "mislukt", "profielmap"]);
});

test("measurement: a hanging program is stopped, children included, and the next meter still runs", linux, async t => {
    const f = await opstelling(t, { codex: { hangt: true, kind: true }, agy: { kind: true }, meter: { tijdslimiet_s: 1 } });
    assert.deepEqual(await f.meet(), [["account2", "mislukt", "timeout"], GEMETEN[1]]);
    const pids = [...f.log().map(r => Number(r[2])), ...["codex", "agy"].map(n => Number(fs.readFileSync(path.join(f.dir, n, "kind.pid"), "utf8")))];
    assert.ok(pids.length >= 5);
    assert.deepEqual(pids.filter(leeft), [], "no process left");
});

test("measurement: two requests share one run, programs run one by one, and 5 minutes without a repeat", linux, async t => {
    const f = await opstelling(t, { agy: { wacht: 200 } });
    const antwoorden = await Promise.all([f.meet(), f.meet()]);
    assert.deepEqual(antwoorden, [GEMETEN, GEMETEN]);
    const regels = f.log().map(([soort, naam]) => `${soort} ${naam}`);
    assert.deepEqual(regels, ["start codex", "eind codex", "start agy", "eind agy", "start agy", "eind agy"]);
    f.klok.nu += 5 * 60000 - 1;
    assert.deepEqual(await f.meet(), GEMETEN.map(([account]) => [account, "recent", null]));
    assert.equal(f.log().length, 6);
    f.klok.nu += 1;
    assert.deepEqual(await f.meet(), GEMETEN);
    assert.equal(f.log().length, 12);
    // A failed attempt is no measurement: the next request tries again.
    f.klok.nu += 6 * 60000;
    f.zet("codex", { antwoorden: { 2: codexAccount(null), 3: { id: 3, error: {} } } });
    assert.deepEqual((await f.meet())[0], ["account2", "mislukt", "login"]);
    f.zet("codex", { antwoorden: { 2: codexAccount(), 3: codexLimiet() } });
    f.klok.nu += 1000;
    assert.deepEqual(await f.meet(), [GEMETEN[0], ["antigravity-rob", "recent", null]]);
});

test("HTTP meting: only on POST with the read token, no account data in the answer, off means off", linux, async t => {
    const f = await opstelling(t);
    assert.equal((await f.post("verkeerd")).status, 401);
    await f.store.usage();
    assert.deepEqual(f.log(), [], "reading usage never starts a meter");
    const tekst = await (await f.post()).text();
    for (const geheim of [MAIL, WERKRUIMTE, accountHash(MAIL), accountHash(WERKRUIMTE)]) assert.ok(!tekst.includes(geheim));
    const uit = await opstelling(t, { aan: false });
    const antwoord = await uit.post();
    assert.equal(antwoord.status, 200);
    assert.deepEqual(await antwoord.json(), { meters: [] });
    assert.deepEqual(uit.log(), []);
});
