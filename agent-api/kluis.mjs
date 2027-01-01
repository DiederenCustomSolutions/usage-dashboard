// Strong encryption of everything on the new database address (nieuw_adres in config.json, off by default).
//
// From the login key (inlog-geheim.mjs, 256 random bits) follows one data key, and from that the secret address and a
// key per branch, each with its own label. The address is as secret as a key: never in a log, an error or the old address.
// A message is sealed for one version, full path, writer and number; anything else does not open. The nonce is random
// for every message and never derived from the number.
// The browser uses the same form; test/kluis-voorbeelden.json holds fixed examples for both.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const LABEL = "usage-data-v1", VERSIE = 1;
const MAX_TEKENS = 3_000_000;
const TEKST_RE = /^[A-Za-z0-9_-]+$/;
const leidAf = (sleutel, label, lengte) => Buffer.from(hkdfSync("sha256", sleutel, Buffer.alloc(0), `${LABEL}:${label}`, lengte));

export function createKluis(inlogSleutel) {
    const gegevens = leidAf(Buffer.from(inlogSleutel, "base64url"), "gegevens", 32);
    const adres = leidAf(gegevens, "adres", 24).toString("base64url");
    const sleutels = new Map();
    function sleutelVan(tak) {
        if (!sleutels.has(tak)) { if (sleutels.size > 200) sleutels.clear(); sleutels.set(tak, leidAf(gegevens, `tak:${tak}`, 32)); }
        return sleutels.get(tak);
    }
    const zegel = (tak, schrijver, n) => Buffer.from(JSON.stringify([VERSIE, `profiles/${adres}/${tak}`, schrijver, n]), "utf8");

    function sluit(tak, schrijver, n, inhoud) {
        const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", sleutelVan(tak), iv).setAAD(zegel(tak, schrijver, n));
        const d = Buffer.concat([c.update(JSON.stringify(inhoud), "utf8"), c.final(), c.getAuthTag()]);
        return { v: VERSIE, s: schrijver, n, iv: iv.toString("base64url"), d: d.toString("base64url") };
    }

    // null for anything that was not sealed for exactly this branch and writer.
    function open(tak, schrijver, bericht, max = MAX_TEKENS) {
        try {
            const { v, s, n, iv, d } = bericht;
            if (v !== VERSIE || s !== schrijver || !Number.isSafeInteger(n) || n < 1 || typeof d !== "string" || d.length > max || !TEKST_RE.test(d) || !/^[A-Za-z0-9_-]{16}$/.test(iv)) return null;
            const alles = Buffer.from(d, "base64url"), eind = alles.length - 16;
            const c = createDecipheriv("aes-256-gcm", sleutelVan(tak), Buffer.from(iv, "base64url"), { authTagLength: 16 }).setAAD(zegel(tak, schrijver, n)).setAuthTag(alles.subarray(eind));
            const inhoud = JSON.parse(Buffer.concat([c.update(alles.subarray(0, eind)), c.final()]).toString("utf8"));
            return inhoud && typeof inhoud === "object" && !Array.isArray(inhoud) ? inhoud : null;
        } catch { return null; }
    }
    return { adres, sluit, open };
}
