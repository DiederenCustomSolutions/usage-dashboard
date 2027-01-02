// An address and a key for every person: the same form as the shared one (doorgeven.mjs, kluis.mjs), with only the accounts
// that toegang.mjs lets this person see. On with toegang in config.json, next to nieuw_adres; off by default.
// Next to config.json, in the folder personen: <id>.sleutel (the key), <id>.json (state, numbers, settings) and
// <id>.inlog.json. Keys are made at the start for who is in toegang.json. Somebody who is no longer in it keeps the key
// file, so the next round or start empties that address; the files themselves go with PR 4 (removing somebody).
// Everything a person asks is decided here, by the rules of that moment and never by what the request says.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createDoorgever } from "./doorgeven.mjs";
import { laadInlogApp } from "./inlog-app.mjs";
import { leesSleutel } from "./inlog-geheim.mjs";
import { METERSOORTEN } from "./meters.mjs";
import { createTegels, tegelSleutel } from "./tegels.mjs";
import { laadToegang } from "./toegang.mjs";

const BESTAND_RE = /^([a-z0-9][a-z0-9-]{0,39})\.sleutel$/;
const METEN_TUSSEN_MS = 120000;

export function laadPersonen({ config, configPath, secrets, lezer, meters, koppelingen = [], vraag, log = console, systeem, clock = Date.now, ...rest }) {
    const naast = path.dirname(configPath), map = path.join(naast, "personen");
    let laatste = null;                       // the rules are read very often: the same line only once
    const toegang = laadToegang({ config, map: naast, log: regel => { if (regel !== laatste) log.error(`usage-api: ${laatste = regel}`); } });
    if (!toegang) return null;
    if (!lezer) { log.error("usage-api: toegang werkt alleen samen met nieuw_adres en staat uit"); return null; }

    // The tiles of the meters, once for everybody and only in memory. klaar: all there are have been made since the start.
    const tegels = new Map(), personen = [];
    let klaar = false;
    const iedereen = () => { for (const p of personen) p.gever.stuur(); };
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
                meta() {
                    const lijst = Object.entries(standen()).filter(([, s]) => s.meter).map(([plek, { meter: { fout, ...wie } }]) => [plek, wie]);
                    return { meterTegels: lijst.length ? Object.fromEntries(lijst) : undefined, meterKnop: mijnMeters().length > 0 || undefined };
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
            mag: meter => toegang.herlaad() && toegang.isEigenaarVan(id, ...meterVan(meter)) } });
        app?.koppel(gever.kanaal);
        gever.koppel({ tegels: { verwerk }, app });
        return { id, gever, app };
    }

    try {
        fs.mkdirSync(map, { recursive: true, mode: 0o700 });
        for (const id of toegang.personen()) {
            const bestand = path.join(map, `${id}.sleutel`);
            if (!fs.existsSync(bestand)) fs.writeFileSync(bestand, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx", flush: true });
        }
        for (const naam of fs.readdirSync(map)) {
            const id = BESTAND_RE.exec(naam)?.[1];
            if (!id) continue;
            // One that is damaged stays off; the others go on.
            try { personen.push(maakPersoon(id)); } catch { log.error("usage-api: de sleutel of stand van een persoon is niet goed; die blijft uit"); }
        }
    } catch { log.error("usage-api: de map personen is niet bruikbaar"); }

    return {
        async begin() { for (const { app } of personen) await app?.begin(); },
        start() {
            bron.publiceer().then(iedereen);
            for (const { gever, app } of personen) { gever.start(); app?.verwerk().catch(() => {}); }
        },
        close() { for (const { gever } of personen) gever.close(); }
    };
}
