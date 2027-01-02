// An address and a key for every person: the same form as the shared one (doorgeven.mjs, kluis.mjs), with only the accounts
// that toegang.mjs lets this person see. On with toegang in config.json, next to nieuw_adres; off by default.
// Next to config.json, in the folder personen: <id>.sleutel (the key), <id>.json (state, numbers, settings) and
// <id>.inlog.json. Keys are made at the start for who is in toegang.json, and when an invitation is used (uitnodigen.mjs).
// Somebody who is no longer in it: the address is emptied, then the files go; what did not work is tried again at the start.
// Everything a person asks is decided here, by the rules of that moment and never by what the request says.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createDoorgever } from "./doorgeven.mjs";
import { bewaarInConfig, laadInlogApp, metersUit } from "./inlog-app.mjs";
import { leesSleutel } from "./inlog-geheim.mjs";
import { METERSOORTEN } from "./meters.mjs";
import { createTegels, tegelSleutel } from "./tegels.mjs";
import { laadToegang } from "./toegang.mjs";
import { createUitnodigingen } from "./uitnodigen.mjs";

const BESTAND_RE = /^([a-z0-9][a-z0-9-]{0,39})\.sleutel$/;
const METEN_TUSSEN_MS = 120000;
const EIGEN_RE = /^(?:codex|antigravity)-[0-9a-f]{12}$/;      // an account that somebody added (inlog-app.mjs)

export function laadPersonen({ config, configPath, secrets, lezer, meters, koppelingen = [], vraag, log = console, systeem, clock = Date.now, ...rest }) {
    const naast = path.dirname(configPath), map = path.join(naast, "personen");
    let laatste = null;                       // the rules are read very often: the same line only once
    const toegang = laadToegang({ config, map: naast, log: regel => { if (regel !== laatste) log.error(`usage-api: ${laatste = regel}`); } });
    if (!toegang) return null;
    if (!lezer) { log.error("usage-api: toegang werkt alleen samen met nieuw_adres en staat uit"); return null; }

    // The tiles of the meters, once for everybody and only in memory. klaar: all there are have been made since the start.
    const tegels = new Map(), personen = new Map();
    let klaar = false, gestart = false, uitnodigingen = null;
    const iedereen = () => { for (const p of personen.values()) p.gever.stuur(); uitnodigingen?.opnieuw(); };
    const bron = createTegels({ meters, koppelingen, vraag, bestand: path.join(naast, "tegels-personen.json"), kanaal: {
        leesStatus: async () => new Map([...tegels].map(([naam, tegel]) => [naam, JSON.stringify(tegel)])),
        async zetStatus(naam, tegel) { if (tegel) tegels.set(naam, tegel); else tegels.delete(naam); iedereen(); },
        readMeta: async () => { klaar = true; return { meta: {} }; },
        update: async () => { iedereen(); return true; }
    } });

    function maakPersoon(id) {
        const pad = naam => path.join(map, `${id}${naam}`), sleutel = leesSleutel(pad(".sleutel"));
        const plekken = () => toegang.plekken(id).filter(p => p.startsWith("meter-") ? !klaar || tegels.has(p) : lezer.pids().includes(p));
        const standen = () => toegang.status(id, { ...lezer.standen(), ...Object.fromEntries(tegels) });
        const meterVan = meter => [tegelSleutel(meter.account), METERSOORTEN[meter.soort]?.dienst];
        const mijnMeters = () => {
            const zichtbaar = Object.entries(standen()).flatMap(([plek, s]) => s.meter ? [`${plek}/${s.meter.dienst}`] : []);
            return meters.aan().filter(m => zichtbaar.includes(`${tegelSleutel(m.account)}/${m.dienst}`)).map(m => m.account);
        };
        let gemeten = -Infinity;

        const gever = createDoorgever({ sleutel, dbUrl: secrets.dbUrl, bestand: pad(".json"), clock, log, ...rest,
            lezer: {
                pids: plekken, standen, lees: () => lezer.lees(), bijStand: fn => lezer.bijStand(fn),
                // Reading takes time, so the rules count again after it.
                async archief(pid) {
                    const inhoud = toegang.magArchief(id, pid) ? await lezer.archief(pid) : null;
                    return toegang.herlaad() && toegang.magArchief(id, pid) ? inhoud : null;
                }
            },
            eigen: {
                mag: toegang.herlaad, lid: () => toegang.personen().includes(id), archief: pid => toegang.magArchief(id, pid),
                opdracht: (x, toestel) => uitnodigingen?.opdracht(id, x, toestel),
                meta() {
                    const lijst = Object.entries(standen()).filter(([, s]) => s.meter).map(([plek, { meter: { fout, ...wie } }]) => [plek, wie]);
                    return { toegang: uitnodigingen?.meta(id), meterTegels: lijst.length ? Object.fromEntries(lijst) : undefined, meterKnop: mijnMeters().length > 0 || undefined };
                }
            },
            // Only the services this person sees, and not what is switched off in the settings of this person.
            async vraagVerversing() {
                const { meta } = await gever.kanaal.readMeta(), uit = meta.dashboardConfig?.providersOff ?? {}, nu = standen();
                await Promise.all(lezer.pids().filter(pid => Object.hasOwn(nu, pid)).map(pid => {
                    const { ended = {}, ...sync } = nu[pid].syncStatus;
                    return lezer.meet(pid, [...new Set([...Object.keys(sync), ...Object.keys(ended)])].filter(d => d !== "codex" && !uit[d])).catch(() => {});
                }));
            } });

        // The refresh button for the meters, as in tegels.mjs, but only those this person sees.
        async function verwerk() {
            const at = (await gever.kanaal.readMeta()).meta.meterRefreshAt, wie = toegang.herlaad() ? mijnMeters() : [];
            if (!at || !wie.length) return;
            if (Math.abs(clock() - gemeten) >= METEN_TUSSEN_MS) {
                gemeten = clock();
                if ((await meters.meet(wie))?.fout) { gemeten = -Infinity; return; }
            }
            await bron.publiceer();             // an answer means that the tiles are up to date
            await gever.kanaal.update(m => { m.meterAntwoordAt = at; });
        }

        const app = laadInlogApp({ config, configPath, meters, persoon: { sleutel, gebruikt: pad(".inlog.json"), systeem,
            mag: meter => toegang.herlaad() && toegang.isEigenaarVan(id, ...meterVan(meter)),
            // A new account goes to a group of this person: the only one, or the one that was chosen.
            nieuw(groep, soort) {
                const mijn = toegang.herlaad() ? toegang.groepen(id) : [], g = groep === undefined && mijn.length === 1 ? mijn[0] : mijn.find(x => x.id === groep);
                const al = toegang.vanPersoon(id).filter(a => a.dienst === METERSOORTEN[soort]?.dienst).length;
                return g ? { groep: g.id, naam: toegang.naam(id) + (al ? ` ${al + 1}` : "") } : null;
            },
            legVast(meter, groep) {
                const [profiel, dienst] = meterVan(meter), a = { id: meter.account, naam: meter.naam, eigenaar: id, profiel, dienst, usage: meter.account };
                toegang.wijzig(d => { d.accounts.push(a); d.groepen.find(g => g.id === groep).accounts.push(a.id); });
                return () => toegang.wijzig(d => haalWeg(d, x => x.id === a.id));
            } } });
        app?.koppel(gever.kanaal);
        gever.koppel({ tegels: { verwerk }, app });
        return { id, gever, app };
    }

    const bestandVan = id => path.join(map, `${id}.sleutel`);
    function haalWeg(d, welke) {
        const ids = d.accounts.filter(welke).map(a => a.id);
        d.accounts = d.accounts.filter(a => !ids.includes(a.id));
        for (const g of d.groepen) g.accounts = g.accounts.filter(a => !ids.includes(a));
    }
    // The login of who goes is not used any more. The history and the login folder stay.
    async function zetUit(welke) {
        for (const { account } of meters.aan().filter(welke)) await meters.vervang(() => bewaarInConfig(configPath, { account, aan: false }) ?? { account }, async () => {}).catch(() => log.error("usage-api: een meter is niet uitgezet"));
    }
    function maakSleutel(id) {
        const deel = `${bestandVan(id)}.deel`;
        fs.writeFileSync(deel, randomBytes(32).toString("base64url"), { mode: 0o600, flush: true });
        fs.renameSync(deel, bestandVan(id));
    }
    // Also while the service runs; nothing of anybody else is touched.
    function zorg(id) {
        if (personen.has(id)) return;
        if (!fs.existsSync(bestandVan(id))) maakSleutel(id);
        const p = maakPersoon(id);
        personen.set(id, p);
        if (gestart) startEen(p);
    }
    const startEen = ({ gever, app }) => { gever.start(); app?.verwerk().catch(() => {}); };
    async function stop(id) {
        const p = personen.get(id);
        personen.delete(id);
        await p?.app?.sluitAf();
        await p?.gever.sluitAf();
    }
    // Nobody in the rules: nothing goes out any more. Then the address, and only after that the key.
    async function ruimPersoon(id) {
        const rest = uitnodigingen.afval(leesSleutel(bestandVan(id)));
        for (const naam of [".sleutel", ".json", ".inlog.json"]) fs.rmSync(path.join(map, id + naam), { force: true });
        await uitnodigingen.ruim(rest);
    }
    const plekkenVan = id => toegang.vanPersoon(id).flatMap(a => [a.profiel, a.tegel]);
    async function verwijder(id) {
        const plekken = plekkenVan(id), uit = path.join(map, `${id}.uit`);
        fs.writeFileSync(uit, JSON.stringify(plekken), { mode: 0o600, flush: true });      // for the start, if it stops half way
        await uitnodigingen.sluit(toegang.uitnodigingen().filter(u => u.persoon === id || u.door === id).map(u => u.id), d => {
            haalWeg(d, a => a.eigenaar === id);
            d.personen = d.personen.filter(p => p.id !== id);
            for (const g of d.groepen) g.leden = g.leden.filter(p => p !== id);
        });
        await stop(id);
        await zetUit(m => plekken.includes(tegelSleutel(m.account)));
        fs.rmSync(uit, { force: true });
        await ruimPersoon(id);
    }
    async function vervang(id) {
        await personen.get(id)?.gever.kanaal.update(m => { delete m.clients; });      // those have to pair again
        await stop(id);
        const rest = uitnodigingen.afval(leesSleutel(bestandVan(id)));
        maakSleutel(id);
        zorg(id);
        await uitnodigingen.ruim(rest);
    }

    try {
        fs.mkdirSync(map, { recursive: true, mode: 0o700 });
        uitnodigingen = createUitnodigingen({ toegang, map, config, secrets, clock, log, ...rest,
            personen: { geef: id => personen.get(id), sleutel: id => leesSleutel(bestandVan(id)), zorg, vervang, verwijder, iedereen } });
        // An account of which only the rule was stored: the login did not get through.
        const er = toegang.open() ? metersUit(configPath)(true).map(m => m.account) : [], half = a => EIGEN_RE.test(a.id) && !er.includes(a.id);
        if (toegang.personen().flatMap(toegang.vanPersoon).some(half)) toegang.wijzig(d => haalWeg(d, half));
        for (const id of toegang.personen()) if (!fs.existsSync(bestandVan(id))) maakSleutel(id);
        for (const naam of fs.readdirSync(map)) {
            const id = BESTAND_RE.exec(naam)?.[1];
            if (!id || (toegang.open() && !toegang.personen().includes(id))) continue;
            // One that is damaged stays off; the others go on.
            try { zorg(id); } catch { log.error("usage-api: de sleutel of stand van een persoon is niet goed; die blijft uit"); }
        }
    } catch { log.error("usage-api: de map personen is niet bruikbaar"); }

    return {
        start() {
            gestart = true;
            bron.publiceer().then(iedereen);
            personen.forEach(startEen);
            if (!uitnodigingen) return;
            uitnodigingen.start();
            if (!toegang.open()) return;
            // Somebody who went while the service stopped half way, or by hand.
            const er = toegang.personen(), vast = er.flatMap(toegang.vanPersoon).map(a => a.id);
            for (const naam of fs.readdirSync(map)) { const id = BESTAND_RE.exec(naam)?.[1]; if (id && !er.includes(id)) ruimPersoon(id).catch(() => log.error("usage-api: een oude sleutel is blijven staan")); }
            const over = fs.readdirSync(map).filter(n => n.endsWith(".uit")).map(n => path.join(map, n)), nodig = er.flatMap(plekkenVan);
            const weg = over.flatMap(b => { try { return JSON.parse(fs.readFileSync(b, "utf8")); } catch { return []; } }).filter(p => p && !nodig.includes(p));
            zetUit(m => weg.includes(tegelSleutel(m.account)) || (EIGEN_RE.test(m.account) && !vast.includes(m.account))).then(() => over.forEach(b => fs.rmSync(b, { force: true }))).catch(() => {});
        },
        close() { for (const { gever } of personen.values()) gever.close(); uitnodigingen?.close(); bron.close(); }
    };
}
