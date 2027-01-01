// node --test v2/server.test.mjs: who gets in, what may be asked, and that the token stays on the server.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createServer } from "./server.mjs";

const TOKEN = "geheim-token", WIE = "iemand@voorbeeld.nl", HOST = "server.voorbeeld.ts.net", VAN = "100.64.0.9", ZELF = "100.64.0.1";
const gevraagd = [];
let antwoord = () => new Response('{"accounts":[]}');
const server = createServer({ gebruikers: [WIE], host: HOST, lokaal: () => ["127.0.0.1", ZELF], token: TOKEN, api: "http://api.test", fetchImpl: async (url, o) => { gevraagd.push([url, o.headers.Authorization, o.method]); return antwoord(); } });
await new Promise(r => server.listen(0, "127.0.0.1", r));
test.after(() => { server.closeAllConnections(); server.close(); });
const vraag = (pad, { wie = WIE, method = "GET", site = "same-origin", host = HOST + ":8444", van = VAN } = {}) => new Promise((r, x) => {
    const q = http.request({ host: "127.0.0.1", port: server.address().port, path: pad, method, headers: { host, ...(van && { "x-forwarded-for": van }), ...(wie && { "tailscale-user-login": wie }), ...(site && { "sec-fetch-site": site }) } }, res => {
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
    for (const host of ["kwaad.voorbeeld", "127.0.0.1:8790", "localhost", HOST + ".kwaad.nl", "x" + HOST]) assert.equal((await vraag("/", { host })).code, 403, host);
    assert.equal((await vraag("/", { host: HOST.toUpperCase() })).code, 200);
    for (const van of [null, ZELF, "::ffff:" + ZELF, "127.0.0.1", "onzin", `${VAN}, ${ZELF}`]) for (const pad of ["/", "/api/usage?ververs=1"]) assert.equal((await vraag(pad, { van })).code, 403, String(van));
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
test("no token in an answer, also when usage-api refuses or is away", async () => {
    antwoord = () => new Response("{}", { status: 401 }); assert.equal((await vraag("/api/quota")).code, 502);
    antwoord = () => { throw new Error("weg " + TOKEN); };
    const r = await vraag("/api/quota"); assert.equal(r.code, 502); assert.ok(!(r.tekst + JSON.stringify(r.kop)).includes(TOKEN));
});
