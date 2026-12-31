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
import { utcTijd } from "./utc-tijd.mjs";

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

// A reset or expiry date lies near now; this refuses a zero date and milliseconds read as seconds.
const eisNabij = (ms, nu) => eis(Math.abs(ms - nu) < 400 * 86400e3);

// Unix seconds or null. A missing field is unreadable.
function unixTijd(seconden, nu) {
    if (seconden === null) return null;
    eis(Number.isInteger(seconden));
    eisNabij(seconden * 1000, nu);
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
        eis(stand && stand.primary !== undefined && stand.secondary !== undefined);
        const limieten = [stand.primary, stand.secondary].filter(venster => venster !== null).map(venster => {
            const { usedPercent: pct, windowDurationMins, resetsAt } = venster;
            eis(CODEX_VENSTERS.has(windowDurationMins) && Number.isFinite(pct) && pct >= 0 && pct <= 100);
            return { venster: CODEX_VENSTERS.get(windowDurationMins), gebruikt_pct: pct, reset_op: unixTijd(resetsAt, nu) };
        });
        eis(limieten.length && new Set(limieten.map(l => l.venster)).size === limieten.length);
        const credits = result.rateLimitResetCredits;
        eis(credits !== undefined);
        if (credits === null) return { limieten, tegoeden: null };
        eis(Number.isSafeInteger(credits.availableCount) && credits.availableCount >= 0
            && (credits.credits === null || (Array.isArray(credits.credits) && credits.credits.length <= 100
                && credits.credits.every(c => typeof c?.status === "string"))));
        // Same shape as the extension stores; no ids.
        const items = credits.credits?.filter(c => c.status === "available").map(c => {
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

export function leesAgy({ code, stdout, stderr }, nu) {
    if (code !== 0) throw new MeterFout(agyLogin(stdout + stderr) ? "login" : "programma");
    const antwoord = json(stdout), groepen = antwoord?.command?.data?.groups;
    eis(antwoord.status === "SUCCESS" && antwoord.command.name === "usage" && Array.isArray(groepen));
    const buckets = groepen.flatMap(groep => Array.isArray(groep?.buckets) ? groep.buckets : []);
    const limieten = Object.entries(AGY_VENSTERS).map(([id, venster]) => {
        const gevonden = buckets.filter(b => b?.id === id);
        eis(gevonden.length === 1);
        const { remaining_fraction: over, reset_time: reset } = gevonden[0];
        eis(Number.isFinite(over) && over >= 0 && over <= 1);
        // Only a full limit has no reset time.
        const reset_op = utcTijd(reset);
        if (reset_op) eisNabij(Date.parse(reset_op), nu);
        else eis(reset == null && over === 1);
        return { venster, gebruikt_pct: Math.round((1 - over) * 1e4) / 100, reset_op };
    });
    return { limieten, tegoeden: null };
}

// ---------------------------------------------------------------------------
// Runner: bare environment, hard time limit, and nothing stays behind.

const lees = (functie, ...args) => { try { return functie(...args); } catch { return null; } };
// The output channels of a program as Linux names them, such as "socket:[123]".
const uitvoerkanalen = pid => [1, 2].map(fd => lees(fs.readlinkSync, `/proc/${pid}/fd/${fd}`)).filter(naam => /^(socket|pipe):/.test(naam ?? ""));

// A child may leave the process group (setsid). The marker in its environment still finds it, or else the
// output channel it holds open. Linux only.
function stopAchterblijvers(merk, kanalen) {
    for (let ronde = 0; ronde < 5; ronde++) {
        let gevonden = false, pids;
        try { pids = fs.readdirSync("/proc").filter(naam => /^\d+$/.test(naam)); } catch { return; }
        for (const pid of pids) {
            try {
                if (Number(pid) === process.pid) continue;
                if (!lees(fs.readFileSync, `/proc/${pid}/environ`, "latin1")?.includes(merk)
                    && !lees(fs.readdirSync, `/proc/${pid}/fd`)?.some(fd => kanalen.includes(lees(fs.readlinkSync, `/proc/${pid}/fd/${fd}`)))) continue;
                process.kill(Number(pid), "SIGKILL");
                gevonden = true;
            } catch { /* gone, or not ours */ }
        }
        if (!gevonden) return;
    }
}

// gesprek(regel, schrijf) handles one output line and returns true when the conversation is complete.
// Always settles, exactly once: every wait below has a limit, also the one for the output to close.
function draai(meter, args, { omgeving = {}, gesprek, begin = [] } = {}) {
    return new Promise((resolve, reject) => {
        const id = randomUUID(), merk = `USAGE_METER_ID=${id}`;
        const child = spawn(meter.programma, args, {
            cwd: meter.profielmap, detached: true, stdio: [gesprek ? "pipe" : "ignore", "pipe", "pipe"],
            env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", HOME: meter.profielmap, ...omgeving, USAGE_METER_ID: id }
        });
        let stdout = "", stderr = "", rest = "", grootte = 0, reden = null, compleet = false, klaar = false, wacht;
        const limiet = setTimeout(() => breekAf("timeout"), (meter.tijdslimiet_s ?? TIJDSLIMIET_S) * 1000);
        const rondAf = (fout, code) => {
            if (klaar) return;
            klaar = true;
            clearTimeout(limiet); clearTimeout(wacht);
            for (const stroom of [child.stdin, child.stdout, child.stderr]) stroom?.destroy();
            if (fout) reject(new MeterFout(fout));
            else resolve({ code, stdout, stderr });
        };
        // Before anything else: without a listener a failed start would end the whole service.
        child.on("error", () => rondAf("programma"));
        if (!child.pid) return;

        const kanalen = uitvoerkanalen(child.pid);
        const groep = signaal => { try { process.kill(-child.pid, signaal); } catch { /* already gone */ } };
        const ruimOp = () => {
            groep("SIGKILL");
            stopAchterblijvers(merk, kanalen);
            // Whatever still holds the output open could not be found or stopped: do not wait for it.
            clearTimeout(wacht);
            wacht = setTimeout(() => rondAf(reden ?? "timeout"), NETJES_STOPPEN_MS);
        };
        const stop = () => {
            groep("SIGTERM");
            clearTimeout(wacht);
            wacht = setTimeout(ruimOp, NETJES_STOPPEN_MS);
        };
        function breekAf(code) { if (!compleet && !reden && !klaar) { reden = code; stop(); } }
        const schrijf = bericht => child.stdin.write(JSON.stringify(bericht) + "\n");
        const ontvang = (deel, isFout) => {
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
                wacht = setTimeout(stop, NETJES_STOPPEN_MS);
                return;
            }
        };
        child.stdout.setEncoding("utf8").on("data", deel => ontvang(deel, false));
        child.stderr.setEncoding("utf8").on("data", deel => ontvang(deel, true));
        child.stdin?.on("error", () => { /* the program stopped early; exit handles it */ });
        child.on("exit", () => { clearTimeout(limiet); if (!klaar) ruimOp(); });
        child.on("close", code => rondAf(reden ?? (gesprek && !compleet ? "programma" : null), code));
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
            return { identiteit, lees: () => leesAgy(uitvoer, Date.now()) };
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
            const result = await Promise.resolve(history.inname({ tabel, pc, rijen })).catch(() => null);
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
