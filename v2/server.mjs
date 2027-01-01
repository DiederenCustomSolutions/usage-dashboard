// Usage Dashboard v2, the trial in the tailnet. Gives the files of this folder's own checkout and passes a few questions on
// to usage-api. Listens on loopback only: tailscale serve is the one door, adds https and says who is asking.
// Writes nothing, keeps nothing, no timers. The token stays here: never in an answer, an address or the log.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable, pipeline } from "node:stream";
import { fileURLToPath } from "node:url";

const MAP = path.dirname(fileURLToPath(import.meta.url)), REPO = path.dirname(MAP);
const SOORT = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
// Exactly what the website publishes. No sw.js: the trial never shows a stored older version.
const BESTAND = /^(index\.html|app\.js|style\.css|manifest\.webmanifest|assets\/[\w.-]+\.(svg|png)|lib\/[\w.-]+\.js)$/;
// Questions v2 may ask, with the filters it uses. Reading only; ververs is the existing refresh.
const VRAGEN = { usage: ["ververs"], quota: [], trend: ["account", "venster", "van", "tot", "per"], verbruik: ["van", "tot", "groep"], verloop: ["max"] };

export function createServer({ gebruikers, token, api = "http://127.0.0.1:8787", repo = REPO, fetchImpl = fetch }) {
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
            if (!["GET", "HEAD"].includes(req.method)) return nee(405, "Read only");
            const u = new URL(req.url, "http://localhost");
            if (u.pathname.startsWith("/api/")) {
                // Not from a page of somebody else that happens to be open.
                if (req.headers["sec-fetch-site"] !== "same-origin") return nee(403, "No access");
                const soort = u.pathname.slice(5), velden = Object.hasOwn(VRAGEN, soort) ? VRAGEN[soort] : null;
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
            if (!BESTAND.test(naam)) return nee(404, "Not found");
            let inhoud;
            try { inhoud = await fs.promises.readFile(path.join(repo, naam)); } catch { return nee(404, "Not found"); }
            // In one file, so the app never runs without the lock of the trial.
            if (naam === "app.js") inhoud = Buffer.concat([inhoud, Buffer.from("\n;"), await fs.promises.readFile(path.join(MAP, "proef.js"))]);
            stuur(200, SOORT[path.extname(naam)], inhoud);
        } catch { if (res.headersSent) res.destroy(); else nee(500, "Error"); }
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const thuis = path.join(os.homedir(), ".config");
    const config = JSON.parse(fs.readFileSync(path.join(thuis, "usage-v2", "config.json"), "utf8"));
    if (!Array.isArray(config.gebruikers) || !config.gebruikers.length) { console.error("usage-v2: gebruikers ontbreekt in config.json"); process.exit(1); }
    const token = fs.readFileSync(path.join(thuis, "usage-api", "token"), "utf8").trim(), poort = config.poort ?? 8790;
    createServer({ gebruikers: config.gebruikers, token, api: config.api }).listen(poort, "127.0.0.1", () => console.log(`usage-v2: 127.0.0.1:${poort}`));
}
