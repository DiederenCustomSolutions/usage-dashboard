// A whole made-up world for onboarding: database, usage-api, the trial service of v2, the website, and a server that answers logins.
// Nothing leaves this pc. Used by test-onboarding.cjs; `node meetscripts/onboarding-proef.cjs` keeps it running to click through.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const repo = path.join(__dirname, '..');
const KEY = 'LT-PROEF1', WIE = 'iemand@voorbeeld.nl', TOKEN = 'geheim-token-van-de-proef', SLEUTEL = randomBytes(32).toString('base64url');
const xor = b => { const k = Buffer.from(KEY); return b.map((x, i) => x ^ k[i % k.length]); };
const dicht = o => ({ data: xor(Buffer.from(JSON.stringify(o))).toString('base64') }), los = d => JSON.parse(xor(Buffer.from(d.data, 'base64')).toString());

// inloggen: the setting of the trial service. uitnodigen: with a made-up exchange of invites, which the real server does not have yet. vanzelf: a login is answered at once, as the real server would.
async function maakWereld({ inloggen = true, uitnodigen = false, vanzelf = false, poort = 0 } = {}) {
    const { versleutel, ontsleutel, nieuwId } = await import('../agent-api/inlog-geheim.mjs');
    const nu = Date.now(), uur = 3600e3;
    const cijfers = (a, b) => ({ lastSynced: Date.now(), plan: 'Pro', pctRemaining: a, pctRemaining5h: a, pctRemainingWeekly: b, resetSessionAbsoluteTs: nu + 2 * uur, reset5hAbsoluteTs: nu + 2 * uur, resetWeeklyAbsoluteTs: nu + 60 * uur });
    const w = { KEY, SLEUTEL, meta: { schema: 2 }, geschreven: [], antwoorden: {}, n: 0,
        uitnodigingen: new Map(),
        status: { 'pid-a': { label: 'Anna', lastSeen: nu, syncStatus: { claude: cijfers(70, 55), chatgpt: cijfers(40, 62) } }, 'pid-b': { label: 'Bram', lastSeen: nu, syncStatus: { chatgpt: cijfers(85, 30) } } } };
    const open = new Set(); let nr = 0;
    const meld = () => { nr++; for (const r of open) r.write('event: put\ndata: {}\n\n'); };
    w.zet = m => { w.meta = m; meld(); };
    w.stand = async aan => { const { inlogStand, ...rest } = w.meta, id = nieuwId(); w.zet(aan ? { ...rest, inlogStand: { id, ...await versleutel(SLEUTEL, id, 'stand', Date.now(), { logins: [] }) } } : rest); };
    w.antwoord = async (id, inhoud) => { w.n = Math.max(w.n + 1, Date.now()); w.antwoorden[id] = inhoud; w.zet({ ...w.meta, inlogAntwoord: { ...w.meta.inlogAntwoord, [id]: { at: w.n, ...await versleutel(SLEUTEL, id, 'server', w.n, inhoud) } } }); };
    w.vragen = async () => Object.fromEntries(await Promise.all(Object.entries(w.meta.inlogVraag || {}).map(async ([id, b]) => [id, await ontsleutel(SLEUTEL, id, 'app', b)])));
    w.link = async (id, naam, soort) => w.antwoord(id, soort === 'codex' ? { stap: 'inloggen', link: 'https://auth.openai.com/voorbeeld', code: 'ABCD-12345', plakken: false, tot: Date.now() + 9e5 } : { stap: 'inloggen', link: 'https://accounts.google.com/voorbeeld', plakken: true, tot: Date.now() + 9e5 });
    w.tegel = (naam, soort) => { const dienst = soort === 'codex' ? 'chatgpt' : 'antigravity', id = `meter-${soort}-${naam}`; w.status[id] = { label: naam, lastSeen: Date.now(), meter: { dienst }, syncStatus: { [dienst]: cijfers(91, 77) } }; w.zet({ ...w.meta, meterTegels: { ...w.meta.meterTegels, [id]: { dienst } } }); };
    // What the login page of the service tells the real server.
    w.ingelogd = async () => { for (const [id, v] of Object.entries(await w.vragen())) if (v?.type !== 'stop' && w.antwoorden[id]?.stap === 'inloggen') { const wie = w.wie[id]; await w.antwoord(id, { stap: 'controle' }); await w.antwoord(id, { stap: 'gelukt' }); return wie; } };
    w.wie = {};
    // Works once. What the real one will give is a key of that person; here it is the made-up pairing.
    w.nodig = basis => { const code = randomBytes(18).toString('base64url'); w.uitnodigingen.set(code, { koppel: w.allesIn }); return `${basis}#invite=${code}`; };
    const volg = async () => { for (const [id, v] of Object.entries(await w.vragen())) {
        if (v?.type === 'start' && !w.wie[id]) { w.wie[id] = v; if (vanzelf) await w.link(id, v.naam, v.soort); }
        if (vanzelf && v?.type === 'code' && w.antwoorden[id]?.stap === 'inloggen') await w.ingelogd();
    } };
    await w.stand(true);

    const db = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x'), isMeta = u.pathname.endsWith('/meta.json');
        for (const k of ['origin', 'headers', 'methods']) res.setHeader('access-control-allow-' + k, '*');
        res.setHeader('access-control-expose-headers', 'etag');
        if (req.method === 'OPTIONS') return res.end();
        if (u.pathname === '/ingelogd') return w.ingelogd().then(() => res.end('ok'));
        if (u.pathname === '/ruil') { const code = u.searchParams.get('code'), uit = w.uitnodigingen.get(code); w.uitnodigingen.delete(code); return res.end(JSON.stringify(uit || { fout: 'ongeldig' })); }
        if (/event-stream/.test(req.headers.accept || '')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: put\ndata: {}\n\n'); open.add(res); req.on('close', () => open.delete(res)); return; }
        res.setHeader('content-type', 'application/json');
        if (req.method === 'GET') { res.setHeader('etag', 'e' + nr); return res.end(JSON.stringify(isMeta ? dicht(w.meta) : u.pathname.endsWith('/status.json') ? Object.fromEntries(Object.entries(w.status).map(([k, v]) => [k, dicht(v)])) : null)); }
        let b = ''; req.on('data', c => { b += c; }).on('end', () => {
            w.geschreven.push({ van: req.headers.origin, pad: u.pathname, versie: req.headers['if-match'], voor: w.meta, na: isMeta ? los(JSON.parse(b)) : null, ruw: b });
            if (isMeta && req.headers['if-match'] && req.headers['if-match'] !== 'e' + nr) { res.writeHead(412); return res.end('{}'); }
            if (isMeta) { w.zet(los(JSON.parse(b))); volg(); }
            res.end('{}');
        });
    });
    // The refresh of usage-api measures: a new account gets its first figures.
    const api = http.createServer((req, res) => { if (/ververs=1/.test(req.url)) for (const [id, a] of Object.entries(w.antwoorden)) if (a.stap === 'gelukt' && !w.status[`meter-${w.wie[id].soort}-${w.wie[id].naam}`]) w.tegel(w.wie[id].naam, w.wie[id].soort); res.setHeader('content-type', 'application/json'); res.end('{"accounts":[],"ververst":true}'); });
    const luister = (s, p = 0) => new Promise(r => s.listen(p, '127.0.0.1', () => r(s.address().port)));
    const dbPoort = await luister(db), apiPoort = await luister(api), map = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-'));
    for (const f of ['index.html', 'app.js', 'style.css', 'manifest.webmanifest', 'assets', 'lib', 'v2']) fs.cpSync(path.join(repo, f), path.join(map, f), { recursive: true });
    fs.writeFileSync(path.join(map, 'app.js'), fs.readFileSync(path.join(map, 'app.js'), 'utf8').replace(/(FIREBASE_DB_URL = )"[^"]+"/, `$1"http://127.0.0.1:${dbPoort}"`));
    if (uitnodigen) fs.writeFileSync(path.join(map, 'lib', 'welkom.js'), fs.readFileSync(path.join(map, 'lib', 'welkom.js'), 'utf8').replace('let uitnodigingRuil = null;', `let uitnodigingRuil = code => fetch('http://127.0.0.1:${dbPoort}/ruil?code=' + code).then(r => r.json());`));
    const { createServer } = await import('file:///' + path.join(map, 'v2', 'server.mjs').replaceAll('\\', '/'));
    const dienst = createServer({ gebruikers: [WIE], host: '127.0.0.1', token: TOKEN, api: `http://127.0.0.1:${apiPoort}`, repo: map, inloggen }), dienstPoort = await luister(dienst);
    // What tailscale serve puts on a request.
    const deur = http.createServer((req, res) => { req.pipe(http.request({ port: dienstPoort, host: '127.0.0.1', path: req.url, method: req.method, headers: { ...req.headers, host: 'localhost', 'x-forwarded-host': req.headers.host, 'tailscale-user-login': WIE, 'x-forwarded-for': '100.64.0.9' } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); })); });
    const site = http.createServer((req, res) => {
        const f = path.join(map, new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html'));
        if (!f.startsWith(map) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
    });
    w.v2 = `http://127.0.0.1:${await luister(deur, poort)}/`; w.site = `http://127.0.0.1:${await luister(site)}/`; w.db = `http://127.0.0.1:${dbPoort}`;
    w.koppel = basis => `${basis}index.html?key=${KEY}&bin=proef&provider=firebase`; w.allesIn = `usage-login:?key=${KEY}&bin=proef&provider=firebase#lk=${SLEUTEL}`;
    w.stop = () => { for (const s of [db, api, dienst, deur, site]) { s.closeAllConnections(); s.close(); } fs.rmSync(map, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); };
    return w;
}
module.exports = { maakWereld };
if (require.main === module) maakWereld({ vanzelf: true, uitnodigen: true, inloggen: !process.argv.includes('--uit') }).then(w => console.log(JSON.stringify({ v2: w.v2, db: w.db, gekoppeld: w.koppel(w.v2), code: w.allesIn, uitnodiging: w.nodig(w.v2) })));
