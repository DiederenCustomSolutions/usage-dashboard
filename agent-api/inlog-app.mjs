// Log in to an account from the app, without a terminal. The app puts an encrypted request in meta.inlogVraag[<id>];
// this runs the official login of the CLI in a new, empty profile folder and answers in meta.inlogAntwoord[<id>].
// Which folder counts is written in one place: profielmap of the meter in config.json. After a successful login of the
// right account that file is replaced in one step; folders never move. So whatever goes wrong, and whenever, either the
// old or the new login works and there is nothing to repair. No timers: the stream on meta (inlog.mjs) is the trigger, systemd guards the
// time limit. Links, codes and account data never go to a log; errors are fixed codes.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MeterFout, agyOmgeving, draai, geldigeMeters, meetEen, stopEenheden } from "./meters.mjs";
import { leesSleutel, nieuwId, ontsleutel, versleutel } from "./inlog-geheim.mjs";
import { NAAM_RE } from "./profielen.mjs";
import { tegelSleutel } from "./tegels.mjs";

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
        velden: { bestandslogin: true },     // in its own folder, not in the shared keyring
        omgeving: () => agyOmgeving({ bestandslogin: true }),
        plakken: true,
        lees: regel => /^https:\/\/accounts\.google\.com\/\S+$/.test(regel) ? { link: regel } : null,
        klaar: stand => stand.link,
        fout: (uitvoer, codeGegeven) => codeGegeven ? "code" : "programma"
    }
};

// The one place that decides whether an attempt may go on. Ends once, for the first reason: cancelled, expired or a bad code.
function breekAf(poging, reden) {
    if (poging.reden) return;
    poging.reden = reden;
    poging.stop.abort();
}

// persoon: for the address of one person (personen.mjs); null for the shared login key. mag(meter): does this person own it.
//   nieuw(groep, soort): the group and name for a new account, or null. legVast(meter, groep): makes that person the owner; gives the undo.
// poging: { id, account, tot, stop, reden, einde, ... }. The server owns this state; the app only shows its answers.
export function createInlogApp({ meters, sleutel, instelling, leesMeters, accounts = [], bewaarMeter, gebruikt, persoon = null, clock = Date.now, eenheid = instelling.eenheid ?? "usage-inlog",
    systeem = { draai, meetEen, stopEenheden, opSchijf } }) {
    const mag = persoon?.mag;
    const pogingen = new Map();   // by attempt id, until the last answer is written
    const klaar = new Map();      // finished ids: an id works once
    const onverstuurd = new Map(); // last answers that could not be written; tried again on the next stream event
    const opgestart = clock();    // older requests are refused after a restart
    const eerder = leesGebruikt(); // ids that started before, from disk: also refuses one from a phone whose clock runs ahead
    const tijdslimiet_s = instelling.tijdslimiet_s ?? TIJDSLIMIET_S;
    let kanaal, bezig = false, nogEens = false;
    let begonnen = persoon ? Promise.resolve() : null;      // of the whole service, see begin: the shared one does it for all
    let gemeld = false;           // is inlogStand up to date, or on its way? If not: again on the next stream event

    const lijst = () => geldigeMeters(leesMeters());
    const beeld = meter => {
        const account = accounts.find(a => (a.meter ?? a.id) === meter.account);
        return { account: meter.account, naam: meter.naam ?? account?.naam ?? meter.account, soort: meter.soort, pid: account?.profiel ?? tegelSleutel(meter.account) };
    };

    function leesGebruikt() { try { return { ...JSON.parse(fs.readFileSync(gebruikt, "utf8")) }; } catch { return {}; } }
    // Before anything starts. An id is kept as long as its request could still count.
    function onthoud(id, n) {
        for (const [oud, op] of Object.entries(eerder)) if (clock() - op > VRAAG_MAX_MS) delete eerder[oud];
        eerder[id] = n;
        try { vervangBestand(gebruikt, JSON.stringify(eerder)); } catch { mislukt("opslag"); }
    }

    // What the app may show: who logs in through the server and whose login no longer works.
    async function publiceer() {
        const stand = await meters.stand();
        const logins = lijst().filter(meter => !mag || mag(meter)).map(meter => ({ ...beeld(meter),
            verlopen: !meter.account_hash || !!stand.rijen?.some(r => r.account === meter.account && r.foutcode === "login"
                && !(Date.parse(meter.ingelogd_op) >= Date.parse(r.laatst_geprobeerd))) }));
        const meta = (await kanaal.readMeta())?.meta ?? mislukt("verbinding");
        const oud = meta.inlogStand && await ontsleutel(sleutel, meta.inlogStand.id, "stand", meta.inlogStand);
        if (JSON.stringify(oud?.logins) === JSON.stringify(logins)) return;
        const id = nieuwId(), bericht = { id, ...await versleutel(sleutel, id, "stand", clock(), { logins }) };
        if (!await kanaal.update(m => { m.inlogStand = bericht; })) mislukt("verbinding");
    }

    async function meldStand() {
        gemeld = true;
        for (const pauze of HERKANSING_MS) {
            if (await publiceer().then(() => true, () => false)) return;
            if (pauze) await slaap(pauze);
        }
        gemeld = false;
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
            // In the same queue, and only while no newer answer took its place.
            const opnieuw = () => p.rij = p.rij.then(async () => {
                if (onverstuurd.get(id) === opnieuw && await schrijf().catch(() => false)) onverstuurd.delete(id);
            });
            onverstuurd.set(id, opnieuw);
        });
    }

    function kiesMeter(vraag, poging) {
        const nu = leesMeters(true);        // nothing starts on a config that could not be written afterwards
        if (vraag.account !== undefined) {
            const meter = lijst().find(m => m.account === vraag.account);
            return meter && Object.hasOwn(DIENSTEN, meter.soort) && (!mag || mag(meter)) ? { ...meter } : mislukt("onbekend");
        }
        if (persoon) {
            // Name, group and id come from here, so no answer tells what there is already.
            const plaats = Object.hasOwn(DIENSTEN, vraag.soort ?? "") && persoon.nieuw(vraag.groep, vraag.soort), programma = plaats && instelling.programmas?.[vraag.soort];
            if (!programma) mislukt("onbekend");
            poging.groep = plaats.groep;
            return { account: poging.account ?? `${vraag.soort}-${randomBytes(6).toString("hex")}`, naam: plaats.naam, soort: vraag.soort, programma, aan: true };
        }
        if (!Object.hasOwn(DIENSTEN, vraag.soort ?? "")) mislukt("dienst");
        if (typeof vraag.naam !== "string" || !NAAM_RE.test(vraag.naam)) mislukt("naam");
        const account = `${vraag.soort}-${vraag.naam}`;
        if ([...nu, ...accounts.map(a => ({ account: a.id }))].some(m => m?.account === account)) mislukt("bestaat");
        return { account, naam: vraag.naam, soort: vraag.soort, programma: instelling.programmas?.[vraag.soort] ?? mislukt("dienst"), aan: true };
    }

    // Reads what the app wrote last, for when the stream did not tell. No answer from the database: do not go on.
    async function leesNa(poging) {
        for (const pauze of HERKANSING_MS) {
            const meta = (await kanaal.readMeta().catch(() => null))?.meta;
            if (meta) return volg(poging, meta.inlogVraag?.[poging.id]);
            if (pauze) await slaap(pauze);
        }
        mislukt("verbinding");
    }

    function magDoor(poging) {
        if (clock() >= poging.tot) breekAf(poging, "verlopen");
        if (poging.reden) mislukt(poging.reden);
    }

    async function login(poging, begin) {
        const { id, tot } = poging, signaal = poging.stop.signal;
        const dienst = DIENSTEN[begin.soort], meter = { ...begin, ...dienst.velden };
        const map = path.join(instelling.profielen, `login-${randomBytes(8).toString("hex")}`);
        fs.mkdirSync(map, { mode: 0o700 });
        try {
            dienst.bereidVoor?.(map);
            const stand = {};
            let getoond = false;
            const uitkomst = await systeem.draai({ ...meter, profielmap: map, tijdslimiet_s, signaal }, dienst.args, {
                eenheid, tekst: true, omgeving: dienst.omgeving(map),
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
            }).catch(error => mislukt(error.code === "timeout" ? "verlopen" : poging.reden ?? "programma"));
            if (uitkomst.code !== 0) mislukt(dienst.fout(uitkomst.stdout + uitkomst.stderr, poging.codeGegeven));

            // Which account is this? The meter itself tells, in the new folder, before it counts.
            antwoord(id, { stap: "controle" });
            const meting = await systeem.meetEen({ ...meter, account: `poging-${id.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}`, profielmap: map, signaal }, { eerste: !meter.account_hash });
            const { hash } = meting, gemeten_op = new Date(clock()).toISOString();
            magDoor(poging);
            if (!hash) mislukt("controle");
            if (meter.account_hash && hash !== meter.account_hash) mislukt("account");
            await neemOver(poging, begin, { ...dienst.velden, profielmap: map, account_hash: hash, ingelogd_op: new Date(clock()).toISOString() });
            // The login itself is done by now; a figure that cannot be stored does not change that.
            await meters.neemOp({ ...meting, account: begin.account }, gemeten_op).catch(() => {});
        } finally {
            // Before the write only this attempt knows the folder; from then on the config decides.
            if (poging.schrijft) ruimMap(map);
            else try { fs.rmSync(map, { recursive: true, force: true }); } catch { /* again at the next start */ }
        }
    }

    // Follows links, also when the last part does not exist. Anything else that cannot be read throws: unknown.
    function echtPad(map) {
        try { return fs.realpathSync(map); } catch (error) {
            const boven = path.dirname(map);
            if (error.code !== "ENOENT" || boven === map) throw error;
            return path.join(echtPad(boven), path.basename(map));
        }
    }
    const ligtIn = (map, boven) => { const r = path.relative(boven, map); return r !== ".." && !r.startsWith(".." + path.sep) && !path.isAbsolute(r); };
    // Made by login() below: that name, directly in our own folder, and not a link.
    const isOnze = map => /^login-[0-9a-f]{16}$/.test(path.basename(map)) && fs.lstatSync(map).isDirectory()
        && path.dirname(echtPad(map)) === echtPad(instelling.profielen);
    // Is it the folder of this meter, is that folder in it (also by way of a link in it), or around it?
    function raakt(meter, map) {
        if (!meter?.profielmap) return false;
        const doel = echtPad(map), zijn = echtPad(path.resolve(meter.profielmap));
        for (let p = path.resolve(meter.profielmap); p !== path.dirname(p); p = path.dirname(p)) if (echtPad(p) === doel) return true;
        return ligtIn(zijn, doel) || ligtIn(doel, zijn);
    }

    const meldMap = () => console.error("usage-api: een oude inlogmap is blijven staan; wis hem zelf als niets hem gebruikt");
    const bestaat = map => { try { return !!fs.lstatSync(map); } catch (error) { return error.code !== "ENOENT"; } };

    // Removes a login folder of our own that no meter in the config touches (also one that is off or not valid).
    // Unknown: it stays, said in the log (true), and it is tried again at the next start.
    function ruimMap(map) {
        try {
            if (bestaat(map) && isOnze(map) && !leesMeters(true).some(m => raakt(m, map))) fs.rmSync(map, { recursive: true, force: true });
            return false;
        } catch { meldMap(); return true; }
    }

    // The folder a meter used before its last login. Only here, when the config names the new one, it goes.
    function ruimOud() {
        for (const { account, oude_map } of lijst()) if (oude_map) {
            if (ruimMap(oude_map)) continue;
            const staat = bestaat(oude_map);
            if (staat) meldMap();
            if (!staat || !isOnze(oude_map)) bewaarMeter({ account, oude_map: undefined });
        }
    }

    // Every route to a changed login goes through here; nothing can come between the checks and the one write that counts.
    // begin: the meter as it was when the login started. The config of now decides; the login only adds its own fields.
    async function neemOver(poging, begin, login) {
        const { account } = begin, { profielmap, account_hash } = login;
        try { systeem.opSchijf(profielmap); } catch { mislukt("opslag"); }
        await meters.vervang(() => {
            magDoor(poging);
            const keur = (nu, nieuw) => {
                const geldig = geldigeMeters(nu), meter = geldig.find(m => m.account === account);
                if (!begin.profielmap) { if (nu.some(m => m?.account === account)) mislukt("bestaat"); }
                else if (nu.filter(m => m?.account === account).length !== 1 || meter?.profielmap !== begin.profielmap || meter.soort !== begin.soort || (meter.account_hash ?? account_hash) !== account_hash) mislukt("gewijzigd");
                const eigen = !mag || (begin.profielmap ? mag(nieuw) : persoon.nieuw(poging.groep, begin.soort));
                if (!eigen) mislukt("onbekend");          // by the rules of this moment, not of when it started
                if (geldig.some(m => m.account !== account && m.soort === begin.soort && m.account_hash === account_hash)) { if (mag) mislukt("onbekend"); mislukt("dubbel"); }
                if (geldigeMeters([nieuw]).length !== 1) mislukt("opslag");
                if (persoon && !begin.profielmap) terug = persoon.legVast(nieuw, poging.groep);      // owner and meter in one go, see herstel in personen.mjs
                poging.schrijft = true;
            };
            let terug = null;
            try { return bewaarMeter({ ...(begin.profielmap ? { account } : begin), ...login, oude_map: begin.profielmap }, keur); }
            catch (error) { terug?.(); throw error instanceof MeterFout ? error : new MeterFout("opslag"); }
        }, () => leesNa(poging));
        try { ruimOud(); } catch { /* again at the next start */ }
    }

    // One attempt per account. One that was already broken off only has to be cleaned up: wait for it.
    async function wachtOpBeurt(poging, vraag) {
        const { account } = kiesMeter(vraag, poging), lopend = [...pogingen.values()].filter(p => p.account);
        const vorige = lopend.filter(p => p.account === account);
        if (vorige.some(p => !p.reden) || lopend.filter(p => !p.reden).length >= MAX_TEGELIJK) mislukt("bezig");
        poging.account = account;
        await Promise.all(vorige.map(p => p.einde));
        magDoor(poging);
        return kiesMeter(vraag, poging);
    }

    async function start(id, vraag, gelezen) {
        let vrij, einde;
        const poging = { id, gelezen, n: 0, rij: Promise.resolve(), stop: new AbortController(), tot: clock() + tijdslimiet_s * 1000, einde: new Promise(r => { vrij = r; }) };
        const limiet = setTimeout(() => breekAf(poging, "verlopen"), tijdslimiet_s * 1000);
        pogingen.set(id, poging);
        try {
            onthoud(id, gelezen);
            await login(poging, await wachtOpBeurt(poging, vraag));
            einde = { stap: "gelukt" };
        } catch (error) { einde = { stap: "fout", fout: error instanceof MeterFout ? error.code : "programma" }; }
        clearTimeout(limiet);
        poging.account = null;        // free for the next one, also while the last answer is still on its way
        vrij();
        klaar.set(id, clock());
        await antwoord(id, einde, true);
        pogingen.delete(id);
        if (einde.stap === "gelukt") await meldStand();
    }

    async function volg(poging, bericht) {
        if (!(bericht?.n > poging.gelezen)) return;
        const vraag = await ontsleutel(sleutel, poging.id, "app", bericht);
        if (!vraag) return;
        poging.gelezen = Math.max(poging.gelezen, bericht.n);
        if (vraag.type === "stop") breekAf(poging, "geannuleerd");
        else if (vraag.type === "code" && poging.plakken && !poging.codeGegeven) {
            poging.codeGegeven = true;
            if (typeof vraag.code === "string" && /^[\x21-\x7e]{4,4096}$/.test(vraag.code)) return poging.schrijf(vraag.code);
            breekAf(poging, "code");
        }
    }

    // One pass over meta. Only a message sealed with the login key counts; the rest is removed.
    async function ronde() {
        const meta = (await kanaal.readMeta())?.meta;
        if (!meta) return;
        for (const [id, op] of klaar) if (clock() - op > ANTWOORD_MAX_MS) { klaar.delete(id); onverstuurd.delete(id); }
        for (const opnieuw of [...onverstuurd.values()]) await opnieuw();
        const weg = [];
        const vragen = Object.entries(meta.inlogVraag ?? {});
        // Running attempts first: a cancel must count before the new start that came with it.
        for (const [id, bericht] of vragen) if (pogingen.has(id)) await volg(pogingen.get(id), bericht);
        for (const [id, bericht] of vragen) {
            if (pogingen.has(id)) continue;
            const vraag = klaar.has(id) || Object.hasOwn(eerder, id) ? null : await ontsleutel(sleutel, id, "app", bericht);
            if (vraag?.type === "start" && bericht.n >= opgestart && Math.abs(clock() - bericht.n) < VRAAG_MAX_MS) start(id, vraag, bericht.n).catch(() => {});
            else weg.push(id);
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

    // Once per start of the service, without the database: stops logins that go on without us and removes unused folders.
    const begin = () => begonnen ??= (async () => {
        await systeem.stopEenheden(eenheid).catch(() => { /* none */ });
        try {
            for (const naam of fs.readdirSync(instelling.profielen)) if (/^login-[0-9a-f]{16}$/.test(naam)) ruimMap(path.join(instelling.profielen, naam));
            ruimOud();
        } catch { /* only waste; no login depends on it */ }
    })();

    async function verwerk() {
        if (bezig) { nogEens = true; return; }
        bezig = true;
        try {
            await begin();
            if (!gemeld) meldStand();
            do {
                nogEens = false;
                for (const pauze of HERKANSING_MS) {
                    if (await ronde().then(() => true, () => false)) break;
                    if (pauze) await slaap(pauze);
                }
            } while (nogEens);
        } finally { bezig = false; }
    }

    meters.bijRonde(() => { if (kanaal) meldStand(); });
    return { begin, koppel: k => { kanaal = k; }, verwerk, lopend: () => [...pogingen.values()].filter(p => p.account).length, stop: id => breekAf(pogingen.get(id), "geannuleerd"),
        // For good, for a person that goes: no attempt goes on and nothing starts any more.
        async sluitAf() { kanaal = { readMeta: async () => ({ meta: {} }), update: async () => true }; for (const p of pogingen.values()) breekAf(p, "geannuleerd"); await Promise.all([...pogingen.values()].map(p => p.einde)); } };
}

// Written to disk for real, so a power cut cannot leave the config pointing at half a login.
function opSchijf(map) {
    for (const deel of fs.readdirSync(map, { withFileTypes: true })) {
        if (deel.isDirectory()) opSchijf(path.join(map, deel.name));
        else if (deel.isFile()) bewaarEcht(path.join(map, deel.name));
    }
    bewaarEcht(map);
}
function bewaarEcht(doel) {
    const fd = fs.openSync(doel, "r");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

// Replaces a file in one step: always the whole old or the whole new one.
// oud: what was read from it; if something else is in it by now, that stays.
function vervangBestand(doel, inhoud, oud) {
    fs.writeFileSync(`${doel}.deel`, inhoud, { mode: 0o600, flush: true });
    if (oud !== undefined && fs.readFileSync(doel, "utf8") !== oud) { fs.rmSync(`${doel}.deel`); mislukt("gewijzigd"); }
    fs.renameSync(`${doel}.deel`, doel);
}

// The one check of the form of config.json, before every login, every write and every removal of a folder: all that is read
// or written back here. What is missing is fine (such a meter is skipped), another type is not. null: also nothing filled in.
const isObject = x => !!x && typeof x === "object" && !Array.isArray(x);
const VORM = {
    accounts: { id: ["string"], naam: ["string", null], profiel: ["string", null] },
    meters: { account: ["string"], soort: ["string"], programma: ["string"], profielmap: ["string"], account_hash: ["string", null], naam: ["string", null],
        ingelogd_op: ["string", null], oude_map: ["string", null], bestandslogin: ["boolean"], aan: ["boolean"], tijdslimiet_s: ["number"] }
};
function leesConfig(configPath) {
    let tekst, config;
    try { tekst = fs.readFileSync(configPath, "utf8"); config = JSON.parse(tekst); } catch { mislukt("config"); }
    const goed = isObject(config) && Object.entries(VORM).every(([lijst, velden]) => config[lijst] === undefined || (Array.isArray(config[lijst])
        && config[lijst].every(deel => isObject(deel) && Object.entries(velden).every(([veld, soorten]) =>
            deel[veld] === undefined || soorten.includes(deel[veld] === null ? null : typeof deel[veld])))));
    return goed ? { tekst, config } : mislukt("config");
}
// streng: refuses a config with a wrong form. Without it, for showing and measuring only, meters that are not right are skipped.
export const metersUit = configPath => streng => (streng ? leesConfig(configPath).config : JSON.parse(fs.readFileSync(configPath, "utf8"))).meters ?? [];

// Adds or changes one meter in config.json, in one step; the rest of the file stays as it is. Gives the whole meter back.
// keur(meters now, the whole meter) sees what was just read and may throw; then nothing is written.
export function bewaarInConfig(configPath, meter, keur) {
    const { tekst, config } = leesConfig(configPath);
    config.meters = [...(config.meters ?? [])];
    const plek = config.meters.findIndex(m => m?.account === meter.account), nieuw = { ...config.meters[plek], ...meter };
    keur?.([...config.meters], nieuw);
    if (plek < 0 && !meter.profielmap) return;      // removed in the meantime: not back with half its fields
    config.meters[plek < 0 ? config.meters.length : plek] = nieuw;
    vervangBestand(configPath, JSON.stringify(config, null, 2) + "\n", tekst);
    // From here on it counts, so nothing below may look like a failure.
    try { bewaarEcht(path.dirname(configPath)); } catch { /* the old or the new file, both are whole */ }
    return nieuw;
}

// Removes what a route that is off left in meta. Nothing waits for it and no stream is needed: tried at the start and,
// as long as it did not work, after every measurement and whenever the caller knows that the database answers.
export function opruimer(meters, kanaal, velden) {
    if (!velden.length) return;
    let bezig = false, schoon = false;
    async function wis() {
        if (bezig || schoon) return;
        bezig = true;
        for (const pauze of HERKANSING_MS) {
            try {
                const meta = (await kanaal.readMeta())?.meta;
                schoon = !meta || !velden.some(v => v in meta) || await kanaal.update(m => { for (const v of velden) delete m[v]; });
            } catch { /* no connection */ }
            if (schoon) break;
            if (pauze) await slaap(pauze);
        }
        bezig = false;
    }
    meters.bijRonde(wis);
    wis();
    return wis;
}

// Without settings, or with settings that are not usable (one line in the log), it is off; the service itself keeps running.
// persoon: { sleutel, gebruikt, mag, nieuw, legVast, systeem } of one person instead of the shared login key.
export function laadInlogApp({ config, configPath, meters, persoon = null }) {
    if (!config.inlog_app) return null;
    try {
        const instelling = config.inlog_app;
        if (!path.isAbsolute(instelling.profielen) || !fs.statSync(instelling.profielen).isDirectory()) throw new Error("profielen");
        const sleutel = persoon?.sleutel ?? leesSleutel(path.resolve(path.dirname(configPath), instelling.sleutel_bestand ?? "inlog-sleutel"));
        return createInlogApp({ meters, sleutel, instelling, accounts: config.accounts, gebruikt: persoon?.gebruikt ?? path.join(path.dirname(configPath), "inlog-gebruikt.json"),
            persoon, ...(persoon?.systeem ? { systeem: persoon.systeem } : {}),
            leesMeters: metersUit(configPath),
            bewaarMeter: (...a) => bewaarInConfig(configPath, ...a) });
    } catch { console.error("usage-api: inlog_app is niet goed ingesteld en staat uit"); return null; }
}
