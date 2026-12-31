// Meters: official CLIs that report the limits of one account, each in its own profile folder.
// A measurement only runs on request (meet); no timers. Raw output holds account data: it never leaves
// this file, callers get rows or an error code.
// Trial without a database: node agent-api/meters.mjs proef <config.json>
import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { utcTijd } from "./utc-tijd.mjs";

const NIET_OPNIEUW_MS = 5 * 60000;
const TIJDSLIMIET_S = 30;
const STOPTIJD_S = 2;
const GEHEUGEN = "1G"; // twice the measured peak of about 0.5 GB
const MAX_UITVOER = 1024 * 1024;

export class MeterFout extends Error {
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
// Runner: every program is a transient systemd unit of the user. All its children stay in its own cgroup,
// however they detach, and systemd stops that cgroup and nothing else.

const systemctl = (...args) => new Promise((resolve, reject) => execFile("/usr/bin/systemctl", ["--user", ...args],
    { timeout: (STOPTIJD_S * 2 + 2) * 1000 }, (error, stdout) => error ? reject(error) : resolve(stdout)));
// A unit exists until its cgroup is empty (--collect). Also finds one from before a restart of the service.
const bestaat = async (meter, soort) => !!(await systemctl("list-units", "--all", "--plain", "--no-legend", `${soort}-${meter.account}-????????.service`)).trim();
// Stops every unit of one kind, for example logins that a restart of the service left behind.
export const stopEenheden = soort => systemctl("stop", `${soort}-*.service`);

async function isOpgeruimd(meter, soort, eenheid) {
    try {
        for (let poging = 0; poging < 10; poging++) {
            if (!await bestaat(meter, soort)) return true;
            if (!poging) await systemctl("stop", eenheid).catch(() => { /* already gone, or the next check tells */ });
            else await new Promise(resolve => setTimeout(resolve, 200));
        }
    } catch { /* unknown counts as not stopped */ }
    return false;
}

// gesprek(regel, schrijf) handles one output line and returns true when the conversation is complete.
// For a login (inlog-app.mjs): eenheid = kind of unit, tekst = plain lines on both output streams and as input,
// a conversation that lasts until the program ends. meter.signaal = AbortSignal to cancel.
export async function draai(meter, args, opties = {}) {
    const soort = opties.eenheid ?? "usage-meter";
    let bezet;
    try {
        fs.accessSync(meter.programma, fs.constants.X_OK);
        bezet = await bestaat(meter, soort);
    } catch { throw new MeterFout("start"); }
    eis(!bezet, "niet-gestopt");
    const eenheid = `${soort}-${meter.account}-${randomBytes(4).toString("hex")}.service`;
    const uitkomst = await voerUit(meter, eenheid, args, opties).catch(error => error instanceof MeterFout ? error : new MeterFout("start"));
    eis(await isOpgeruimd(meter, soort, eenheid), "niet-gestopt");
    if (uitkomst instanceof MeterFout) throw uitkomst;
    return uitkomst;
}

function voerUit(meter, eenheid, args, { omgeving = {}, gesprek, begin = [], tekst = false }) {
    return new Promise((resolve, reject) => {
        const tijdslimiet = meter.tijdslimiet_s ?? TIJDSLIMIET_S, { signaal } = meter;
        const kaal = { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", HOME: meter.profielmap, ...omgeving };
        const child = spawn("/usr/bin/systemd-run", ["--user", "--pipe", "--wait", "--collect", `--unit=${eenheid}`,
            `--description=Usage meter ${meter.account}`, "--service-type=exec", "--expand-environment=no",
            ...["KillMode=control-group", `RuntimeMaxSec=${tijdslimiet}`, `TimeoutStopSec=${STOPTIJD_S}`,
                `MemoryMax=${GEHEUGEN}`, "MemorySwapMax=0", `WorkingDirectory=${meter.profielmap}`].map(p => `--property=${p}`),
            "--", "/usr/bin/env", "-i", ...Object.entries(kaal).map(([naam, waarde]) => `${naam}=${waarde}`), meter.programma, ...args
        ], { stdio: [gesprek ? "pipe" : "ignore", "pipe", "pipe"], env: { ...process.env, LC_ALL: "C" } });
        // Before anything else: without a listener a failed start would end the whole service.
        child.on("error", () => reject(new MeterFout("start")));
        if (!child.pid) return;

        let stdout = "", stderr = "", grootte = 0, reden = null, compleet = false, netjes;
        const stop = () => systemctl("stop", eenheid).catch(() => { /* isOpgeruimd checks */ });
        // Only if systemd-run itself hangs; systemd guards the time limit of the program.
        const vangnet = setTimeout(() => { reden ??= "timeout"; child.kill("SIGKILL"); }, (tijdslimiet + STOPTIJD_S * 2 + 2) * 1000);
        const schrijf = bericht => child.stdin.write((tekst ? bericht : JSON.stringify(bericht)) + "\n");
        const breekAf = () => { reden ??= "geannuleerd"; stop(); };
        const rest = { true: "", false: "" };
        const ontvang = (deel, isFout) => {
            // Cancelled before the unit existed: stop it as soon as it reports itself.
            if (reden) { if (reden === "geannuleerd") stop(); return; }
            grootte += deel.length;
            if (grootte > MAX_UITVOER) { reden = "onleesbaar"; stop(); return; }
            if (isFout) stderr += deel; else stdout += deel;
            if (isFout && !tekst) return;
            if (!gesprek || compleet) return;
            const regels = (rest[isFout] + deel).split("\n");
            rest[isFout] = regels.pop();
            for (const regel of regels) {
                if (!gesprek(regel, schrijf)) continue;
                compleet = true;
                child.stdin.end();
                netjes = setTimeout(stop, STOPTIJD_S * 1000);
                return;
            }
        };
        child.stdout.setEncoding("utf8").on("data", deel => ontvang(deel, false));
        child.stderr.setEncoding("utf8").on("data", deel => ontvang(deel, true));
        signaal?.addEventListener("abort", breekAf, { once: true });
        if (signaal?.aborted) breekAf();
        child.stdin?.on("error", () => { /* the program stopped early; exit handles it */ });
        const rondAf = code => {
            for (const stroom of child.stdio) stroom?.destroy();
            const resultaat = /^Finished with result: (\S+)$/m.exec(stderr)?.[1];
            if (reden) reject(new MeterFout(reden));
            else if (!/^Running as unit: /m.test(stderr) || code === 126 || code === 127) reject(new MeterFout("start"));
            // Also after complete output: systemd says the program did not end well.
            else if (resultaat === "timeout") reject(new MeterFout("timeout"));
            else if (resultaat === "oom-kill") reject(new MeterFout("geheugen"));
            else if (gesprek && !tekst && !compleet) reject(new MeterFout("programma"));
            else resolve({ code, stdout, stderr });
        };
        child.on("exit", code => {
            clearTimeout(vangnet); clearTimeout(netjes);
            signaal?.removeEventListener("abort", breekAf);
            // A process outside the unit may still hold the output open: read what is there and do not wait for it.
            const laatste = setTimeout(() => rondAf(code), 500);
            child.on("close", () => { clearTimeout(laatste); rondAf(code); });
        });
        if (gesprek) begin.forEach(schrijf);
    });
}

// agy keeps its login in the keyring, one per Linux user, so a second account would overwrite the first. A login made
// through the app (bestandslogin in the config) stays in its own HOME instead; every other meter works as before.
export const agyOmgeving = meter => ({ AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    ...(meter.bestandslogin === true ? { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1", DBUS_SESSION_BUS_ADDRESS: "unix:path=/dev/null" } : {}) });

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
            const omgeving = agyOmgeving(meter);
            const identiteit = leesAgyAccount(await draai(meter, ["login", "--status"], { omgeving }));
            const uitvoer = await draai(meter, ["usage", "--json"], { omgeving });
            return { identiteit, lees: () => leesAgy(uitvoer, Date.now()) };
        }
    }
};

// What the rest may know of a kind of meter.
export const METERSOORTEN = Object.fromEntries(Object.entries(soorten).map(([soort, { dienst, bron }]) => [soort, { dienst, bron }]));

// One measurement; never throws. hash is only for the trial and a login, not for storage or answers.
// eerste: at a first login there is no account_hash yet; the account that answers is the one that just logged in.
export async function meetEen(meter, { eerste = false } = {}) {
    const { dienst, bron, meet } = soorten[meter.soort];
    const basis = { account: meter.account, dienst, bron };
    let hash;
    try {
        eis(fs.existsSync(meter.profielmap), "profielmap");
        const { identiteit, lees } = await meet(meter);
        hash = accountHash(identiteit);
        if (!eerste) eis(meter.account_hash, "account-niet-ingesteld");
        if (meter.account_hash) eis(hash === meter.account_hash, "verkeerd-account");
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

// The one entrance: meet() measures the enabled meters in turn, or only those in wie (a list of accounts). A request
// during a run that measures the same or more joins that run; otherwise it waits for its turn.
export function createMeters(lijst, history, { clock = Date.now, pc = os.hostname(), meetEen: meetMeter = meetEen } = {}) {
    let meters = geldigeMeters(lijst).filter(meter => meter.aan === true);
    let bezig = null, bezigMet = null, naRonde = [];

    async function bewaar(uitkomst, op, geprobeerd = op) {
        const { account, dienst, bron, foutcode, limieten, tegoeden } = uitkomst;
        const meting = { account, bron, gemeten_op: op };
        const blokken = foutcode ? [] : [
            ["limieten", limieten.map(limiet => ({ ...meting, dienst, ...limiet }))],
            ...(tegoeden ? [["tegoeden", [{ ...meting, ...tegoeden }]]] : [])
        ];
        // Last, so a success is only recorded once its figures are stored.
        blokken.push(["meterstand", [{ account, laatst_geprobeerd: geprobeerd, laatst_gelukt: foutcode ? null : geprobeerd, foutcode }]]);
        for (const [tabel, rijen] of blokken) {
            try {
                const result = await history.inname({ tabel, pc, rijen });
                if (!result || result.fout) return false;
            } catch { return false; }
        }
        return true;
    }

    async function ronde(wie) {
        const stand = await history.meterstand(pc);
        if (stand.fout) return { fout: "historie niet beschikbaar" };
        const uitkomsten = [];
        for (const meter of meters.filter(m => !wie || wie.includes(m.account))) {
            const { dienst, bron } = soorten[meter.soort];
            const vorige = stand.rijen.find(rij => rij.account === meter.account)?.laatst_gelukt ?? null;
            const leeftijd = clock() - Date.parse(vorige);
            if (leeftijd >= 0 && leeftijd < NIET_OPNIEUW_MS) {
                uitkomsten.push({ account: meter.account, dienst, bron, uitkomst: "recent", foutcode: null, laatst_gelukt: vorige });
                continue;
            }
            const uitkomst = await meetMeter(meter);
            const op = new Date(clock()).toISOString();
            const foutcode = await bewaar(uitkomst, op) ? uitkomst.foutcode : "opslag";
            uitkomsten.push({ account: meter.account, dienst, bron, uitkomst: foutcode ? "mislukt" : "gemeten",
                foutcode, laatst_gelukt: foutcode ? vorige : op });
        }
        for (const fn of naRonde) fn(uitkomsten);
        return { meters: uitkomsten };
    }

    // After a login: wissel() writes the config (synchronous, may throw) while no measurement runs, and gives the meter as it is there.
    // vooraf() is the last look before it and may take time; a measurement that started meanwhile goes first.
    async function vervang(wissel, vooraf) {
        do {
            while (bezig) await bezig.catch(() => {});
            await vooraf();
        } while (bezig);
        const meter = wissel();
        meters = [...meters.filter(m => m.account !== meter.account), ...(meter.aan === true ? [meter] : [])];
    }

    async function meet(wie = null) {
        while (bezig && bezigMet && !(wie && wie.every(account => bezigMet.includes(account)))) await bezig.catch(() => {});
        if (!bezig) {
            bezigMet = wie;
            bezig = ronde(wie).finally(() => { bezig = null; });
        }
        return bezig;
    }

    // The check at the end of a login already measured: keep that, so the new account has its first figure without another call.
    async function neemOp(uitkomst, op) {
        const meter = meters.find(m => m.account === uitkomst.account);
        if (!meter) return;                     // off stays off
        // The attempt counts from now: a run with the old login may have failed after this measurement.
        const foutcode = await bewaar(uitkomst, op, new Date(clock()).toISOString()) ? uitkomst.foutcode : "opslag";
        const { account, dienst, bron } = uitkomst;
        for (const fn of naRonde) fn([{ account, dienst, bron, uitkomst: foutcode ? "mislukt" : "gemeten", foutcode, laatst_gelukt: foutcode ? null : op }]);
    }

    return { meet, neemOp, vervang, bijRonde: fn => { naRonde.push(fn); }, stand: () => history.meterstand(pc),
        aan: () => meters.map(({ account, soort, naam }) => ({ account, naam, ...METERSOORTEN[soort] })) };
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
