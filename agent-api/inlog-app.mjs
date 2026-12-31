// Log in to an account from the app, without a terminal. The app puts an encrypted request in meta.inlogVraag[<id>];
// this runs the official login of the CLI in a new, empty profile folder and answers in meta.inlogAntwoord[<id>].
// Only after a successful login of the right account does that folder replace the old one, so a failed or cancelled
// attempt leaves a working login alone. No timers: the stream on meta (inlog.mjs) is the trigger, systemd guards the
// time limit. Links, codes and account data never go to a log; errors are fixed codes.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AGY_OMGEVING, MeterFout, draai, geldigeMeters, meetEen, stopEenheden } from "./meters.mjs";
import { leesSleutel, nieuwId, ontsleutel, versleutel } from "./inlog-geheim.mjs";
import { NAAM_RE } from "./profielen.mjs";

const TIJDSLIMIET_S = 15 * 60;    // as long as a Codex code is valid
const VRAAG_MAX_MS = 5 * 60000;
const ANTWOORD_MAX_MS = 60 * 60000;
const MAX_TEGELIJK = 3;
const zonderKleur = regel => regel.replace(/\x1b\[[0-9;]*m/g, "").trim();
const slaap = ms => new Promise(resolve => setTimeout(resolve, ms));
const HERKANSING_MS = [500, 2000, 5000, 0];   // after a short network failure
const mislukt = code => { throw new MeterFout(code); };

// One entry per service. lees() takes one line of output and gives what the app needs, or nothing.
// Claude can be added here (and in DIENSTEN in lib/inloggen.js) once Anthropic allows it.
const DIENSTEN = {
    codex: {
        args: ["login", "--device-auth"],
        omgeving: map => ({ CODEX_HOME: map }),
        bereidVoor: map => fs.writeFileSync(path.join(map, "config.toml"), 'cli_auth_credentials_store = "file"\n', { mode: 0o600 }),
        lees: regel => /^https:\/\/auth\.openai\.com\/\S+$/.test(regel) ? { link: regel }
            : /^[A-Z0-9]{3,8}-[A-Z0-9]{3,8}$/.test(regel) ? { code: regel } : null,
        klaar: stand => stand.link && stand.code,
        fout: uitvoer => /device code login is not enabled/i.test(uitvoer) ? "apparaatcode" : /timed out/i.test(uitvoer) ? "verlopen" : "programma"
    },
    antigravity: {
        args: ["login", "--no-browser"],
        omgeving: () => AGY_OMGEVING,
        plakken: true,
        lees: regel => /^https:\/\/accounts\.google\.com\/\S+$/.test(regel) ? { link: regel } : null,
        klaar: stand => stand.link,
        fout: (uitvoer, codeGegeven) => codeGegeven ? "code" : "programma"
    }
};

export function createInlogApp({ meters, sleutel, instelling, lijst, accounts = [], bewaarMeter, clock = Date.now, eenheid = "usage-inlog" }) {
    const pogingen = new Map();   // running, by attempt id
    const klaar = new Map();      // finished ids: an id works once
    const onverstuurd = new Map(); // last answers that could not be written; tried again on the next stream event
    const opgestart = clock();    // older requests are refused, so a restart does not make an id work twice
    const tijdslimiet_s = instelling.tijdslimiet_s ?? TIJDSLIMIET_S;
    let kanaal, bezig = false, nogEens = false, opgeruimd = null;

    const mapVan = (soort, naam) => path.join(instelling.profielen, `${soort}-${naam}`);
    const beeld = meter => {
        const account = accounts.find(a => a.id === meter.account);
        return { account: meter.account, naam: meter.naam ?? account?.naam ?? meter.account, soort: meter.soort, ...(account?.profiel ? { pid: account.profiel } : {}) };
    };

    // What the app may show: who logs in through the server and whose login no longer works.
    async function publiceer() {
        const stand = await meters.stand();
        const logins = lijst().map(meter => ({ ...beeld(meter),
            verlopen: !meter.account_hash || !!stand.rijen?.some(r => r.account === meter.account && r.foutcode === "login"
                && !(Date.parse(meter.ingelogd_op) >= Date.parse(r.laatst_geprobeerd))) }));
        const meta = (await kanaal.readMeta())?.meta;
        if (!meta) return;
        const oud = meta.inlogStand && await ontsleutel(sleutel, meta.inlogStand.id, "stand", meta.inlogStand);
        if (JSON.stringify(oud?.logins) === JSON.stringify(logins)) return;
        const id = nieuwId(), bericht = { id, ...await versleutel(sleutel, id, "stand", clock(), { logins }) };
        await kanaal.update(m => { m.inlogStand = bericht; });
    }

    // Answers of one attempt go out in order; each replaces the previous one, so the link disappears at the end.
    function antwoord(id, inhoud, einde = false) {
        const p = pogingen.get(id) ?? { n: 0, rij: Promise.resolve() };
        const n = p.n = Math.max(p.n + 1, clock());
        return p.rij = p.rij.then(async () => {
            onverstuurd.delete(id);
            const bericht = { at: clock(), ...await versleutel(sleutel, id, "server", n, inhoud) };
            const schrijf = () => kanaal.update(m => {
                m.inlogAntwoord = Object.fromEntries(Object.entries(m.inlogAntwoord ?? {}).filter(([, a]) => clock() - a?.at < ANTWOORD_MAX_MS));
                m.inlogAntwoord[id] = bericht;
                if (einde && m.inlogVraag) delete m.inlogVraag[id];
            });
            for (const pauze of HERKANSING_MS) {
                if (await schrijf().catch(() => false)) return;
                if (pauze) await slaap(pauze);
            }
            onverstuurd.set(id, schrijf);
        });
    }

    function kiesMeter(vraag) {
        if (vraag.account !== undefined) {
            const meter = lijst().find(m => m.account === vraag.account);
            return meter && Object.hasOwn(DIENSTEN, meter.soort) ? { ...meter } : mislukt("onbekend");
        }
        if (!Object.hasOwn(DIENSTEN, vraag.soort ?? "")) mislukt("dienst");
        if (typeof vraag.naam !== "string" || !NAAM_RE.test(vraag.naam)) mislukt("naam");
        const account = `${vraag.soort}-${vraag.naam}`, profielmap = mapVan(vraag.soort, vraag.naam);
        if (lijst().some(m => m.account === account || path.resolve(m.profielmap) === path.resolve(profielmap))
            || accounts.some(a => a.id === account)) mislukt("bestaat");
        return { account, naam: vraag.naam, soort: vraag.soort, programma: instelling.programmas?.[vraag.soort] ?? mislukt("dienst"), profielmap, aan: true };
    }

    async function login(id, poging, meter) {
        const dienst = DIENSTEN[meter.soort];
        const tijdelijk = path.join(instelling.profielen, `.poging-${randomBytes(8).toString("hex")}`);
        try {
            fs.mkdirSync(tijdelijk, { mode: 0o700 });
            dienst.bereidVoor?.(tijdelijk);
            const tot = clock() + tijdslimiet_s * 1000, stand = {};
            let getoond = false;
            const uitkomst = await draai({ ...meter, profielmap: tijdelijk, tijdslimiet_s }, dienst.args, {
                eenheid, tekst: true, signaal: poging.stop.signal, omgeving: dienst.omgeving(tijdelijk),
                gesprek(regel, schrijf) {
                    poging.schrijf = schrijf;
                    Object.assign(stand, dienst.lees(zonderKleur(regel)));
                    if (!getoond && dienst.klaar(stand)) {
                        getoond = true;
                        poging.plakken = !!dienst.plakken;
                        antwoord(id, { stap: "inloggen", ...stand, plakken: poging.plakken, tot });
                    }
                    return false;
                }
            }).catch(error => mislukt(error.code === "timeout" ? "verlopen" : error.code === "geannuleerd" ? poging.reden ?? "geannuleerd" : "programma"));
            if (uitkomst.code !== 0) mislukt(dienst.fout(uitkomst.stdout + uitkomst.stderr, poging.codeGegeven));

            // Which account is this? The meter itself tells, in the new folder, before anything is replaced.
            antwoord(id, { stap: "controle" });
            const { hash } = await meetEen({ ...meter, account: `poging-${id.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}`, profielmap: tijdelijk });
            if (poging.stop.signal.aborted) mislukt("geannuleerd");
            if (!hash) mislukt("controle");
            if (meter.account_hash && hash !== meter.account_hash) mislukt("account");
            await neemOver({ ...meter, account_hash: hash, ingelogd_op: new Date(clock()).toISOString() }, tijdelijk, poging.stop.signal);
        } finally { fs.rmSync(tijdelijk, { recursive: true, force: true }); }
    }

    async function neemOver(meter, tijdelijk, signaal) {
        if (geldigeMeters([meter]).length !== 1) mislukt("opslag");
        const vorige = `${meter.profielmap}.vorige-${clock()}`;
        const bekend = lijst().some(m => m.account === meter.account);
        let had = false;
        await meters.vervang(meter, () => {
            if (signaal.aborted) mislukt("geannuleerd");     // while waiting for a measurement
            if (lijst().some(m => m.account !== meter.account && m.soort === meter.soort && m.account_hash === meter.account_hash)) mislukt("dubbel");
            try {
                if (fs.existsSync(meter.profielmap)) { fs.renameSync(meter.profielmap, vorige); had = true; }
                fs.renameSync(tijdelijk, meter.profielmap);
                bewaarMeter(meter);
            } catch {
                if (had) {
                    if (fs.existsSync(meter.profielmap)) fs.renameSync(meter.profielmap, tijdelijk);
                    fs.renameSync(vorige, meter.profielmap);
                } else if (fs.existsSync(meter.profielmap)) fs.renameSync(meter.profielmap, tijdelijk);
                mislukt("opslag");
            }
        });
        // A folder that was in no config stays: nobody checked what is in it.
        if (had && bekend) try { fs.rmSync(vorige, { recursive: true, force: true }); } catch { /* left behind, not used */ }
    }

    async function start(id, vraag) {
        const poging = { n: 0, rij: Promise.resolve(), stop: new AbortController() };
        let einde;
        try {
            const meter = kiesMeter(vraag);
            if ([...pogingen.values()].some(p => p.account === meter.account) || pogingen.size >= MAX_TEGELIJK) mislukt("bezig");
            poging.account = meter.account;
            pogingen.set(id, poging);
            await login(id, poging, meter);
            einde = { stap: "gelukt" };
        } catch (error) { einde = { stap: "fout", fout: error instanceof MeterFout ? error.code : "programma" }; }
        pogingen.set(id, poging);     // also a refused one: same path for the last answer
        klaar.set(id, clock());
        await antwoord(id, einde, true);
        pogingen.delete(id);
        if (einde.stap === "gelukt") await publiceer().catch(() => {});
    }

    function volg(poging, vraag) {
        if (vraag.type === "stop") poging.stop.abort();
        else if (vraag.type === "code" && poging.plakken && !poging.codeGegeven) {
            poging.codeGegeven = true;
            if (typeof vraag.code === "string" && /^[\x21-\x7e]{4,4096}$/.test(vraag.code)) return poging.schrijf(vraag.code);
            poging.reden = "code";
            poging.stop.abort();
        }
    }

    // One pass over meta. Only a message sealed with the login key counts; the rest is removed.
    async function ronde() {
        const meta = (await kanaal.readMeta())?.meta;
        if (!meta) return;
        for (const [id, op] of klaar) if (clock() - op > ANTWOORD_MAX_MS) { klaar.delete(id); onverstuurd.delete(id); }
        for (const [id, schrijf] of onverstuurd) if (await schrijf().catch(() => false)) onverstuurd.delete(id);
        const weg = [];
        for (const [id, bericht] of Object.entries(meta.inlogVraag ?? {})) {
            const poging = pogingen.get(id);
            if (poging && bericht?.n <= poging.gelezen) continue;
            const vraag = klaar.has(id) ? null : await ontsleutel(sleutel, id, "app", bericht);
            if (poging) { if (vraag) { poging.gelezen = bericht.n; volg(poging, vraag); } }
            else if (vraag?.type === "start" && bericht.n >= opgestart && Math.abs(clock() - bericht.n) < VRAAG_MAX_MS) {
                start(id, vraag).catch(() => {});
                const nieuw = pogingen.get(id);
                if (nieuw) nieuw.gelezen = bericht.n;
            } else weg.push(id);
        }
        if (weg.length) await kanaal.update(m => { for (const id of weg) if (m.inlogVraag) delete m.inlogVraag[id]; });
        // An attempt from before a restart of the service cannot go on.
        for (const id of Object.keys(meta.inlogAntwoord ?? {})) {
            if (pogingen.has(id) || klaar.has(id)) continue;
            klaar.set(id, clock());
            const laatste = await ontsleutel(sleutel, id, "server", meta.inlogAntwoord[id]);
            if (laatste && !["gelukt", "fout"].includes(laatste.stap)) await antwoord(id, { stap: "fout", fout: "afgebroken" }, true);
        }
    }

    // Once per start of the service: logins and folders that a crash left behind.
    async function ruimOp() {
        await stopEenheden(eenheid).catch(() => { /* none */ });
        for (const naam of fs.readdirSync(instelling.profielen)) {
            if (/^\.poging-[0-9a-f]{16}$/.test(naam)) fs.rmSync(path.join(instelling.profielen, naam), { recursive: true, force: true });
        }
        // Stopped halfway through a swap: put the old login back.
        for (const { profielmap } of lijst()) {
            if (fs.existsSync(profielmap)) continue;
            const vorige = fs.readdirSync(path.dirname(profielmap)).filter(naam => naam.startsWith(`${path.basename(profielmap)}.vorige-`)).sort().pop();
            if (vorige) fs.renameSync(path.join(path.dirname(profielmap), vorige), profielmap);
        }
        await publiceer();
    }

    async function verwerk() {
        if (bezig) { nogEens = true; return; }
        bezig = true;
        try {
            await (opgeruimd ??= ruimOp().catch(() => {}));
            do {
                nogEens = false;
                for (const pauze of HERKANSING_MS) {
                    if (await ronde().then(() => true, () => false)) break;
                    if (pauze) await slaap(pauze);
                }
            } while (nogEens);
        } finally { bezig = false; }
    }

    meters.bijRonde(() => { if (kanaal) publiceer().catch(() => {}); });
    return { koppel: k => { kanaal = k; }, verwerk, lopend: () => pogingen.size, stop: id => pogingen.get(id)?.stop.abort() };
}

// Adds or replaces one meter in config.json, in one step; the rest of the file stays as it is.
export function bewaarInConfig(configPath, meter) {
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    config.meters = [...(config.meters ?? [])];
    const plek = config.meters.findIndex(m => m?.account === meter.account);
    if (plek < 0) config.meters.push(meter); else config.meters[plek] = { ...config.meters[plek], ...meter };
    const deel = `${configPath}.${process.pid}.deel`;
    fs.writeFileSync(deel, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(deel, configPath);
}

// null (and one line in the log) when the settings are not usable; the service itself keeps running.
export function laadInlogApp({ config, configPath, meters }) {
    try {
        const instelling = config.inlog_app;
        if (!path.isAbsolute(instelling.profielen) || !fs.statSync(instelling.profielen).isDirectory()) throw new Error("profielen");
        const sleutel = leesSleutel(path.resolve(path.dirname(configPath), instelling.sleutel_bestand ?? "inlog-sleutel"));
        return createInlogApp({ meters, sleutel, instelling, accounts: config.accounts,
            lijst: () => geldigeMeters(JSON.parse(fs.readFileSync(configPath, "utf8")).meters),
            bewaarMeter: meter => bewaarInConfig(configPath, meter) });
    } catch { console.error("usage-api: inlog_app is niet goed ingesteld en staat uit"); return null; }
}
