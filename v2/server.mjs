// Usage Dashboard v2, the trial in the tailnet. Gives the files of this folder's own checkout and passes a few questions on
// to usage-api. Listens on a socket in a folder of its own user, no network port: tailscale serve is the one door, adds
// https and says who is asking and from where. Nobody else on this server can reach it to make that up.
// Writes nothing, keeps nothing, no timers. The token stays here: never in an answer, an address or the log.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable, pipeline } from "node:stream";
import { fileURLToPath } from "node:url";

const MAP = path.dirname(fileURLToPath(import.meta.url)), REPO = path.dirname(MAP);
const SOORT = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
// Exactly what the website publishes. No sw.js: the trial never shows a stored older version.
const BESTAND = /^(index\.html|app\.js|style\.css|manifest\.webmanifest|assets\/[\w.-]+\.(svg|png)|lib\/[\w.-]+\.js)$/;
// Of v2 itself, so the installed app has its own name and icon and the files of the website stay as they are.
const EIGEN = /^(manifest\.webmanifest|wizard\.(js|css)|icoon\/[\w.-]+\.(svg|png))$/;
const KOP = [[/<link rel="apple-touch-icon" [^>]*>/, '<link rel="apple-touch-icon" href="icoon/apple-180.png">'],
    [/<link rel="icon" [^>]*>/, '<link rel="icon" type="image/png" sizes="32x32" href="icoon/icon-32.png">\n    <link rel="icon" type="image/svg+xml" href="icoon/icon.svg">'],
    [/(<meta name="apple-mobile-web-app-title" content=)"[^"]*"/, '$1"Usage 2"'],
    // First of all scripts: the browser offers to install only once.
    [/<head>/, '<head>\n    <script src="wizard.js"></script>'], [/<\/head>/, '    <link rel="stylesheet" href="wizard.css">\n</head>']];
// Questions v2 may ask, with the filters it uses. Reading only; ververs is the existing refresh.
const VRAGEN = { usage: ["ververs"], quota: [], trend: ["account", "venster", "van", "tot", "per"], verbruik: ["van", "tot", "groep"], verloop: ["max"] };

// "groepen" and "accounts" of config.json, in the form of toegang.json (agent-api): the tiles and the history accounts per group.
// A view only: who may see what is decided somewhere else. Gives no owners, members or account names. A wrong form throws.
const DIENSTEN = ["claude", "chatgpt", "zai", "gemini", "antigravity"];
const sleutel = x => typeof x === "string" && /^[\w-]{1,128}$/.test(x), leeg = x => x === undefined || sleutel(x);
export function groepenVan({ groepen = [], accounts = [] }) {
    const eis = (ok, wat) => { if (!ok) throw new Error(wat); }, uniek = rij => new Set(rij.map(x => x.id)).size === rij.length;
    eis(Array.isArray(groepen) && Array.isArray(accounts), "geen lijst");
    eis(accounts.every(a => a && sleutel(a.id) && sleutel(a.profiel) && DIENSTEN.includes(a.dienst) && leeg(a.tegel) && leeg(a.usage)) && uniek(accounts), "accounts");
    const bij = new Map(accounts.map(a => [a.id, a]));
    eis(groepen.every(g => g && sleutel(g.id) && typeof g.naam === "string" && g.naam.trim() && g.naam.length <= 40 && Array.isArray(g.accounts) && g.accounts.every(id => bij.has(id))) && uniek(groepen), "groepen");
    return groepen.map(g => {
        const van = g.accounts.map(id => bij.get(id));
        return { id: g.id, naam: g.naam, tegels: van.flatMap(a => [a.profiel, a.tegel].filter(Boolean).map(t => `${t}|${a.dienst}`)), historie: [...new Set(van.map(a => a.usage).filter(Boolean))] };
    });
}

const eigenAdressen = () => Object.values(os.networkInterfaces()).flat().map(a => a.address);
export function createServer({ gebruikers, host, token, lokaal = eigenAdressen, api = "http://127.0.0.1:8787", repo = REPO, inloggen = false, uitnodigen = false, groepen = [], fetchImpl = fetch }) {
    const mag = new Set(gebruikers.map(g => String(g).toLowerCase()));
    return http.createServer(async (req, res) => {
        const stuur = (code, soort, inhoud, extra = {}) => {
            res.writeHead(code, { "Content-Type": soort, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", ...extra });
            // Figures pass through as they come: a whole history never sits in memory.
            if (inhoud instanceof Readable && req.method !== "HEAD") return pipeline(inhoud, res, () => {});
            inhoud?.destroy?.();
            res.end(req.method === "HEAD" || inhoud instanceof Readable ? undefined : inhoud);
        };
        const nee = (code, tekst) => stuur(code, "text/plain; charset=utf-8", tekst);
        try {
            // Set by tailscale serve, which removes what a visitor sends under this name. Absent for tagged devices.
            const wie = req.headers["tailscale-user-login"];
            if (typeof wie !== "string" || !mag.has(wie.toLowerCase())) return nee(403, "No access");
            // Only under its own name, so no page elsewhere can point a name of its own here. Measured: to a socket tailscale serve
            // sends "Host: localhost", and puts the name the visitor asked for in X-Forwarded-Host, over what a visitor sends there.
            if (String(req.headers["x-forwarded-host"]).toLowerCase().replace(/:\d+$/, "") !== host.toLowerCase()) return nee(403, "No access");
            // Whoever works on this server and asks through Tailscale gets the login of its owner. So: another device only.
            const van = String(req.headers["x-forwarded-for"]).replace(/^::ffff:/i, "");
            if (!net.isIP(van) || lokaal().includes(van)) return nee(403, "No access");
            if (!["GET", "HEAD"].includes(req.method)) return nee(405, "Read only");
            const u = new URL(req.url, "http://localhost");
            if (u.pathname.startsWith("/api/")) {
                // Not from a page of somebody else that happens to be open.
                if (req.headers["sec-fetch-site"] !== "same-origin") return nee(403, "No access");
                const soort = u.pathname.slice(5);
                if (soort === "groepen") return stuur(200, "application/json; charset=utf-8", JSON.stringify({ groepen }), { "Cache-Control": "no-store" });
                const velden = Object.hasOwn(VRAGEN, soort) ? VRAGEN[soort] : null;
                if (!velden) return nee(404, "Not found");
                if ([...u.searchParams.keys()].some(k => !velden.includes(k))) return nee(400, "Unknown filter");
                let antwoord;
                try {
                    antwoord = await fetchImpl(`${api}/v1/${soort}${u.search}`, { headers: { Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(60000) });
                } catch { return nee(502, "usage-api does not answer"); }
                // A refusal of the token is our fault, not that of the visitor.
                return stuur(antwoord.ok ? 200 : [400, 503].includes(antwoord.status) ? antwoord.status : 502, "application/json; charset=utf-8", antwoord.body && Readable.fromWeb(antwoord.body), { "Cache-Control": "no-store" });
            }
            const naam = u.pathname === "/" ? "index.html" : u.pathname.slice(1);
            const eigen = EIGEN.test(naam);
            if (!eigen && !BESTAND.test(naam)) return nee(404, "Not found");
            let inhoud;
            try { inhoud = await fs.promises.readFile(path.join(eigen ? MAP : repo, naam)); } catch { return nee(404, "Not found"); }
            if (naam === "index.html") inhoud = KOP.reduce((html, [oud, nieuw]) => html.replace(oud, nieuw), inhoud.toString());
            // In one file and the lock first, so the app never runs without it, also not when it stops halfway.
            if (naam === "app.js") {
                const [slot, proef] = await Promise.all(["slot.js", "proef.js"].map(f => fs.promises.readFile(path.join(MAP, f))));
                inhoud = Buffer.concat([Buffer.from(`const V2_INLOGGEN = ${inloggen === true}, V2_UITNODIGEN = ${uitnodigen === true};\n`), slot, Buffer.from("\n;"), inhoud, Buffer.from("\n;"), proef]);
            }
            stuur(200, SOORT[path.extname(naam)], inhoud);
        } catch { if (res.headersSent) res.destroy(); else nee(500, "Error"); }
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const thuis = path.join(os.homedir(), ".config");
    const config = JSON.parse(fs.readFileSync(path.join(thuis, "usage-v2", "config.json"), "utf8"));
    if (!Array.isArray(config.gebruikers) || !config.gebruikers.length || typeof config.host !== "string" || !config.host) { console.error("usage-v2: gebruikers of host ontbreekt in config.json"); process.exit(1); }
    let groepen;
    try { groepen = groepenVan(config); } catch (e) { console.error("usage-v2: geen groepen, fout in config.json: " + e.message); }
    // Made by systemd, for this user only, and gone when the service stops.
    if (!process.env.RUNTIME_DIRECTORY) { console.error("usage-v2: start als dienst (v2/install.sh)"); process.exit(1); }
    const token = fs.readFileSync(path.join(thuis, "usage-api", "token"), "utf8").trim(), sok = path.join(process.env.RUNTIME_DIRECTORY, "http.sock");
    createServer({ gebruikers: config.gebruikers, host: config.host, token, api: config.api, inloggen: config.inloggen, uitnodigen: config.uitnodigen, groepen }).listen(sok, () => console.log("usage-v2: " + sok));
}
