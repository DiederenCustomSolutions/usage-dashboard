// Invitations, extra devices, a new key for a lost device, and removing somebody. The form is in agent-api/README.md.
// An invitation has its own address and seal, from a one-time code (kluis.mjs). The code alone does not give the key: the
// device sends a temporary ECDH key, the server seals the personal key for that one, and the link holds the fingerprint of
// the server key, so the device knows who answers. Open invitations are in toegang.json: a used code and the new person are
// one write, before the answer. Who may do what is decided here, never by the request. The clock of the server counts.
import { createECDH, createHash, hkdfSync, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { kinderen, luister } from "./doorgeven.mjs";
import { ID_RE } from "./inlog-geheim.mjs";
import { createKluis } from "./kluis.mjs";

const PERSOON_MS = 24 * 3600000, TOESTEL_MS = 10 * 60000, OPDRACHT_MS = 2 * 60000, ANTWOORD_MS = 15 * 60000;
const HERKANSING_MS = [500, 2000, 5000, 0];
const TOESTEL_RE = /^[A-Za-z0-9_-]{8,64}$/, CODE_RE = /^[A-Za-z0-9_-]{43}$/, PUB_RE = /^[A-Za-z0-9_-]{87}$/;
const slaap = ms => new Promise(resolve => setTimeout(resolve, ms));
class Weiger extends Error {}
const weiger = code => { throw new Weiger(code); };

// map: the folder personen. personen: { geef(id), zorg(id), vervang(id), sleutel(id), verwijder(id), iedereen() }.
export function createUitnodigingen({ toegang, map, config, secrets, personen, clock = Date.now, fetchImpl = fetch, herkansing = HERKANSING_MS, log = console }) {
    const db = secrets.dbUrl.replace(/\/$/, ""), ecdh = createECDH("prime256v1"), geheim = path.join(map, "server.ecdh");
    if (!fs.existsSync(geheim)) fs.writeFileSync(geheim, ecdh.generateKeys() && ecdh.getPrivateKey("base64url"), { mode: 0o600, flag: "wx", flush: true });
    ecdh.setPrivateKey(fs.readFileSync(geheim, "utf8"), "base64url");
    const pub = ecdh.getPublicKey("base64url"), vinger = createHash("sha256").update(pub, "base64url").digest("base64url").slice(0, 22);
    const kanalen = new Map(), bezig = new Set(), resten = new Map();
    let dicht = false, beurt = Promise.resolve();
    const vind = id => toegang.uitnodigingen().find(u => u.id === id);
    const deel = ander => { try { return ecdh.computeSecret(ander, "base64url"); } catch { return null; } };     // not on the curve

    async function zet(pad, inhoud) {
        for (const pauze of herkansing) {
            try {
                const r = await fetchImpl(`${db}/profiles/${pad}.json?print=silent`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(inhoud()), signal: AbortSignal.timeout(15000) });
                await r.body?.cancel();
                if (r.ok) return true;
            } catch { /* again below; an error can hold the address */ }
            if (dicht) return false;
            if (pauze) await slaap(pauze);
        }
        return false;
    }

    // ---- an address that is no longer used: empty it, and only then forget its key. Kept in <random>.oud until that worked.
    function afval(sleutel) {
        const bestand = path.join(map, `${randomBytes(8).toString("hex")}.oud`);
        fs.writeFileSync(bestand, sleutel, { mode: 0o600, flag: "wx", flush: true });
        return bestand;
    }
    function ruim(bestand) {
        if (!resten.get(bestand)) resten.set(bestand, fs.promises.readFile(bestand, "utf8").then(sleutel => zet(createKluis(sleutel).adres, () => null)).then(weg => {
            if (weg) { fs.rmSync(bestand, { force: true }); resten.delete(bestand); } else resten.set(bestand, null);
        }).catch(() => resten.set(bestand, null)));
        return resten.get(bestand);
    }

    // ---- one invitation
    function antwoord(u, n) {
        if (!u.gebruikt) return { stand: "open", soort: u.soort, naam: u.naam, groep: toegang.groepNaam(u.groep), tot: u.tot, server: pub };
        const adres = createKluis(u.code).adres, info = `usage-uitnodiging-v1|${adres}|${u.gebruikt.pub}|${pub}`;
        const slot = createKluis(Buffer.from(hkdfSync("sha256", deel(u.gebruikt.pub), Buffer.alloc(0), info, 32)).toString("base64url"));
        return { stand: "gebruikt", voor: u.gebruikt.pub, server: pub, sleutel: slot.sluit("sleutel", "server", n, { sleutel: personen.sleutel(u.persoon), persoon: u.persoon }) };
    }
    function open({ id, code, tot }) {
        const kluis = createKluis(code), basis = `${db}/profiles/${kluis.adres}`;
        let n = 0, rij = Promise.resolve();
        const klok = setTimeout(() => { sluit([id]).catch(() => log.error("usage-api: uitnodiging: sluiten mislukt")); }, Math.max(0, tot - clock()));      // once, at the end of this invitation
        klok.unref();
        const stroom = luister(`${basis}/verzoek.json`, (pad, data) => { for (const [toestel, bericht] of kinderen(pad, data)) if (bericht) inruil(id, kluis, toestel, bericht).catch(() => log.error("usage-api: uitnodiging: bewaren mislukt")); }, { fetchImpl });
        kanalen.set(id, {
            stuur: () => rij = rij.then(() => zet(`${kluis.adres}/server/meta`, () => {
                const u = toegang.herlaad() && kanalen.has(id) && vind(id);
                return u ? kluis.sluit("server/meta", "server", n = Math.max(n + 1, clock()), antwoord(u, n)) : null;
            })),
            stop() { clearTimeout(klok); stroom.close(); kanalen.delete(id); return rij; }
        });
        kanalen.get(id).stuur();
    }
    // Used, expired, withdrawn or of somebody who goes. ook(d): what has to change in the same write.
    async function sluit(ids, ook = () => {}) {
        const weg = toegang.herlaad() ? toegang.uitnodigingen().filter(u => ids.includes(u.id)) : [];
        const bestanden = weg.map(u => afval(u.code));
        toegang.wijzig(d => { d.uitnodigingen = (d.uitnodigingen ?? []).filter(u => !ids.includes(u.id)); ook(d); });
        personen.iedereen();
        await Promise.all(ids.map(id => kanalen.get(id)?.stop()));
        await Promise.all(bestanden.map(ruim));
    }
    function maak(u) {
        const nieuw = { id: `u-${randomBytes(6).toString("hex")}`, code: randomBytes(32).toString("base64url"), groep: null, gebruikt: null, ...u };
        toegang.wijzig(d => { (d.uitnodigingen ??= []).push(nieuw); });
        return nieuw;
    }

    // Somebody who joins must not find a way to everything: both the setting and the old address itself have to say that it is closed.
    async function oudDicht() {
        if (config.oude_adres_dicht !== true) return false;
        const r = await fetchImpl(`${db}/profiles/${secrets.binId}.json?shallow=true`, { cache: "no-store", signal: AbortSignal.timeout(15000) }).catch(() => null);
        return r?.ok ? await r.json().catch(() => 1) === null : weiger("verbinding");
    }

    // A device at the address of an invitation. The first one wins; only that one gets an answer, also again.
    async function inruil(id, kluis, toestel, bericht) {
        const x = TOESTEL_RE.test(toestel) && kluis.open(`verzoek/${toestel}`, toestel, bericht, 5000);
        if (!x || typeof x.pub !== "string" || !PUB_RE.test(x.pub) || !deel(x.pub)) return;
        const vers = () => { const u = toegang.herlaad() && vind(id); return u && clock() < u.tot ? u : null; };
        let u = vers();
        if (!u) return;
        if (u.gebruikt) {
            if (u.gebruikt.toestel !== toestel || u.gebruikt.pub !== x.pub) return;
            return x.klaar === true ? sluit([id]) : kanalen.get(id)?.stuur();
        }
        if (x.klaar === true || (u.door !== u.persoon && !await oudDicht())) return;
        u = vers();                    // asking took time
        if (!u || u.gebruikt) return;
        toegang.wijzig(d => {
            d.uitnodigingen.find(x => x.id === id).gebruikt = { toestel, pub: x.pub };
            if (u.soort === "persoon") { d.personen.push({ id: u.persoon, naam: u.naam }); d.groepen.find(g => g.id === u.groep).leden.push(u.persoon); }
        });
        personen.zorg(u.persoon);
        personen.iedereen();
        await kanalen.get(id)?.stuur();
    }

    // ---- what a person asks at the own address. Unknown and not allowed give the same answer.
    const ander = (ik, id) => toegang.isBeheerder(ik) && id !== ik && toegang.personen().includes(id) ? id : weiger("onbekend");
    const DOE = {
        async uitnodigen(ik, { naam, groep }) {
            if (!toegang.isBeheerder(ik) || typeof naam !== "string" || toegang.groepNaam(groep) === null) weiger("onbekend");
            if (!await oudDicht()) weiger("oud-adres");
            open(maak({ soort: "persoon", persoon: `p-${randomBytes(6).toString("hex")}`, naam: naam.trim(), groep, door: ik, tot: clock() + PERSOON_MS }));
        },
        // One at a time: a next code replaces the one before.
        async toestel(ik) { await sluit(toegang.uitnodigingen().filter(u => u.persoon === ik && u.door === ik).map(u => u.id)); open(maak({ soort: "toestel", persoon: ik, naam: toegang.naam(ik), door: ik, tot: clock() + TOESTEL_MS })); },
        intrekken: (ik, { uitnodiging }) => toegang.uitnodigingen().some(u => u.id === uitnodiging && u.door === ik) ? sluit([uitnodiging]) : weiger("onbekend"),
        verwijderen: (ik, { persoon }) => personen.verwijder(ander(ik, persoon)),
        // A lost device. Your own: the device that asks gets the new key, sealed for it, at the address of its own code.
        async sleutel(ik, { persoon = ik, code, pub: van }, toestel) {
            const zelf = persoon === ik;
            if (zelf ? typeof code !== "string" || !CODE_RE.test(code) || typeof van !== "string" || !PUB_RE.test(van) || !deel(van) : !ander(ik, persoon)) weiger("onbekend");
            if (!zelf && !await oudDicht()) weiger("oud-adres");         // gives a link for somebody else, as an invitation does
            await sluit(toegang.uitnodigingen().filter(u => u.persoon === persoon || u.door === persoon).map(u => u.id));      // who had the old key read those codes; a used one would give the new key
            const u = maak({ soort: "toestel", persoon, naam: toegang.naam(persoon), door: ik, ...(zelf ? { code, gebruikt: { toestel, pub: van }, tot: clock() + TOESTEL_MS } : { tot: clock() + PERSOON_MS }) });
            await personen.vervang(persoon);
            open(u);
        }
    };
    async function opdracht(ik, x, toestel) {
        if (typeof x.id !== "string" || !ID_RE.test(x.id) || !Object.hasOwn(DOE, x.doe ?? "") || !(Math.abs(clock() - x.op) <= OPDRACHT_MS) || bezig.has(x.id)) return;
        const { gever } = personen.geef(ik);
        bezig.add(x.id);
        try {
            if ((await gever.kanaal.readMeta()).meta.toegangAntwoord?.[x.id]) return;
            let fout = null;               // the turn can come after the key was replaced: then an order with the old key does not count
            try { await (beurt = beurt.catch(() => {}).then(() => personen.geef(ik)?.gever === gever ? DOE[x.doe](ik, x, toestel) : weiger("onbekend"))); } catch (error) { fout = error instanceof Weiger ? error.message : "opslag"; }
            await personen.geef(ik)?.gever.kanaal.update(m => {          // after a new key this is another address
                m.toegangAntwoord = { ...Object.fromEntries(Object.entries(m.toegangAntwoord ?? {}).filter(([, a]) => clock() - a.at < ANTWOORD_MS)), [x.id]: { at: clock(), fout } };
            });
        } finally { bezig.delete(x.id); }
    }

    return {
        opdracht: (...a) => { opdracht(...a).catch(() => log.error("usage-api: toegang: bewaren mislukt")); }, sluit, afval, ruim,
        // For the screen of this person: only the invitations made there.
        meta: ik => ({ ...toegang.overzicht(ik), server: pub, ...(toegang.isBeheerder(ik) ? { uitnodigen: config.oude_adres_dicht === true } : {}),
            uitnodigingen: toegang.uitnodigingen().filter(u => u.door === ik && !u.gebruikt && clock() < u.tot).map(({ id, soort, persoon, naam, groep, code, tot }) => ({ id, soort, persoon, naam, groep, tot, code: `${code}.${vinger}` })) }),
        start() {
            const lijst = toegang.uitnodigingen(), leeft = new Set([...lijst.map(u => u.code), ...toegang.personen().map(id => { try { return personen.sleutel(id); } catch { return null; } })]);
            // Left from a stop half way. A key that is still in use was not replaced yet. Rules closed: not known, so wait.
            if (toegang.open()) for (const naam of fs.readdirSync(map).filter(n => n.endsWith(".oud"))) {
                const bestand = path.join(map, naam);
                if (leeft.has(fs.readFileSync(bestand, "utf8"))) fs.rmSync(bestand); else ruim(bestand);
            }
            lijst.forEach(open);
        },
        opnieuw() { for (const [bestand, loopt] of resten) if (!loopt && !dicht) ruim(bestand); },
        close() { dicht = true; for (const k of [...kanalen.values()]) k.stop(); }
    };
}
