// node --test v2/server.test.mjs: who gets in, what may be asked, and that the token stays on the server.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";
import { createServer, groepenVan } from "./server.mjs";

const TOKEN = "geheim-token", WIE = "iemand@voorbeeld.nl", HOST = "server.voorbeeld.ts.net", VAN = "100.64.0.9", ZELF = "100.64.0.1";
const gevraagd = [];
let antwoord = () => new Response('{"accounts":[]}');
const server = createServer({ gebruikers: [WIE], host: HOST, lokaal: () => ["127.0.0.1", ZELF], token: TOKEN, api: "http://api.test", fetchImpl: async (url, o) => { gevraagd.push([url, o.headers.Authorization, o.method]); return antwoord(); } });
await new Promise(r => server.listen(0, "127.0.0.1", r));
test.after(() => { server.closeAllConnections(); server.close(); });
// The headers as tailscale serve 1.104.7 sends them to a socket, measured on the server: Host is always localhost, the name that was
// asked for is in X-Forwarded-Host, and login, name and origin replace what a visitor sends under those names.
const viaTailscale = ({ wie, host, van, zelf = {} }) => ({ ...Object.fromEntries(Object.entries(zelf).filter(([k]) => !/^(host|x-forwarded-(host|for|proto)|tailscale-user-(login|name|profile-pic))$/i.test(k))),
    host: "localhost", "x-forwarded-proto": "https", ...(host != null && { "x-forwarded-host": host }), ...(van && { "x-forwarded-for": van }), ...(wie && { "tailscale-user-login": wie }) });
const vraag = (pad, { wie = WIE, method = "GET", site = "same-origin", host = HOST + ":8444", van = VAN, zelf, koppen = viaTailscale({ wie, host, van, zelf }) } = {}) => new Promise((r, x) => {
    const q = http.request({ host: "127.0.0.1", port: server.address().port, path: pad, method, headers: { ...koppen, ...(site && { "sec-fetch-site": site }) } }, res => {
        let t = ""; res.setEncoding("utf8").on("data", d => { t += d; }).on("end", () => r({ code: res.statusCode, tekst: t, kop: res.headers }));
    });
    q.on("error", x); q.end();
});

test("only the named login gets in, for files and for figures", async () => {
    for (const pad of ["/", "/app.js", "/api/quota"]) for (const wie of [null, "ander@voorbeeld.nl", WIE + ", ander@voorbeeld.nl"]) assert.equal((await vraag(pad, { wie })).code, 403, pad + wie);
    assert.equal((await vraag("/", { wie: WIE.toUpperCase() })).code, 200);
    assert.deepEqual(gevraagd, []);
});
test("only under its own name, and only from another device", async () => {
    for (const host of [null, "", "kwaad.voorbeeld", "127.0.0.1:8790", "localhost", `${HOST}, kwaad.nl`, HOST + ".kwaad.nl", "x" + HOST]) assert.equal((await vraag("/", { host })).code, 403, host);
    for (const host of [HOST, HOST + ":8444", HOST.toUpperCase() + ":8444"]) assert.equal((await vraag("/", { host })).code, 200, host);
    for (const van of [null, ZELF, "::ffff:" + ZELF, "127.0.0.1", "onzin", `${VAN}, ${ZELF}`]) for (const pad of ["/", "/api/usage?ververs=1"]) assert.equal((await vraag(pad, { van })).code, 403, String(van));
    assert.deepEqual(gevraagd, []);
});
test("headers a visitor fills in do not help", async () => {
    const goed = { Host: HOST, "X-Forwarded-Host": HOST + ":8444", "X-Forwarded-For": VAN, "Tailscale-User-Login": WIE };
    // Tailscale writes over them: what it knows itself decides.
    for (const fout of [{ host: "kwaad.voorbeeld" }, { van: ZELF }, { wie: "ander@voorbeeld.nl" }]) assert.equal((await vraag("/", { ...fout, zelf: goed })).code, 403, JSON.stringify(fout));
    assert.equal((await vraag("/", { zelf: { "X-Forwarded-Host": "kwaad.voorbeeld", "Tailscale-User-Login": "ander@voorbeeld.nl" } })).code, 200);
    // Names that only look like it pass through Tailscale, and count for nothing.
    assert.equal((await vraag("/", { wie: null, zelf: { Tailscale_User_Login: WIE } })).code, 403);
    assert.equal((await vraag("/", { host: null, zelf: { X_Forwarded_Host: HOST } })).code, 403);
    // The right name in Host alone is not enough.
    assert.equal((await vraag("/", { koppen: { host: HOST + ":8444", "x-forwarded-for": VAN, "tailscale-user-login": WIE } })).code, 403);
    assert.deepEqual(gevraagd, []);
});
test("read only, known questions and filters, only from its own page", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.equal((await vraag("/api/usage", { method })).code, 405);
    for (const site of [null, "cross-site", "same-site", "none"]) assert.equal((await vraag("/api/quota", { site })).code, 403);
    for (const pad of ["/api/mcp", "/api/constructor", "/api/../mcp", "/api/quota/x"]) assert.equal((await vraag(pad)).code, 404, pad);
    assert.equal((await vraag("/api/trend?account=a&token=x")).code, 400);
    assert.deepEqual(gevraagd, []);
    assert.equal((await vraag("/api/trend?account=a&venster=week")).code, 200);
    assert.deepEqual(gevraagd.splice(0), [["http://api.test/v1/trend?account=a&venster=week", "Bearer " + TOKEN, undefined]]);
});
test("only the files of the website; the app always with the lock", async () => {
    for (const pad of ["/v2/server.mjs", "/v2/proef.js", "/v2/slot.js", "/sw.js", "/.git/config", "/lib/../v2/server.mjs", "/lib/%2e%2e/manifest.json", "/agent-api/server.mjs", "/manifest.json"]) assert.equal((await vraag(pad)).code, 404, pad);
    const app = await vraag("/app.js?v=1");
    assert.match(app.tekst, /function initApp/); assert.ok(app.tekst.indexOf("Trial: read only") > 0 && app.tekst.indexOf("Trial: read only") < app.tekst.indexOf("const APP_VERSION"), "the lock comes first");
    assert.doesNotMatch((await vraag("/")).tekst, /proef\.js/);
});
test("its own name and icons; the files of the website stay as they are", async () => {
    const html = (await vraag("/")).tekst, { tekst, kop } = await vraag("/manifest.webmanifest"), m = JSON.parse(tekst), oud = JSON.parse(fs.readFileSync(new URL("../manifest.webmanifest", import.meta.url), "utf8").replace(/^\uFEFF/, ""));
    assert.equal(kop["content-type"], "application/manifest+json"); assert.notEqual(m.name, oud.name); assert.notEqual(m.short_name, oud.short_name);
    assert.ok(html.includes(`<meta name="apple-mobile-web-app-title" content="${m.short_name}">`)); assert.doesNotMatch(html, /assets\/icon-/);
    const links = [...html.matchAll(/<link rel="(?:apple-touch-)?icon"[^>]* href="([^"]+)"/g)].map(l => l[1]); assert.equal(links.length, 3);
    for (const [src, sizes] of [...m.icons.map(i => [i.src, i.sizes]), ...links.map(l => [l, null])]) {
        const r = await vraag("/" + src); assert.equal(r.code, 200, src);
        if (sizes) { const b = fs.readFileSync(new URL(src, import.meta.url)); assert.equal(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, sizes, src); }
    }
    for (const doel of ["any", "maskable"]) for (const maat of ["192x192", "512x512"]) assert.equal(m.icons.filter(i => i.purpose === doel && i.sizes === maat).length, 1, doel + maat);
    for (const pad of ["/icoon/../server.mjs", "/icoon/%2e%2e/slot.js", "/icoon/x.js"]) assert.equal((await vraag(pad)).code, 404, pad);
});
test("groups: tiles and history per group, no owners or members, and a wrong form is refused", async () => {
    const config = { groepen: [{ id: "een", naam: "Een", leden: ["anna"], accounts: ["a1", "a2"] }, { id: "twee", naam: "Twee", accounts: ["a2"] }],
        accounts: [{ id: "a1", naam: "Anna", eigenaar: "anna", profiel: "pid-a", dienst: "claude", usage: "claude" }, { id: "a2", naam: "Bram", profiel: "pid-b", dienst: "chatgpt", tegel: "meter-codex-bram", usage: "account2" }] };
    const groepen = groepenVan(config);
    assert.deepEqual(groepen, [{ id: "een", naam: "Een", tegels: ["pid-a|claude", "pid-b|chatgpt", "meter-codex-bram|chatgpt"], historie: ["claude", "account2"] }, { id: "twee", naam: "Twee", tegels: ["pid-b|chatgpt", "meter-codex-bram|chatgpt"], historie: ["account2"] }]);
    assert.deepEqual(groepenVan({}), []);
    const [a, b] = config.accounts, [g] = config.groepen;
    for (const fout of [{ groepen: {} }, { groepen: [g], accounts: [a] }, { groepen: [g, g], accounts: [a, b] }, { accounts: [a, a] }, { accounts: [{ ...a, dienst: "x" }] }, { accounts: [{ ...a, profiel: "a|b" }] }, { groepen: [{ ...g, naam: "" }], accounts: [a, b] }, { groepen: [null] }]) assert.throws(() => groepenVan(fout), JSON.stringify(fout));
    gevraagd.length = 0;
    assert.deepEqual([(await vraag("/api/groepen")).tekst, gevraagd.length], ['{"groepen":[]}', 0]);
    assert.deepEqual([(await vraag("/api/groepen", { wie: "ander@voorbeeld.nl" })).code, (await vraag("/api/groepen", { site: "cross-site" })).code], [403, 403]);
});
test("no token in an answer, also when usage-api refuses or is away", async () => {
    antwoord = () => new Response("{}", { status: 401 }); assert.equal((await vraag("/api/quota")).code, 502);
    antwoord = () => { throw new Error("weg " + TOKEN); };
    const r = await vraag("/api/quota"); assert.equal(r.code, 502); assert.ok(!(r.tekst + JSON.stringify(r.kop)).includes(TOKEN));
});
test("logging in at a service and inviting are off, unless the setting says exactly true", async () => {
    for (const [inloggen, aan] of [[undefined, false], ["true", false], [1, false], [true, true]]) {
        const s = createServer({ gebruikers: [WIE], host: HOST, token: TOKEN, inloggen, uitnodigen: inloggen });
        await new Promise(r => s.listen(0, "127.0.0.1", r));
        const tekst = await new Promise((r, x) => http.get({ host: "127.0.0.1", port: s.address().port, path: "/app.js", headers: viaTailscale({ wie: WIE, host: HOST + ":8444", van: VAN }) }, res => { let t = ""; res.setEncoding("utf8").on("data", d => { t += d; }).on("end", () => r(t)); }).on("error", x));
        s.closeAllConnections(); s.close();
        assert.ok(tekst.startsWith(`const V2_INLOGGEN = ${aan}, V2_UITNODIGEN = ${aan};\n`), String(inloggen));
    }
});
