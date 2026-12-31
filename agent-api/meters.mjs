// Meters: official CLIs that report the limits of one account, each in its own profile folder.
// A measurement only runs on request (meet); no timers. Raw output holds account data: it never leaves
// this file, callers get rows or an error code.
// Trial without a database: node agent-api/meters.mjs proef <config.json>
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NIET_OPNIEUW_MS = 5 * 60000;
const TIJDSLIMIET_S = 30;
const NETJES_STOPPEN_MS = 2000;
const MAX_UITVOER = 1024 * 1024;

class MeterFout extends Error {
    constructor(code) { super(code); this.code = code; }
}
const eis = (ok, code = "onleesbaar") => { if (!ok) throw new MeterFout(code); };
const json = text => { try { return JSON.parse(text); } catch { throw new MeterFout("onleesbaar"); } };
export const accountHash = identiteit => createHash("sha256").update(identiteit.trim().toLowerCase()).digest("hex");

// ---------------------------------------------------------------------------
// Readers: output to rows, or an error code. Any doubt gives no figure at all.

const CODEX_VENSTERS = new Map([[300, "5u"], [10080, "week"]]);
const AGY_VENSTERS = { "gemini-5h": "gemini:5u", "gemini-weekly": "gemini:week", "3p-5h": "3p:5u", "3p-weekly": "3p:week" };

// Unix seconds; refuses milliseconds and other values that cannot be a reset or an expiry date.
function unixTijd(seconden, nu) {
    if (seconden === null || seconden === undefined) return null;
    eis(Number.isInteger(seconden) && Math.abs(seconden * 1000 - nu) < 400 * 86400e3);
    return new Date(seconden * 1000).toISOString();
}

export function leesCodex(accountAntwoord, limietAntwoord, nu) {
    const account = accountAntwoord.result?.account;
    eis(account !== undefined);
    eis(account !== null, "login");
    eis(account.type === "chatgpt", "verkeerd-account");
    if (limietAntwoord.error) {
        throw new MeterFout(/authenticat|unauthori[sz]ed|\b401\b|sign in|log ?in/i.test(String(limietAntwoord.error.message)) ? "login" : "programma");
    }
    const result = limietAntwoord.result;
    eis(result && typeof result === "object");
    // The account that belongs to these figures. An e-mail address will not do: one address can have several workspaces.
    eis(typeof result.accountId === "string" && result.accountId, "account-onbekend");
    return { identiteit: result.accountId, lees() {
        const stand = result.rateLimitsByLimitId?.codex ?? result.rateLimits;
        // By length, not by name: KB PRO has its week in primary.
        const limieten = [stand?.primary, stand?.secondary].filter(venster => venster != null).map(venster => {
            const { usedPercent: pct, windowDurationMins, resetsAt } = venster;
            eis(CODEX_VENSTERS.has(windowDurationMins) && Number.isFinite(pct) && pct >= 0 && pct <= 100);
            return { venster: CODEX_VENSTERS.get(windowDurationMins), gebruikt_pct: pct, reset_op: unixTijd(resetsAt, nu) };
        });
        eis(limieten.length && new Set(limieten.map(l => l.venster)).size === limieten.length);
        const credits = result.rateLimitResetCredits;
        if (credits == null) return { limieten, tegoeden: null };
        eis(Number.isSafeInteger(credits.availableCount) && credits.availableCount >= 0
            && (credits.credits == null || (Array.isArray(credits.credits) && credits.credits.length <= 100)));
        // Same shape as the extension stores; no ids.
        const items = credits.credits?.filter(c => c?.status === "available").map(c => {
            const verloopt = unixTijd(c.expiresAt, nu);
            return { title: typeof c.title === "string" ? c.title.slice(0, 200) : "", expiresAt: verloopt && Date.parse(verloopt) };
        }) ?? null;
        return { limieten, tegoeden: { aantal: credits.availableCount, items } };
    } };
}

const agyLogin = tekst => /not signed in|please sign in/i.test(tekst);

export function leesAgyAccount({ code, stdout, stderr }) {
    if (code !== 0) throw new MeterFout(agyLogin(stdout + stderr) ? "login" : "programma");
    const adres = /^Signed in as ([^\s@]+@[^\s@]+)(?: |\.?$)/m.exec(stdout)?.[1];
    eis(adres, "account-onbekend");
    return adres.replace(/\.$/, "");
}

export function leesAgy({ code, stdout, stderr }) {
    if (code !== 0) throw new MeterFout(agyLogin(stdout + stderr) ? "login" : "programma");
    const antwoord = json(stdout), groepen = antwoord?.command?.data?.groups;
    eis(antwoord.status === "SUCCESS" && antwoord.command.name === "usage" && Array.isArray(groepen));
    const buckets = groepen.flatMap(groep => Array.isArray(groep?.buckets) ? groep.buckets : []);
    const limieten = Object.entries(AGY_VENSTERS).map(([id, venster]) => {
        const gevonden = buckets.filter(b => b?.id === id);
        eis(gevonden.length === 1);
        const { remaining_fraction: over, reset_time: reset } = gevonden[0];
        eis(Number.isFinite(over) && over >= 0 && over <= 1);
        // A full limit has no reset time.
        eis(reset == null || (typeof reset === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(reset)
            && Number.isFinite(Date.parse(reset))));
        return { venster, gebruikt_pct: Math.round((1 - over) * 1e4) / 100, reset_op: reset == null ? null : new Date(reset).toISOString() };
    });
    return { limieten, tegoeden: null };
}

// ---------------------------------------------------------------------------
// Runner: bare environment, hard time limit, and nothing stays behind.

// A child may leave the process group (setsid); the marker in its environment still finds it. Linux only.
function stopAchterblijvers(merk) {
    for (let ronde = 0; ronde < 5; ronde++) {
        let gevonden = false, pids;
        try { pids = fs.readdirSync("/proc").filter(naam => /^\d+$/.test(naam)); } catch { return; }
        for (const pid of pids) {
            try {
                if (!fs.readFileSync(`/proc/${pid}/environ`, "latin1").includes(merk)) continue;
                process.kill(Number(pid), "SIGKILL");
                gevonden = true;
            } catch { /* gone, or not ours */ }
        }
        if (!gevonden) return;
    }
}

// gesprek(regel, schrijf) handles one output line and returns true when the conversation is complete.
function draai(meter, args, { omgeving = {}, gesprek, begin = [] } = {}) {
    return new Promise((resolve, reject) => {
        const merk = `USAGE_METER_ID=${randomUUID()}`;
        const child = spawn(meter.programma, args, {
            cwd: meter.profielmap, detached: true, stdio: [gesprek ? "pipe" : "ignore", "pipe", "pipe"],
            env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", HOME: meter.profielmap, ...omgeving, USAGE_METER_ID: merk.split("=")[1] }
        });
        let stdout = "", stderr = "", rest = "", grootte = 0, reden = null, compleet = false, hard;
        const groep = signaal => { try { process.kill(-child.pid, signaal); } catch { /* already gone */ } };
        const stop = () => {
            groep("SIGTERM");
            hard ??= setTimeout(() => groep("SIGKILL"), NETJES_STOPPEN_MS);
        };
        const breekAf = code => { if (!compleet && !reden) { reden = code; stop(); } };
        const limiet = setTimeout(() => breekAf("timeout"), (meter.tijdslimiet_s ?? TIJDSLIMIET_S) * 1000);
        const schrijf = bericht => child.stdin.write(JSON.stringify(bericht) + "\n");
        const lees = (deel, isFout) => {
            grootte += deel.length;
            if (grootte > MAX_UITVOER) return breekAf("onleesbaar");
            if (isFout) { stderr += deel; return; }
            stdout += deel;
            if (!gesprek || reden || compleet) return;
            const regels = (rest + deel).split("\n");
            rest = regels.pop();
            for (const regel of regels) {
                if (!gesprek(regel, schrijf)) continue;
                compleet = true;
                clearTimeout(limiet);
                child.stdin.end();
                hard = setTimeout(() => { hard = null; stop(); }, NETJES_STOPPEN_MS);
                return;
            }
        };
        child.stdout.setEncoding("utf8").on("data", deel => lees(deel, false));
        child.stderr.setEncoding("utf8").on("data", deel => lees(deel, true));
        child.stdin?.on("error", () => { /* the program stopped early; exit handles it */ });
        child.on("error", () => { clearTimeout(limiet); clearTimeout(hard); reject(new MeterFout("programma")); });
        child.on("exit", () => {
            clearTimeout(limiet); clearTimeout(hard);
            groep("SIGKILL");
            stopAchterblijvers(merk);
        });
        child.on("close", code => {
            if (reden) reject(new MeterFout(reden));
            else if (gesprek && !compleet) reject(new MeterFout("programma"));
            else resolve({ code, stdout, stderr });
        });
        if (gesprek) begin.forEach(schrijf);
    });
}

const soorten = {
    codex: {
        dienst: "chatgpt", bron: "codex-cli",
        async meet(meter) {
            const antwoorden = {};
            // Without plugins: otherwise every start downloads a copy that stays behind in the profile folder.
            await draai(meter, ["app-server", "-c", "features.plugins=false"], {
                omgeving: { CODEX_HOME: meter.profielmap },
                begin: [{ id: 1, method: "initialize", params: { clientInfo: { name: "usage_meter", title: "Usage meter", version: "0.1.0" } } }],
                gesprek(regel, schrijf) {
                    let bericht;
                    try { bericht = JSON.parse(regel); } catch { return false; }
                    if (![1, 2, 3].includes(bericht?.id) || bericht.method) return false;
                    antwoorden[bericht.id] = bericht;
                    if (bericht.id === 1) {
                        schrijf({ method: "initialized" });
                        schrijf({ id: 2, method: "account/read", params: { refreshToken: false } });
                        schrijf({ id: 3, method: "account/rateLimits/read" });
                    }
                    return !!(antwoorden[2] && antwoorden[3]);
                }
            });
            return leesCodex(antwoorden[2], antwoorden[3], Date.now());
        }
    },
    antigravity: {
        dienst: "antigravity", bron: "agy-cli",
        async meet(meter) {
            const omgeving = { AGY_CLI_DISABLE_AUTO_UPDATE: "true" };
            const identiteit = leesAgyAccount(await draai(meter, ["login", "--status"], { omgeving }));
            const uitvoer = await draai(meter, ["usage", "--json"], { omgeving });
            return { identiteit, lees: () => leesAgy(uitvoer) };
        }
    }
};

// One measurement; never throws. hash is only for the trial, not for storage or answers.
async function meetEen(meter) {
    const { dienst, bron, meet } = soorten[meter.soort];
    const basis = { account: meter.account, dienst, bron };
    let hash;
    try {
        eis(fs.existsSync(meter.profielmap), "profielmap");
        const { identiteit, lees } = await meet(meter);
        hash = accountHash(identiteit);
        eis(meter.account_hash, "account-niet-ingesteld");
        eis(hash === meter.account_hash, "verkeerd-account");
        return { ...basis, hash, foutcode: null, ...lees() };
    } catch (error) {
        return { ...basis, hash, foutcode: error instanceof MeterFout ? error.code : "onleesbaar" };
    }
}

// Invalid entries are left out with one fixed line; the service itself keeps running.
export function geldigeMeters(lijst) {
    const accounts = new Set(), mappen = new Set();
    return (Array.isArray(lijst) ? lijst : []).filter((meter, index) => {
        const ok = meter && /^[\w:.-]{1,64}$/.test(meter.account ?? "") && Object.hasOwn(soorten, meter.soort ?? "")
            && [meter.programma, meter.profielmap].every(p => typeof p === "string" && path.isAbsolute(p))
            && (meter.account_hash == null || /^[a-f0-9]{64}$/.test(meter.account_hash))
            && (meter.tijdslimiet_s === undefined || (meter.tijdslimiet_s > 0 && meter.tijdslimiet_s <= 120))
            && !accounts.has(meter.account) && !mappen.has(path.resolve(meter.profielmap));
        if (!ok) { console.error(`usage-api: meter ${index + 1} in de config is ongeldig en overgeslagen`); return false; }
        accounts.add(meter.account); mappen.add(path.resolve(meter.profielmap));
        return true;
    });
}

// The one entrance: meet() measures every enabled meter in turn. A request during a run joins that run.
export function createMeters(lijst, history, { clock = Date.now, pc = os.hostname() } = {}) {
    const meters = geldigeMeters(lijst).filter(meter => meter.aan === true);
    let bezig = null;

    async function bewaar(uitkomst, op) {
        const { account, dienst, bron, foutcode, limieten, tegoeden } = uitkomst;
        const meting = { account, bron, gemeten_op: op };
        const blokken = foutcode ? [] : [
            ["limieten", limieten.map(limiet => ({ ...meting, dienst, ...limiet }))],
            ...(tegoeden ? [["tegoeden", [{ ...meting, ...tegoeden }]]] : [])
        ];
        // Last, so a success is only recorded once its figures are stored.
        blokken.push(["meterstand", [{ account, laatst_geprobeerd: op, laatst_gelukt: foutcode ? null : op, foutcode }]]);
        for (const [tabel, rijen] of blokken) {
            const result = await history.inname({ tabel, pc, rijen });
            if (!result || result.fout) return false;
        }
        return true;
    }

    async function ronde() {
        const stand = await history.meterstand(pc);
        if (stand.fout) return { fout: "historie niet beschikbaar" };
        const uitkomsten = [];
        for (const meter of meters) {
            const { dienst, bron } = soorten[meter.soort];
            const vorige = stand.rijen.find(rij => rij.account === meter.account)?.laatst_gelukt ?? null;
            const leeftijd = clock() - Date.parse(vorige);
            if (leeftijd >= 0 && leeftijd < NIET_OPNIEUW_MS) {
                uitkomsten.push({ account: meter.account, dienst, bron, uitkomst: "recent", foutcode: null, laatst_gelukt: vorige });
                continue;
            }
            const uitkomst = await meetEen(meter);
            const op = new Date(clock()).toISOString();
            const foutcode = await bewaar(uitkomst, op) ? uitkomst.foutcode : "opslag";
            uitkomsten.push({ account: meter.account, dienst, bron, uitkomst: foutcode ? "mislukt" : "gemeten",
                foutcode, laatst_gelukt: foutcode ? vorige : op });
        }
        return { meters: uitkomsten };
    }

    return { meet: () => bezig ??= ronde().finally(() => { bezig = null; }) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const [, , opdracht, bestand] = process.argv;
    if (opdracht !== "proef" || !bestand) { console.error("Gebruik: node meters.mjs proef <config.json>"); process.exit(1); }
    // Also meters that are still off. Shows the hash of the account that is logged in, to fill in account_hash.
    for (const meter of geldigeMeters(JSON.parse(fs.readFileSync(bestand, "utf8")).meters)) {
        const start = Date.now();
        console.log(JSON.stringify({ ...await meetEen(meter), duur_ms: Date.now() - start }, null, 2));
    }
}
