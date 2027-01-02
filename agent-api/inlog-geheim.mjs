// Encryption of the login traffic between app and server. The Firebase scheme (repeating XOR) is not enough for a
// login link or a pasted code, so these messages are AES-256-GCM before they enter meta.
//
// Both sides hold one login key of 256 random bits, made here on the server. It reaches a device as text that
// is pasted or scanned inside the app: never as a web address (browser history) and never through Firebase.
// Every attempt and direction has its own key: HKDF-SHA256(login key, salt = attempt id, info = direction).
// The same code for the browser is in lib/inloggen.js.
//
//   node agent-api/inlog-geheim.mjs            makes the key if there is none; does not show it
//   node agent-api/inlog-geheim.mjs --link     prints the text to paste (pairing and key); for the shortcut on the pc
//   node agent-api/inlog-geheim.mjs --beheerder   the same with the personal key of the admin (personen.mjs); others get an invitation
import { randomBytes, webcrypto } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { subtle } = webcrypto;
const bytes = tekst => new TextEncoder().encode(tekst);
const SLEUTEL_RE = /^[A-Za-z0-9_-]{43}$/;
export const ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const nieuwId = () => randomBytes(16).toString("base64url");

async function sleutelVoor(sleutel, id, richting) {
    const basis = await subtle.importKey("raw", Buffer.from(sleutel, "base64url"), "HKDF", false, ["deriveKey"]);
    return subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: bytes(id), info: bytes(`usage-inlog-v1:${richting}`) },
        basis, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
// The sequence number and the direction are part of the seal: a message cannot be replayed as another one.
const zegel = (id, richting, n) => bytes(`${richting}|${id}|${n}`);

export async function versleutel(sleutel, id, richting, n, inhoud) {
    const iv = randomBytes(12);
    const d = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: zegel(id, richting, n) },
        await sleutelVoor(sleutel, id, richting), bytes(JSON.stringify(inhoud)));
    return { n, iv: iv.toString("base64url"), d: Buffer.from(d).toString("base64url") };
}

// null for anything that was not sealed with the login key.
export async function ontsleutel(sleutel, id, richting, bericht) {
    try {
        if (!ID_RE.test(id) || !Number.isSafeInteger(bericht.n) || bericht.d.length > 20000) return null;
        const open = await subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(bericht.iv, "base64url"), additionalData: zegel(id, richting, bericht.n) },
            await sleutelVoor(sleutel, id, richting), Buffer.from(bericht.d, "base64url"));
        const inhoud = JSON.parse(new TextDecoder().decode(open));
        return inhoud && typeof inhoud === "object" ? inhoud : null;
    } catch { return null; }
}

export function leesSleutel(bestand) {
    const sleutel = fs.readFileSync(bestand, "utf8").trim();
    if (!SLEUTEL_RE.test(sleutel)) throw new Error("inlogsleutel is ongeldig");
    return sleutel;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const configPath = process.env.USAGE_API_CONFIG || path.join(os.homedir(), ".config", "usage-api", "config.json");
    const naast = naam => path.resolve(path.dirname(configPath), naam);
    try {
        const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (!config.inlog_app) throw new Error("uit");
        const bestand = naast(config.inlog_app.sleutel_bestand ?? "inlog-sleutel");
        if (process.argv[2] === "--beheerder") {
            const { beheerder } = JSON.parse(fs.readFileSync(naast("toegang.json"), "utf8"));
            console.log(`usage-login:#lk=${leesSleutel(naast(path.join("personen", `${beheerder}.sleutel`)))}`);
        } else if (process.argv[2] === "--link") {
            const { pairingKey, binId } = JSON.parse(fs.readFileSync(naast(config.sync_bestand || "sync.json"), "utf8"));
            if (!pairingKey || !binId) throw new Error("koppeling");
            console.log(`usage-login:?${new URLSearchParams({ key: pairingKey, bin: binId, provider: "firebase" })}#lk=${leesSleutel(bestand)}`);
        } else {
            if (!fs.existsSync(bestand)) fs.writeFileSync(bestand, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
            leesSleutel(bestand);
            console.log("De inlogsleutel staat klaar.");
        }
    } catch {
        console.error("Controleer inlog_app in config.json, de inlogsleutel en sync.json.");       // no details: they can hold a secret
        process.exitCode = 1;
    }
}
