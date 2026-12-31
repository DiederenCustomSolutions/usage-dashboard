// node --test agent-api/test/meters.test.mjs
// Made-up output only. The tests that start programs need Linux with a systemd user session.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { accountHash, createMeters, geldigeMeters, leesAgy, leesAgyAccount, leesCodex } from "../meters.mjs";
import { createServer, createStore } from "../server.mjs";

const NU = Date.parse("2026-12-31T12:00:00Z"), SEC = NU / 1000;
const linux = { skip: process.platform !== "linux" && "start echte systemd-eenheden; dat kan alleen op Linux" };
// Own account names, so the units of a live service on the same machine are never touched.
const ACC = `proef${process.pid}a`, AGY = `proef${process.pid}b`;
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
    { buckets: [{ id: "3p-weekly", remaining_fraction: 0, reset_time: "2027-01-02T09:03:23Z" }, { id: "3p-5h", remaining_fraction: 1 }] }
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
    for (const week of [{ usedPercent: "77" }, { usedPercent: 101 }, { usedPercent: -1 }, { usedPercent: null }, { usedPercent: undefined }, { resetsAt: undefined },
        { windowDurationMins: undefined }, { windowDurationMins: 60 }, { resetsAt: NU }, { resetsAt: "morgen" }]) {
        assert.throws(() => leesCodex(codexAccount(), codexLimiet({}, week), NU).lees(), code("onleesbaar"), JSON.stringify(week));
    }
    assert.throws(() => leesCodex(codexAccount(), codexLimiet({ rateLimits: { primary: null, secondary: null } }), NU).lees(), code("onleesbaar"));
    for (const over of [{ rateLimits: undefined }, { rateLimits: { primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: null } } },
        { rateLimitResetCredits: undefined }, { rateLimitResetCredits: { availableCount: -1, credits: [] } }, { rateLimitResetCredits: { availableCount: 1 } },
        { rateLimitResetCredits: { availableCount: 1, credits: [{ status: "available" }] } }, { rateLimitResetCredits: { availableCount: 1, credits: [{}] } }]) {
        assert.throws(() => leesCodex(codexAccount(), codexLimiet(over), NU).lees(), code("onleesbaar"), JSON.stringify(over));
    }
});

test("agy reader: four windows, used instead of remaining, no reset at a full limit", () => {
    assert.deepEqual(leesAgy(agyUsage(), NU).limieten, [
        { venster: "gemini:5u", gebruikt_pct: 4.35, reset_op: "2026-12-31T17:48:45.000000Z" },
        { venster: "gemini:week", gebruikt_pct: 78.76, reset_op: "2027-01-01T10:25:21.000000Z" },
        { venster: "3p:5u", gebruikt_pct: 0, reset_op: null },
        { venster: "3p:week", gebruikt_pct: 100, reset_op: "2027-01-02T09:03:23.000000Z" }]);
    assert.equal(leesAgyAccount({ code: 0, stdout: `Signed in as ${MAIL} (Google OAuth).\n`, stderr: "" }), MAIL);
});

test("agy reader: login, unknown account and doubtful figures give a code", () => {
    assert.throws(() => leesAgyAccount({ code: 1, stdout: "", stderr: "Error: not signed in; run 'agy login' to sign in" }), code("login"));
    assert.throws(() => leesAgyAccount({ code: 1, stdout: "", stderr: "no network" }), code("programma"));
    assert.throws(() => leesAgyAccount({ code: 0, stdout: "Signed in.", stderr: "" }), code("account-onbekend"));
    assert.throws(() => leesAgy({ code: 1, stdout: "", stderr: "Error: Please sign in to view account usage." }, NU), code("login"));
    assert.throws(() => leesAgy({ code: 0, stdout: "Weekly: 21%", stderr: "" }, NU), code("onleesbaar"));
    for (const fout of [{ remaining_fraction: undefined }, { remaining_fraction: null }, { remaining_fraction: "0.5" }, { remaining_fraction: 1.2 },
        { remaining_fraction: -0.1 }, { id: "nieuw" }, { reset_time: undefined }, { reset_time: "Jan 1, 5am" }, { reset_time: "2027-02-30T10:00:00Z" },
        { reset_time: "2027-01-01T24:00:00Z" }, { reset_time: "2027-01-01T10:60:00Z" }, { reset_time: "0001-01-01T00:00:00Z" }]) {
        assert.throws(() => leesAgy(agyUsage(b => b.id === "gemini-5h" ? { ...b, ...fout } : b), NU), code("onleesbaar"), JSON.stringify(fout));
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
    // Leaves the session, clears its environment, hides itself in /proc and keeps the output open.
    const kind = spawn("/usr/bin/python3", ["-c", "import ctypes,time; ctypes.CDLL(None).prctl(4,0,0,0,0); open('klaar','w').close(); time.sleep(60)"],
        { detached: true, stdio: ["ignore", "inherit", "inherit"], env: {} });
    fs.writeFileSync("kind.pid", String(kind.pid)); kind.unref();
    while (!fs.existsSync("klaar"));
}
if (g.eenheid) {
    // A process of someone else, in its own unit, that shares this output channel.
    spawn("/usr/bin/systemd-run", ["--user", "--pipe", "--collect", "--expand-environment=no", "--unit=" + g.eenheid, "--working-directory=" + process.cwd(),
        "/bin/sh", "-c", "echo $$ > kind.pid.deel; mv kind.pid.deel kind.pid; exec sleep 60"],
        { detached: true, stdio: ["ignore", "inherit", "inherit"], env: { XDG_RUNTIME_DIR: "/run/user/" + process.getuid() } }).unref();
    while (!fs.existsSync("kind.pid"));
}
if (g.geheugen) Buffer.alloc(1200 * 2 ** 20, 1);
if (g.vloed) { const vol = () => { while (process.stdout.write("x".repeat(65536))); process.stdout.once("drain", vol); }; vol(); return; }
if (g.stopt) process.exit(3);
if (g.hangt) { process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); }
else if (process.argv[2] === "app-server") {
    // volgorde "eerst": both answers, then the error. "daarna": the error, then both answers while systemd stops the unit.
    const geheugenOp = () => spawn("/usr/bin/python3", ["-c", "bytearray(1200 * 2**20)"], { stdio: "ignore" });
    const stuk = () => { if (g.fout === "oom-kill") geheugenOp(); setInterval(() => {}, 1000); };
    const uitgesteld = [];
    const antwoord = klaar => process.stdout.write(uitgesteld.join(""), klaar);
    if (g.volgorde) process.on("SIGTERM", () => g.volgorde === "daarna" ? antwoord(() => process.exit(0)) : process.exit(0));
    require("readline").createInterface({ input: process.stdin }).on("line", regel => {
        const { id } = JSON.parse(regel);
        if (id === 1) console.log('{"method":"configWarning","params":{}}\\ngeen json\\n{"id":1,"result":{}}');
        else if (id && !g.volgorde) console.log(JSON.stringify(g.antwoorden[id]));
        else if (id && uitgesteld.push(JSON.stringify(g.antwoorden[id]) + "\\n") === 2) g.volgorde === "eerst" ? antwoord(stuk) : stuk();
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
        { account: ACC, soort: "codex", programma, profielmap: path.join(dir, "codex"), account_hash: accountHash(WERKRUIMTE), aan, ...meter },
        { account: AGY, soort: "antigravity", programma, profielmap: path.join(dir, "agy"), account_hash: accountHash(MAIL), aan, ...meter }];
    const klok = { nu: NU }, historyFile = path.join(dir, "historie.sqlite");
    const config = { accounts: [], backup_map: path.join(dir, "backup"), toegestaan: ["127.0.0.1"], meters };
    const store = createStore(config, { dbUrl: "https://fake.invalid", binId: "b", pairingKey: "k" },
        { fetchImpl: async () => { throw new Error("offline"); }, historyFile, clock: () => klok.nu });
    const server = createServer({ config, token: TOKEN, store });
    const port = await new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
    t.after(async () => {
        server.closeAllConnections();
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
const kindPid = (f, naam) => Number(fs.readFileSync(path.join(f.dir, naam, "kind.pid"), "utf8"));
// A slot that stays taken must fail the test, not hang it.
const binnen = (belofte, ms) => { let klok; return Promise.race([belofte, new Promise((_, nee) => { klok = setTimeout(() => nee(new Error("meetslot blijft bezet")), ms); })]).finally(() => clearTimeout(klok)); };
const systemctl = (...args) => execFileSync("systemctl", ["--user", ...args], { encoding: "utf8" });
const eenheden = () => systemctl("list-units", "--all", "--plain", "--no-legend", `usage-meter-proef${process.pid}*`);
const GEMETEN = [[ACC, "gemeten", null], [AGY, "gemeten", null]];

test("measurement: both meters fill the tables under their own source, in a bare environment", linux, async t => {
    process.env.METERS_TEST_GEHEIM = "x";
    t.after(() => { delete process.env.METERS_TEST_GEHEIM; });
    const f = await opstelling(t);
    assert.deepEqual(await f.meet(), GEMETEN);
    const op = "2026-12-31T12:00:00.000000Z";
    assert.deepEqual(await f.rijen("SELECT account, dienst, venster, gebruikt_pct, gemeten_op, pc, bron FROM limieten ORDER BY account, venster"), [
        [ACC, "chatgpt", "week", 77, "codex-cli"], [AGY, "antigravity", "3p:5u", 0, "agy-cli"],
        [AGY, "antigravity", "3p:week", 100, "agy-cli"], [AGY, "antigravity", "gemini:5u", 4.35, "agy-cli"],
        [AGY, "antigravity", "gemini:week", 78.76, "agy-cli"]
    ].map(([account, dienst, venster, gebruikt_pct, bron]) => ({ account, dienst, venster, gebruikt_pct, gemeten_op: op, pc: os.hostname(), bron })));
    assert.deepEqual(await f.rijen("SELECT account, aantal, items_json, bron FROM tegoeden"), [{ account: ACC, aantal: 0, items_json: "[]", bron: "codex-cli" }]);
    assert.deepEqual(await f.rijen("SELECT laatst_geprobeerd AS p, laatst_gelukt AS g, foutcode AS f FROM meterstand"), [{ p: op, g: op, f: null }, { p: op, g: op, f: null }]);
    // The old route does not see them.
    assert.deepEqual((await f.store.verloop()).metingen, []);
    assert.deepEqual((await f.store.usage()).accounts, []);
    const omgeving = JSON.parse(fs.readFileSync(path.join(f.dir, "codex", "omgeving.json"), "utf8"));
    assert.deepEqual(Object.keys(omgeving).sort(), ["CODEX_HOME", "HOME", "LANG", "PATH"]);
    assert.equal(omgeving.HOME, path.join(f.dir, "codex"));
});

test("antigravity: the keyring as always; only a login made through the app uses its own folder", linux, async t => {
    const omgeving = f => JSON.parse(fs.readFileSync(path.join(f.dir, "agy", "omgeving.json"), "utf8"));
    const f = await opstelling(t);
    assert.deepEqual(await f.meet(), GEMETEN);
    const { HOME, ...oud } = omgeving(f);
    assert.equal(HOME, path.join(f.dir, "agy"));
    assert.deepEqual(oud, { AGY_CLI_DISABLE_AUTO_UPDATE: "true", LANG: "C.UTF-8", PATH: "/usr/bin:/bin" });
    const app = await opstelling(t, { meter: { bestandslogin: true } });
    assert.deepEqual(await app.meet(), GEMETEN);
    assert.equal(omgeving(app).AGY_CLI_FORCE_FILE_TOKEN_STORAGE, "1");
    assert.equal(omgeving(app).DBUS_SESSION_BUS_ADDRESS, "unix:path=/dev/null");
});

test("measurement: not signed in, wrong account and unreadable output store a code and no figure", linux, async t => {
    const f = await opstelling(t, {
        codex: { antwoorden: { 2: codexAccount(null), 3: { id: 3, error: { message: "authentication required" } } } },
        agy: { login: { code: 1, stdout: "", stderr: "Error: not signed in; run 'agy login' to sign in" } } });
    const stap = async (codexUit, agyUit) => {
        f.klok.nu += 1000;
        assert.deepEqual(await f.meet(), [[ACC, "mislukt", codexUit], [AGY, "mislukt", agyUit]]);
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
    for (const [meter, foutcode] of [[{ account_hash: undefined }, "account-niet-ingesteld"], [{ programma: "/bestaat/niet" }, "start"]]) {
        const f = await opstelling(t, { meter });
        assert.deepEqual(await f.meet(), GEMETEN.map(([account]) => [account, "mislukt", foutcode]));
        assert.deepEqual(await f.rijen("SELECT * FROM limieten"), []);
    }
    const f = await opstelling(t);
    fs.rmSync(path.join(f.dir, "codex"), { recursive: true });
    assert.deepEqual((await f.meet())[0], [ACC, "mislukt", "profielmap"]);
});

test("measurement: a hanging program is stopped, children included, and the next meter still runs", linux, async t => {
    const f = await opstelling(t, { codex: { hangt: true, kind: true }, agy: { kind: true }, meter: { tijdslimiet_s: 1 } });
    assert.deepEqual(await f.meet(), [[ACC, "mislukt", "timeout"], GEMETEN[1]]);
    const pids = [...f.log().map(r => Number(r[2])), ...["codex", "agy"].map(n => kindPid(f, n))];
    assert.ok(pids.length >= 5);
    assert.deepEqual(pids.filter(leeft), [], "no process left");
    assert.equal(eenheden(), "", "no unit left");
});

test("measurement: a timeout or oom-kill from systemd wins over complete output, in both orders", linux, async t => {
    // The memory cases get ample time: on a busy machine the time limit would otherwise come first.
    for (const [fout, foutcode, tijdslimiet_s] of [["timeout", "timeout", 1], ["oom-kill", "geheugen", 20]]) {
        const f = await opstelling(t, { meter: { tijdslimiet_s } });
        for (const volgorde of ["eerst", "daarna"]) {
            f.zet("codex", { fout, volgorde });
            assert.deepEqual((await binnen(f.meet(), 25000))[0], [ACC, "mislukt", foutcode], `${fout} ${volgorde}`);
            assert.deepEqual(await f.rijen(`SELECT account FROM limieten WHERE account = '${ACC}' UNION ALL SELECT account FROM tegoeden`), []);
            f.klok.nu += 1000;
        }
        // Normal end after complete output: measured, and right after a failure, so no five minutes of waiting.
        f.zet("codex", { fout: null, volgorde: null });
        assert.deepEqual((await binnen(f.meet(), 25000))[0], GEMETEN[0]);
    }
    assert.equal(eenheden(), "");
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
    assert.deepEqual((await f.meet())[0], [ACC, "mislukt", "login"]);
    f.zet("codex", { antwoorden: { 2: codexAccount(), 3: codexLimiet() } });
    f.klok.nu += 1000;
    assert.deepEqual(await f.meet(), [GEMETEN[0], [AGY, "recent", null]]);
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

test("measurement: a detached, hidden child disappears with its unit", linux, async t => {
    const f = await opstelling(t, { codex: { kind: true }, agy: { kind: true } });
    assert.deepEqual(await binnen(f.meet(), 8000), GEMETEN);
    assert.deepEqual(["codex", "agy"].map(n => kindPid(f, n)).filter(leeft), []);
});

test("measurement: a process of someone else on the same output channel stays alive and does not hold the slot", linux, async t => {
    const eenheid = `vreemd-proef${process.pid}.service`;
    t.after(() => systemctl("stop", eenheid));
    const f = await opstelling(t, { codex: { eenheid } });
    assert.deepEqual(await binnen(f.meet(), 8000), GEMETEN);
    assert.ok(leeft(kindPid(f, "codex")));
    assert.equal(eenheden(), "");
});

test("measurement: while a unit of the account exists there is no figure and no new start; the rest goes on", linux, async t => {
    // Same name pattern as the meter, so for the service this is a unit of its own that does not stop.
    const eenheid = `usage-meter-${ACC}-deadbeef.service`;
    t.after(() => { try { systemctl("stop", eenheid); } catch { /* stopped below */ } });
    const f = await opstelling(t, { codex: { eenheid } });
    const vast = [[ACC, "mislukt", "niet-gestopt"], GEMETEN[1]];
    const lopend = binnen(f.meet(), 12000);
    assert.deepEqual((await f.store.usage()).accounts, [], "the service answers meanwhile");
    assert.deepEqual(await lopend, vast);
    assert.deepEqual(await f.rijen(`SELECT * FROM limieten WHERE account = '${ACC}'`), []);
    const starts = f.log().length;
    f.klok.nu += 1000;
    assert.deepEqual(await binnen(f.meet(), 8000), [vast[0], [AGY, "recent", null]]);
    assert.equal(f.log().length, starts, "not started again");
    systemctl("stop", eenheid);
    f.zet("codex", { eenheid: null });
    f.klok.nu += 1000;
    assert.deepEqual((await binnen(f.meet(), 8000))[0], GEMETEN[0]);
});

test("measurement: every failed ending frees the slot and leaves no process", linux, async t => {
    const f = await opstelling(t);
    const goed = path.join(f.dir, "nep.cjs");
    for (const [gedrag, foutcode] of [[{ vloed: true }, "onleesbaar"], [{ vloed: false, geheugen: true }, "geheugen"],
        [{ geheugen: false, stopt: true }, "programma"]]) {
        f.zet("codex", gedrag);
        assert.deepEqual((await binnen(f.meet(), 8000))[0], [ACC, "mislukt", foutcode]);
        f.klok.nu += 1000;
    }
    f.zet("codex", { stopt: false });
    fs.chmodSync(goed, 0o644);
    assert.deepEqual((await binnen(f.meet(), 8000))[0], [ACC, "mislukt", "start"]);
    f.klok.nu += 1000;
    fs.writeFileSync(goed, "#!/bestaat/niet\n");
    fs.chmodSync(goed, 0o755);
    assert.deepEqual((await binnen(f.meet(), 8000))[0], [ACC, "mislukt", "start"]);
    fs.writeFileSync(goed, NEP);
    f.klok.nu += 1000;
    assert.deepEqual((await binnen(f.meet(), 8000))[0], GEMETEN[0]);
    assert.deepEqual(f.log().map(r => Number(r[2])).filter(leeft), []);
});

test("measurement: a program that cannot be started for lack of file handles does not take the service down", linux, async t => {
    const f = await opstelling(t);
    await f.store.meet();
    f.klok.nu += 6 * 60000;
    const open = [];
    // Reserve every free handle, then ask directly: the answer needs no new connection.
    try { for (;;) open.push(fs.openSync("/dev/null")); } catch (error) { assert.equal(error.code, "EMFILE"); }
    let uit;
    try { uit = await binnen(f.store.meet(), 8000); } finally { open.forEach(fd => fs.closeSync(fd)); }
    assert.ok(uit.fout || uit.meters.every(m => m.foutcode === "start"), JSON.stringify(uit));
    f.klok.nu += 1000;
    const later = await binnen(f.store.meet(), 8000);
    assert.ok(later.fout || later.meters.every(m => m.foutcode === null));
});

test("measurement: a failed save is reported, stores no success and frees the slot", linux, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meters-test-")), profielmap = path.join(dir, "agy"), programma = path.join(dir, "nep.cjs");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(profielmap);
    fs.writeFileSync(programma, NEP, { mode: 0o755 });
    fs.writeFileSync(path.join(profielmap, "gedrag.json"), JSON.stringify({ naam: "agy", log: path.join(dir, "log"),
        login: { code: 0, stdout: `Signed in as ${MAIL} (Google OAuth).`, stderr: "" }, usage: agyUsage() }));
    let stuk = () => ({ fout: "geen historie" });
    const tabellen = [];
    const { meet } = createMeters([{ account: AGY, soort: "antigravity", programma, profielmap, account_hash: accountHash(MAIL), aan: true }],
        { meterstand: async () => ({ rijen: [] }), inname: ({ tabel }) => { tabellen.push(tabel); return stuk(); } }, { clock: () => NU });
    assert.equal((await binnen(meet(), 8000)).meters[0].foutcode, "opslag");
    assert.deepEqual(tabellen, ["limieten"], "no meterstand after a failed save");
    stuk = () => { throw new Error("weg"); };
    assert.equal((await binnen(meet(), 8000)).meters[0].foutcode, "opslag");
    stuk = () => ({ nieuw: 1 });
    assert.equal((await binnen(meet(), 8000)).meters[0].uitkomst, "gemeten");
});
