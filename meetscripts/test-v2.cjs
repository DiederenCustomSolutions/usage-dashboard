// node meetscripts/test-v2.cjs [--net] [--foto=<folder>] [--alleen=<text in the name of a check>]
// v2 next to the app on main, with the same made-up figures: the Dashboard has to be the same to the pixel, on a pc and
// a phone, light and dark. Then the new Analyze and Settings, and the locks of the trial, through the real v2/server.mjs.
// Headless Edge with its own profile; nothing leaves this pc. --net also loads the real fonts and icons.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const repo = path.join(__dirname, '..'), net = process.argv.includes('--net'), optie = n => process.argv.find(a => a.startsWith(n + '='))?.slice(n.length + 1), foto = optie('--foto'), alleen = optie('--alleen');
const KEY = 'LT-PROEF1', TOKEN = 'geheim-token-van-de-proef', WIE = 'iemand@voorbeeld.nl', UUR = 3600e3, DAG = 24 * UUR;
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat) { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await slaap(50); } throw new Error('took too long: ' + wat); }
const dicht = o => { const k = Buffer.from(KEY); return { data: Buffer.from(JSON.stringify(o)).map((x, i) => x ^ k[i % k.length]).toString('base64') }; };
const nu = Date.now(), dag = ms => new Date(ms).toISOString().slice(0, 10);

/* ---- made-up figures ---- */
const cijfers = (o = {}) => ({ lastSynced: nu - 2 * 60000, plan: 'Pro', pctRemaining: 62, pctRemaining5h: 62, pctRemainingWeekly: 71, resetSessionAbsoluteTs: nu + 2 * UUR, reset5hAbsoluteTs: nu + 2 * UUR, resetWeeklyAbsoluteTs: nu + 3 * DAG, ...o });
const status = {
    'pid-a': { label: 'Anna', lastSeen: nu, appVersion: '0.50.0', syncStatus: {
        claude: cijfers({ scopedWeekly: [{ name: 'Fable', pctUsed: 11 }], usageBreakdown: { checkedAt: nu, rows: [{ name: 'Claude Code', pct: 25 }, { name: 'Chats', pct: 6 }] } }),
        chatgpt: cijfers({ pctRemaining5h: 30, pctRemainingWeekly: 20, modelUsage: { units: 'percent', checkedAt: nu, days: [{ date: dag(nu - DAG), models: { 'gpt-6-sol': 3 } }] } }) } },
    'pid-b': { label: 'Bram', lastSeen: nu - 3 * UUR, appVersion: '0.50.0', syncStatus: { chatgpt: cijfers({ lastSynced: nu - 3 * UUR, pctRemaining5h: 88, pctRemainingWeekly: 35 }), ended: { claude: nu - 9 * DAG } } },
    'pid-c': { label: 'Cato', lastSeen: nu, appVersion: '0.50.0', syncStatus: { antigravity: cijfers({ pctRemaining5h: 95, pctRemainingWeekly: 90 }), codex: { lastSynced: nu, pctRemainingMonthly: 60, resetMonthlyAbsoluteTs: nu + 20 * DAG } } },
    'pid-d': { label: 'Dirk', lastSeen: nu - 9 * DAG, appVersion: '0.50.0', syncStatus: { ended: { chatgpt: nu - 9 * DAG } } }
};
const meta = { schema: 2, clients: { 'dev-1': { label: 'Phone (iOS)', name: 'Telefoon Anna', appVersion: '0.49.0', lastSeen: nu - UUR } },
    dashboardConfig: { providersOff: {}, blocks: { 'pid-c|chatgpt': 'hidden' }, labels: { 'pid-a|claude': 'Anna werk' } }, chromeInlog: true };
const accounts = [['claude', 'Claude Anna', 'claude'], ['account1', 'ChatGPT Anna', 'chatgpt'], ['account2', 'ChatGPT Bram', 'chatgpt'], ['account3', 'ChatGPT Dirk', 'chatgpt', true]].map(([id, naam, dienst, weg]) => ({ id, naam, dienst, beeindigd_op: weg ? new Date(nu - 9 * DAG).toISOString() : null,
    vensters: ['5u', 'week'].map(venster => ({ venster, gemeten_op: new Date(nu - 3 * 60000).toISOString(), gebruikt_pct: 30 })) }));
function trend(q) {
    const per = q.get('per') === 'uur' ? UUR : DAG, van = Date.parse(q.get('van')), eind = Date.parse(q.get('tot')) + DAG, n = accounts.findIndex(a => a.id === q.get('account')), perioden = [];
    for (let t = van; t < eind; t += per) {
        const gat = t > nu || (n === 1 && t > nu - 4 * DAG && t < nu - 3 * DAG), fase = q.get('venster') === 'week' ? ((t / DAG + n * 2) % 7) / 7 : ((t / UUR + n) % 5) / 5;
        perioden.push({ start: new Date(t).toISOString(), [n === 2 ? 'zonder_reset' : 'x']: gat ? undefined : { hoogste: { pct: Math.round(fase * (88 - n * 17)) } }, hoogste: gat || n === 2 ? null : { pct: Math.round(fase * (88 - n * 17)) } });
    }
    return { perioden };
}
const MERK = '<b data-vreemd>x</b>';
let apiStuk = false;
const apiVragen = [], geschreven = [];
const api = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    apiVragen.push(`${req.method} ${u.pathname}${u.search}`);
    res.setHeader('content-type', 'application/json');
    if (apiStuk || req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(apiStuk ? 503 : 401); return res.end('{}'); }
    const soort = u.pathname.slice(4);
    res.end(JSON.stringify(soort === 'quota' ? { accounts } : soort === 'trend' ? trend(u.searchParams) : soort === 'usage' ? { accounts: [], ververst: true }
        : soort === 'verbruik' ? { rijen: [['claude', 'claude-opus-5-6', 'claude', 23.5e6], ['claude', 'claude-haiku-5-5', 'claude', 1.8e5], ['account1', 'gpt-6.3-astra', 'codex', 5.9e6], ['account2', 'gpt-6.1-terra' + MERK, 'codex', 2.1e6]].map(([account, model, bron, output]) => ({ account, model, bron, output })) }
        : { metingen: [{ id: 1, account: 'claude', laatst_gezien: new Date(nu).toISOString(), week_pct: 30, reset_tegoeden_json: '=1+1,"x"' }] }));
});

/* ---- the same made-up database behind both apps ---- */
const db = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    for (const k of ['origin', 'headers', 'methods']) res.setHeader('access-control-allow-' + k, '*');
    res.setHeader('access-control-expose-headers', 'etag');
    if (req.method === 'OPTIONS') return res.end();
    if (/event-stream/.test(req.headers.accept || '')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.write('event: put\ndata: {}\n\n'); }
    if (req.method !== 'GET') { geschreven.push((req.headers.origin || '?') + ' ' + u.pathname); req.resume(); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'application/json', etag: 'e' });
    res.end(JSON.stringify(u.pathname.endsWith('/meta.json') ? dicht(meta) : u.pathname.endsWith('/status.json') ? Object.fromEntries(Object.entries(status).map(([k, v]) => [k, dicht(v)])) : null));
});
const open = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));

(async () => {
    const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 }).trim();
    const pak = (naam, wat) => { const map = fs.mkdtempSync(path.join(os.tmpdir(), naam)); execFileSync('tar', ['x'], { cwd: map, input: execFileSync('git', ['archive', wat], { cwd: repo, maxBuffer: 1 << 28, windowsHide: true }), windowsHide: true }); return map; };
    const dbPoort = await open(db), apiPoort = await open(api);
    // v0.50.0 is what is live now; later on main itself this stays the picture to compare with.
    const oudMap = pak('v2-oud-', 'bb941e5'), nieuwMap = fs.mkdtempSync(path.join(os.tmpdir(), 'v2-nieuw-'));
    for (const f of ['index.html', 'app.js', 'style.css', 'manifest.webmanifest', 'assets', 'lib', 'v2']) fs.cpSync(path.join(repo, f), path.join(nieuwMap, f), { recursive: true });
    for (const map of [oudMap, nieuwMap]) fs.writeFileSync(path.join(map, 'app.js'), fs.readFileSync(path.join(map, 'app.js'), 'utf8').replace(/(FIREBASE_DB_URL = )"[^"]+"/, `$1"http://127.0.0.1:${dbPoort}"`));
    const { createServer, groepenVan } = await import('file:///' + path.join(nieuwMap, 'v2', 'server.mjs').replaceAll('\\', '/'));
    // Groups as in config.json; the door gives another list when a check asks for it.
    const TWEE = groepenVan({ groepen: [{ id: 'een', naam: 'Groep Een', accounts: ['a', 'c'] }, { id: 'twee', naam: 'Groep Twee', accounts: ['a', 'b', 'd'] }],
        accounts: [['a', 'pid-a', 'claude', 'claude'], ['b', 'pid-b', 'chatgpt', 'account2'], ['c', 'pid-c', 'chatgpt'], ['d', 'pid-d', 'chatgpt', 'account3']].map(([id, profiel, dienst, usage]) => ({ id, profiel, dienst, usage })) });
    let groepenNu = null;
    const dienst = createServer({ gebruikers: [WIE], host: '127.0.0.1', token: TOKEN, api: `http://127.0.0.1:${apiPoort}`, repo: nieuwMap, groepen: TWEE }), dienstPoort = await open(dienst);
    // The same service with an app.js that stops on its last line.
    const stukMap = fs.mkdtempSync(path.join(os.tmpdir(), 'v2-stuk-'));
    fs.cpSync(nieuwMap, stukMap, { recursive: true }); fs.appendFileSync(path.join(stukMap, 'app.js'), "\n;throw new Error('halfway');");
    const stuk = createServer({ gebruikers: [WIE], host: '127.0.0.1', token: TOKEN, api: `http://127.0.0.1:${apiPoort}`, repo: stukMap }), stukPoort = await open(stuk);
    // What tailscale serve does for a socket (measured): Host becomes localhost, the name that was asked for goes in X-Forwarded-Host,
    // and it says who it is. Also serves a plain copy, as the website does.
    const deur = (map, poort = dienstPoort) => http.createServer((req, res) => {
        if (map) {
            const f = path.join(map, new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html'));
            if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
            res.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(f)] || 'application/octet-stream' });
            return res.end(fs.readFileSync(f));
        }
        if (groepenNu && req.url === '/api/groepen') { res.writeHead(groepenNu.code || 200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(groepenNu)); }
        req.pipe(http.request({ port: poort, host: '127.0.0.1', path: req.url, method: req.method, headers: { ...req.headers, host: 'localhost', 'x-forwarded-host': req.headers.host, 'x-forwarded-proto': 'https', 'tailscale-user-login': WIE, 'x-forwarded-for': '100.64.0.9' } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }));
    });
    // Another service on the same host: what the browser hands it along is kept.
    const koekjes = [], buur = http.createServer((req, res) => { if (req.url === '/buur') koekjes.push(req.headers.cookie || ''); res.end('buur'); });
    const servers = [deur(oudMap), deur(null), deur(nieuwMap), deur(null, stukPoort), buur], [oud, v2, site, half, buurAdres] = (await Promise.all(servers.map(open))).map(p => `http://127.0.0.1:${p}/`);

    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'v2-edge-'));
    const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless', '--no-first-run', '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--hide-scrollbars', '--disable-lcd-text', '--disable-partial-raster', '--disable-checker-imaging', '--disable-composited-antialiasing', '--font-render-hinting=none', '--disable-font-subpixel-positioning', '--remote-debugging-pipe', '--user-data-dir=' + profiel,
        ...(net ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']), 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const klaar = new Promise(r => edge.once('close', r)), wacht = new Map(), fouten = [];
    let volg = 0, rest = '';
    edge.stdio[3].on('error', () => {});
    edge.stdio[4].setEncoding('utf8').on('data', d => {
        const delen = (rest + d).split('\0'); rest = delen.pop();
        for (const deel of delen) {
            const m = JSON.parse(deel);
            if (m.id) { wacht.get(m.id)(m); wacht.delete(m.id); }
            else if (m.method === 'Runtime.exceptionThrown') fouten.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
            else if (m.method === 'Page.javascriptDialogOpening') cdp('Page.handleJavaScriptDialog', { accept: false }, m.sessionId).catch(() => {});
        }
    });
    const cdp = (method, params = {}, sessionId) => new Promise((r, x) => { const id = ++volg; wacht.set(id, m => (m.error ? x(new Error(method + ' ' + m.error.message)) : r(m.result))); edge.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0'); });
    async function pagina(wortel, { telefoon, licht, gekoppeld = true, vooraf = '' } = {}) {
        const { browserContextId } = await cdp('Target.createBrowserContext');
        const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }), doe = (m, p) => cdp(m, p, sessionId);
        await doe('Runtime.enable'); await doe('Page.enable');
        const breed = telefoon ? 390 : 1280;
        const maat = hoog => doe('Emulation.setDeviceMetricsOverride', { width: breed, height: hoog, deviceScaleFactor: 1, mobile: !!telefoon });
        await maat(telefoon ? 844 : 900);
        if (telefoon) await doe('Emulation.setTouchEmulationEnabled', { enabled: true });
        await doe('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: licht ? 'light' : 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
        // One clock for both pages, so a picture never differs by a second. And nothing moves or comes and goes: that shifts
        // the rounding of half pixels, and then the old app differs from itself.
        await doe('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>*, ::before, ::after { animation: none !important; transition: none !important; } .toast-notification, #refresh-status-bar { display: none !important; }</style>'));
            delete Navigator.prototype.serviceWorker; window.__csp = []; document.addEventListener('securitypolicyviolation', e => __csp.push(e.violatedDirective + ' ' + e.blockedURI));
            { const Echt = Date, vast = ${nu + 5000}; window.Date = class extends Echt { constructor(...a) { a.length ? super(...a) : super(vast); } static now() { return vast; } }; }
            /* installing comes first in the trial, see test-wizard.cjs; the checks here go on in the browser */ try { sessionStorage.setItem('ud_v2_in_browser', '1'); } catch {}
            ${vooraf}` });
        const js = async expression => { const r = await doe('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(expression.slice(0, 160) + ': ' + r.exceptionDetails.exception?.description); return r.result.value; };
        const ga = async (vraag = '') => { await doe('Page.navigate', { url: wortel + vraag }); await tot(async () => { try { return await js("document.readyState === 'complete' && typeof initApp === 'function'"); } catch { return false; } }, 'load'); };
        const klaar = async (vraag = '') => {
            await ga(vraag);
            if (gekoppeld) await tot(() => js("document.querySelectorAll('.mp-card').length >= 4"), 'tiles');
            await js("document.fonts.ready.then(() => 1)"); await slaap(400);
        };
        await klaar(gekoppeld ? `?key=${KEY}&bin=proef&provider=firebase` : '');
        const beeld = async () => {
            await js("document.querySelectorAll('.toast-notification').forEach(e => e.remove()); document.getElementById('refresh-status-bar').style.display = 'none'");
            const hoog = await js('Math.ceil(document.documentElement.scrollHeight)'); await maat(hoog);
            // Laid out and drawn again as a whole: what was there before the resize decides the rounding of half pixels otherwise.
            await js("(async () => { const b = document.body, beurt = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); b.style.display = 'none'; await beurt(); b.style.display = ''; await beurt(); })()"); await slaap(250);
            const { data } = await doe('Page.captureScreenshot', { format: 'png' }); await maat(telefoon ? 844 : 900); return data;
        };
        return { js, ga, klaar, doe, beeld, tab: async t => { await js(`document.querySelector('[data-tab="tab-${t}"]').click()`); await slaap(300); }, sluit: () => cdp('Target.disposeBrowserContext', { browserContextId }) };
    }
    const mis = [];
    const proef = async (naam, fn) => { if (alleen && !naam.includes(alleen)) return; try { await fn(); console.log('ok   ' + naam); } catch (e) { mis.push(naam); console.log('FAIL ' + naam + '\n     ' + String(e.message).split('\n').slice(0, 12).join('\n     ')); } };
    const bewaar = (naam, data) => { if (foto) { fs.mkdirSync(foto, { recursive: true }); fs.writeFileSync(path.join(foto, naam + '.png'), Buffer.from(data, 'base64')); } };
    // Two pictures next to each other, and the number of pixels that differ.
    let kijker;
    const naast = (a, b, plak) => kijker.js(`(async () => { const [a, b] = await Promise.all(${JSON.stringify([a, b])}.map(async d => { const i = new Image(); i.src = 'data:image/png;base64,' + d; await i.decode(); return i; }));
        const teken = (w, h, fn) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); fn(x); return [c, x]; };
        if (${!!plak}) return teken(a.width + b.width + 24, Math.max(a.height, b.height), x => { x.fillStyle = '#888'; x.fillRect(0, 0, 1e5, 1e5); x.drawImage(a, 0, 0); x.drawImage(b, a.width + 24, 0); })[0].toDataURL('image/png').slice(22);
        const maat = [a, b].map(i => i.width + 'x' + i.height); if (maat[0] !== maat[1]) return maat.join(' tegen ');
        const [p, q] = [a, b].map(i => teken(i.width, i.height, x => x.drawImage(i, 0, 0))[1].getImageData(0, 0, i.width, i.height).data); let n = 0; for (let k = 0; k < p.length; k += 4) if (p[k] !== q[k] || p[k + 1] !== q[k + 1] || p[k + 2] !== q[k + 2]) n++; return n; })()`);
    try {
        kijker = await pagina(site, { gekoppeld: false });
        await (await pagina(site)).sluit();      // fonts and icons in the cache
        const beelden = async (telefoon, licht) => {
            const soort = `${telefoon ? 'telefoon' : 'pc'}-${licht ? 'licht' : 'donker'}`;
            const p = [await pagina(oud, { telefoon, licht }), await pagina(v2, { telefoon, licht })];
            await proef(`dashboard the same: ${soort}`, async () => {
                // The old app gives one of a few pictures per page, letters half a pixel apart (measured: old against old). So both open
                // until a picture of v2 is exactly one of the old app; a real difference never is.
                const zo = [[], []];
                let x, y;
                for (let keer = 0; keer < 6 && !(x && x === y); keer++) {
                    for (const n of [0, 1]) { if (keer) { await p[n].sluit(); p[n] = await pagina([oud, v2][n], { telefoon, licht }); } zo[n].push(await p[n].beeld()); }
                    x = zo[0].find(d => zo[1].includes(d)); y = x;
                }
                [x, y] = [x || zo[0][0], y || zo[1][0]];
                const b = p[1];
                bewaar(`dashboard-${soort}`, await naast(x, y, true));
                assert.equal(await naast(x, y), 0, 'pixels that differ');
                const html = q => q.js("(() => { const k = document.getElementById('tab-dashboard').cloneNode(true); return k.innerHTML; })()");
                assert.equal(await html(p[0]), await html(b));
                // A check that can fail: one changed letter is seen.
                await b.js("document.querySelector('.mp-card .card-label-display').style.letterSpacing = '1px'");
                assert.notEqual(await naast(x, await b.beeld()), 0);
            });
            for (const tab of ['analytics', 'settings']) await proef(`${tab} fits: ${soort}`, async () => {
                const [a, b] = p;
                await a.tab(tab); await b.tab(tab);
                if (tab === 'analytics') await tot(() => b.js('!!analyze.grafiek'), 'chart');
                else await tot(() => b.js("!!document.querySelector('#agents-status .health-age').textContent && !/Loading/.test(document.getElementById('sync-devices-list').textContent)"), 'devices');
                await slaap(300);
                bewaar(`${tab === 'analytics' ? 'analyze' : tab}-${soort}`, await naast(await a.beeld(), await b.beeld(), true));
                assert.equal(await b.js('document.documentElement.scrollWidth <= innerWidth'), true, 'page is wider than the screen');
                if (telefoon && tab === 'analytics') assert.equal(await b.js("(e => e.scrollWidth <= e.clientWidth + 1)(document.querySelector('#tab-analytics .table-responsive'))"), true, 'table does not fit');
            });
            await p[0].sluit(); await p[1].sluit();
        };
        if (!alleen || 'dashboard the same analytics fits settings fits'.includes(alleen)) await Promise.all([[false, true], [false, false], [true, true], [true, false]].map(c => beelden(...c)));
        geschreven.length = 0;
        const p = await pagina(v2), tekst = id => p.js(`document.getElementById('${id}').innerText`);
        await p.tab('analytics'); await tot(() => p.js('!!analyze.grafiek'), 'chart');
        await proef('analyze: uncertain figures are marked, ended accounts are folded away', async () => {
            const rijen = await p.js("[...document.querySelectorAll('#accounts-body tr')].map(r => [r.className, r.innerText.replace(/\\s+/g, ' ')])");
            assert.equal(rijen.length, 5);
            const van = s => rijen.find(r => r[1].includes(s));
            assert.match(van('Bram')[0], /onzeker/); assert.match(van('Bram')[1], /~12%.*~65%.*— 3h/); assert.match(van('Anna · ChatGPT')[1], /Too fast/);
            assert.match(van('Anna werk')[1], /38%.*29%/); assert.equal(van('Anna werk')[0], ''); assert.match(van('Cato · ChatGPT')[1], /Month used 40%/);
            assert.deepEqual(await p.js("(v => [v.open, v.querySelector('summary').textContent, v.querySelectorAll('li').length])(document.getElementById('accounts-ended'))"), [false, 'Ended (2)', 2]);
        });
        await proef('analyze: tokens of Claude carry no name of a person', async () => {
            const wie = () => p.js("[...document.querySelectorAll('.model-lijst li')].map(l => [l.querySelector('.model-naam').childNodes[1].textContent, l.querySelector('small').textContent]).filter(([m]) => /claude/.test(m)).map(([, w]) => w)");
            assert.deepEqual(await wie(), ['Claude, not split', 'Claude, not split']);
            await p.js("(k => { k.value = 'claude'; k.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('analyze-account'))"); await tot(() => p.js("analyze.grafiek?.data.datasets.length === 1"), 'one account');
            assert.deepEqual(await wie(), ['Claude, not split', 'Claude, not split']);
            await p.js("(k => { k.value = ''; k.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('analyze-account'))"); await tot(() => p.js("analyze.grafiek?.data.datasets.length === 3"), 'all again');
        });
        await proef('analyze: period, limit and account choose what is asked and drawn', async () => {
            assert.deepEqual(await p.js("analyze.grafiek.data.datasets.map(d => d.label)"), ['Claude Anna', 'ChatGPT Anna', 'ChatGPT Bram']);
            assert.ok(await p.js("analyze.grafiek.data.datasets[1].data.includes(null)"), 'a gap stays a gap');
            assert.deepEqual(await p.js("[1, 2].map(n => /0\\.5\\)$/.test(analyze.grafiek.data.datasets[n].segment.borderColor({ p1DataIndex: 1 }) || ''))"), [false, true], 'without a known reset: faint');
            const kleur = await p.js("JSON.stringify([analyze.grafiek.data.datasets[2].borderColor, analyze.grafiek.data.datasets[2].borderDash])");
            apiVragen.length = 0;
            await p.js("document.querySelector('[data-dagen=\"30\"]').click(); document.querySelector('[data-venster=\"5u\"]').click()");
            await p.js("(k => { k.value = 'account2'; k.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('analyze-account'))");
            await tot(() => p.js("analyze.grafiek?.data.datasets.length === 1 && analyze.grafiek.data.datasets[0].label === 'ChatGPT Bram' && analyze.grafiek.data.labels.length === 30"), 'choice');
            assert.equal(await p.js("JSON.stringify([analyze.grafiek.data.datasets[0].borderColor, analyze.grafiek.data.datasets[0].borderDash])"), kleur);
            assert.ok(apiVragen.some(v => /trend\?account=account2&venster=5u&van=[\d-]+&tot=[\d-]+&per=dag/.test(v)));
            assert.match(await tekst('analyze-models'), /gpt-6\.1-terra[\s\S]*2\.1M/); assert.doesNotMatch(await tekst('analyze-models'), /opus/);
            assert.equal(await p.js("document.querySelectorAll('[data-vreemd]').length"), 0);
        });
        await proef('analyze: a limit that was reset, and a limit without figures, are not shown as certain', async () => {
            const rij = o => p.js(`(() => { const oud = state.cloudProfiles; state.cloudProfiles = { x: { label: 'Eva', lastSeen: Date.now(), syncStatus: ${JSON.stringify(o)} } }; renderAccounts(); const r = document.querySelector('#accounts-body tr'), uit = [r.className, r.innerText.replace(/\\s+/g, ' ')]; state.cloudProfiles = oud; renderAccounts(); return uit; })()`);
            const weg = await rij({ claude: cijfers({ resetSessionAbsoluteTs: nu - 60000 }) }); assert.equal(weg[0], 'onzeker'); assert.match(weg[1], /~38%/);
            assert.match((await rij({ gemini: { lastSynced: nu, limitReached: true } }))[1], /Used 100%/);
        });
        await proef('analyze and settings: the gemini pot of Antigravity, and the account that is behind', async () => {
            const v = n => p.js(`[['3p:week', 'gemini:week', '3p:5u', 'gemini:5u'], ['week:fable', 'week', '5u'], ['3p:week']].map(l => vensterVan({ vensters: l.map(venster => ({ venster })) }, '${n}') || null)`);
            assert.deepEqual([await v('week'), await v('5u')], [['gemini:week', 'week', null], ['gemini:5u', '5u', null]]);
            const stand = tijden => p.js(`(async () => { const echt = usageApi; usageApi = async () => ({ accounts: ${JSON.stringify(tijden)}.map(([naam, min, weg]) => ({ id: naam, naam, beeindigd_op: weg || null, vensters: min === null ? [] : [{ venster: 'week', gemeten_op: new Date(Date.now() - min * 60000).toISOString() }] })) });
                await renderAgents(); usageApi = echt; const e = document.querySelector('#agents-status .health-age'); return [e.classList.contains('recent'), e.textContent]; })()`);
            assert.deepEqual(await stand([['Anna', 1], ['Bram', 300]]), [false, 'Bram · 5h 0m ago']);
            assert.deepEqual(await stand([['Anna', 1], ['Bram', null]]), [false, 'Bram · Never measured']);
            assert.deepEqual(await stand([['Anna', 1], ['Cato', 4], ['Dirk', 9000, 'x']]), [true, '4m ago']);
        });
        await proef('analyze: no history gives one line, and the table stays', async () => {
            apiStuk = true; await p.tab('analytics'); await tot(async () => /not available/.test(await tekst('trend-empty')), 'message'); apiStuk = false;
            assert.equal(await p.js("document.querySelectorAll('#accounts-body tr').length"), 5);
        });
        for (const telefoon of [false, true]) await proef(`groups: the choice decides tiles, table, best, trend and models (${telefoon ? 'phone' : 'pc'})`, async () => {
            const q = await pagina(v2, { telefoon }), menu = async () => { await q.js("document.getElementById('profile-switcher-menu').style.display = 'none'; document.getElementById('btn-profile-switcher').click()"); return q.js("[...document.querySelectorAll('#psm-profile-list > :not(.psm-divider)')].map(e => (e.classList.contains('active') ? '*' : '') + (e.querySelector('.psm-name') || e).textContent.trim())"); };
            const kies = async naam => { await menu(); await q.js(`[...document.querySelectorAll('#psm-profile-list button')].find(b => b.querySelector('.psm-name').textContent === '${naam}').click()`); await slaap(200); };
            const tegels = () => q.js("[...document.querySelectorAll('.mp-card')].filter(t => t.offsetHeight).map(t => t.dataset.tileKey).filter(k => k.includes('|')).sort().join()"), titel = () => q.js("document.getElementById('ps-label').textContent");
            const modellen = () => q.js("[...new Set([...document.querySelectorAll('#usage-by-model .um-row')].map(r => r.textContent.match(/Anna|Bram|Cato/)?.[0]))].join()");
            const analyse = () => q.js("({ rijen: [...document.querySelectorAll('#accounts-body tr')].map(r => r.querySelector('th').innerText.replace(/\\s+/g, ' ').trim()), lijnen: (analyze.grafiek?.data.datasets || []).map(d => d.label), keuze: [...document.querySelectorAll('#analyze-account option')].map(o => o.value), klaar: document.querySelectorAll('#accounts-ended li').length, modellen: [...document.querySelectorAll('.model-lijst small')].map(s => s.textContent) })");
            await tot(() => q.js('groepen.lijst.length === 2'), 'groups');
            const alles = await tegels(); assert.equal(await titel(), 'All profiles');
            const M = ['Groep Een', 'Groep Twee', 'Preview. Access is not limited yet.', 'Anna', 'Bram', 'Cato', 'Dirk'];
            assert.deepEqual(await menu(), ['*All', ...M]); bewaar(`groepen-menu-${telefoon ? 'telefoon' : 'pc'}`, await q.beeld());
            assert.equal(await q.js("document.getElementById('block-fab-hidden-badge').textContent"), '1');
            await kies('Groep Twee'); assert.deepEqual([await tegels(), await titel(), await menu()], ['pid-a|claude,pid-b|chatgpt', 'Groep Twee', ['All', M[0], '*' + M[1], ...M.slice(2)]]);
            assert.deepEqual([await q.js("document.getElementById('block-fab-hidden-badge').style.display"), await modellen()], ['none', 'Anna,Bram']);
            await q.js("document.getElementById('profile-switcher-menu').style.display = 'none'"); bewaar(`groepen-dashboard-${telefoon ? 'telefoon' : 'pc'}`, await q.beeld());
            await q.tab('analytics'); await tot(() => q.js('!!analyze.grafiek'), 'chart');
            let a = await analyse(); assert.equal(a.rijen.length, 2); assert.match(a.rijen.join('|'), /Anna werk · Claude[^|]* Best/); assert.deepEqual([a.lijnen, a.keuze, a.klaar], [['Claude Anna', 'ChatGPT Bram'], ['', 'claude', 'account2', 'account3'], 1]);
            assert.deepEqual([...new Set(a.modellen)].sort(), ['ChatGPT Bram', 'Claude, not split']); bewaar(`groepen-analyze-${telefoon ? 'telefoon' : 'pc'}`, await q.beeld());
            // An account of this group that is not in the next one: the choice goes back to all of them.
            await q.js("(k => { k.value = 'account2'; k.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('analyze-account'))"); await tot(async () => (await analyse()).lijnen.join() === 'ChatGPT Bram', 'one account');
            await kies('Groep Een'); await tot(async () => (await analyse()).lijnen.join() === 'Claude Anna', 'other group'); a = await analyse();
            assert.deepEqual([a.keuze, a.klaar, a.rijen.length, await q.js('analyze.account')], [['', 'claude'], 0, 2, '']); assert.match(a.rijen.join('|'), /Cato · ChatGPT/);
            // Kept on this device; the settings keep showing everything.
            await q.ga(); await tot(async () => await titel() === 'Groep Een', 'kept'); await tot(async () => await tegels() === 'pid-a|claude', 'its tiles');
            await q.tab('settings'); assert.ok(await q.js("document.querySelectorAll('#meters-list li').length >= 5 && document.querySelectorAll('#tiles-list li').length >= 5")); await q.tab('dashboard');
            await kies('Bram'); assert.deepEqual([await titel(), (await menu()).filter(x => x[0] === '*')], ['Bram', ['*Bram']]);
            await kies('All'); assert.deepEqual([await tegels(), await titel(), await q.js("localStorage.getItem('lt_groep')")], [alles, 'All profiles', null]);
            await q.sluit();
        });
        await proef('groups: one group, none or no answer gives no choice, and everything shows', async () => {
            for (const g of [{ groepen: TWEE.slice(0, 1) }, { groepen: [] }, { code: 500 }]) {
                groepenNu = g; const q = await pagina(v2, { vooraf: "localStorage.setItem('lt_groep', 'een');" }); await slaap(300);
                await q.js("document.getElementById('btn-profile-switcher').click()");
                assert.deepEqual(await q.js("[...document.querySelectorAll('#psm-profile-list .psm-name')].map(e => e.textContent)"), ['All profiles', 'Anna', 'Bram', 'Cato', 'Dirk']);
                assert.deepEqual(await q.js("[document.querySelectorAll('.psm-note').length, document.querySelectorAll('.mp-card').length >= 4]"), [0, true]); await q.sluit();
            }
            // A chosen group of which nothing is there says so.
            groepenNu = { groepen: [TWEE[0], { id: 'leeg', naam: 'Leeg', tegels: [], historie: [] }] }; const q = await pagina(v2); await tot(() => q.js('groepen.lijst.length === 2'), 'groups');
            await q.js("kiesWeergave(null, 'leeg')"); assert.match(await q.js("document.getElementById('multi-profile-grid').innerText"), /No accounts in this group yet/); await q.sluit(); groepenNu = null;
        });
        await p.tab('settings');
        await proef('settings: names, tiles and services stay in v2 and work on the dashboard', async () => {
            const zet = (sel, doe) => p.js(`(e => { ${doe}; e.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector(${JSON.stringify(sel)}))`);
            await zet('#tiles-list input[type=text][data-pid="pid-b"]', "e.value = 'Bram thuis'");
            await zet('#tiles-list input[type=checkbox][data-pid="pid-c"][data-provider="chatgpt"]', 'e.checked = true');
            await zet('#tiles-list input[type=checkbox][data-pid="pid-a"][data-provider="chatgpt"]', 'e.checked = false');
            const tegels = () => p.js("[...document.querySelectorAll('.mp-card')].map(t => t.dataset.tileKey).filter(k => k.includes('|')).sort().join()");
            assert.equal(await tegels(), 'pid-a|claude,pid-b|chatgpt,pid-c|antigravity,pid-c|chatgpt');
            await p.ga(); await tot(() => p.js("document.querySelectorAll('.mp-card').length === 5"), 'tiles');
            assert.equal(await tegels(), 'pid-a|claude,pid-b|chatgpt,pid-c|antigravity,pid-c|chatgpt');
            assert.match(await p.js("document.getElementById('multi-profile-grid').innerText"), /Bram thuis/);
            await p.tab('settings'); await zet('#vb-antigravity', 'e.checked = false');
            assert.equal(await tegels(), 'pid-a|claude,pid-b|chatgpt,pid-c|chatgpt');
            await p.js("document.getElementById('btn-arrange-tiles').click()"); assert.ok(await p.js("!!document.querySelector('.tile-arrange-bar')"));
        });
        await proef('settings: theme, phone code, devices and export', async () => {
            await p.tab('settings');
            await p.js("document.querySelector('[data-thema=light]').click()"); assert.equal(await p.js("document.documentElement.dataset.theme + document.querySelector('[data-thema=light]').getAttribute('aria-pressed')"), 'lighttrue');
            await p.js("document.querySelector('[data-thema=\"\"]').click()"); assert.equal(await p.js("document.documentElement.dataset.theme || ''"), '');
            await p.js("document.getElementById('client-pair-phone').open = true"); await tot(() => p.js("!!document.querySelector('#client-pair-qr svg')"), 'qr');
            await tot(async () => /Telefoon Anna/.test(await tekst('sync-devices-list')), 'devices');
            await p.js("window.__b = []; bewaarBestand = (n, s, t) => __b.push([n, t]); document.querySelector('[data-soort=csv]').click()"); await tot(() => p.js('__b.length'), 'csv');
            assert.match(await p.js('__b[0][1]'), /^\ufeffid,account,.*\r\n1,claude,.*,30,"'=1\+1,""x"""\r\n$/);
            assert.equal(await p.js("document.getElementById('local-data-actions').hidden && !document.getElementById('btn-unpair').hidden"), true);
        });
        await proef('start: a new device and an empty local profile only see pairing', async () => {
            const leeg = { passHash: 'x', logs: [], threads: [], settings: {}, syncStatus: { claude: null, chatgpt: null, zai: null } };
            for (const telefoon of [false, true]) for (const licht of [false, true]) for (const users of [null, { anna: leeg }]) {
                const voor = users ? { lt_users: JSON.stringify(users), lt_current_user: '"anna"', lt_remembered_login: '{"username":"anna","passHash":"x"}' } : {};
                const q = await pagina(v2, { telefoon, licht, gekoppeld: false, vooraf: `if (!localStorage.length) for (const [k, v] of Object.entries(${JSON.stringify(voor)})) localStorage.setItem(k, v);` });
                assert.deepEqual(await q.js(`['username', 'password', 'btn-login', 'btn-register', 'chk-remember-me', 'dashboard-container', 'btn-open-qr-scanner', 'pairing-input-url', 'btn-submit-pairing-url', 'start-invite'].map(id => !!document.getElementById(id).offsetHeight)`), [false, false, false, false, false, false, true, true, true, false]);
                const beeldtekst = await q.js("document.getElementById('login-container').innerText");
                assert.match(beeldtekst, /In the old app: Settings, Add a phone/); assert.equal(/Ctrl\+V/.test(beeldtekst), !telefoon); assert.doesNotMatch(beeldtekst, /Sign in|mobile client/);
                assert.equal(await q.js('document.documentElement.scrollWidth <= innerWidth'), true);
                for (const [k, v] of Object.entries(voor)) assert.equal(await q.js(`localStorage.getItem('${k}')`), v, 'nothing is wiped');
                if (!users) bewaar(`begin-${telefoon ? 'telefoon' : 'pc'}-${licht ? 'licht' : 'donker'}`, await q.beeld());
                await q.sluit();
            }
        });
        await proef('start: a local profile with data opens, and can be logged in to after Log out', async () => {
            const vol = JSON.stringify({ anna: { passHash: 'x', logs: [{ id: 1, provider: 'claude', tokens: 5, timestamp: nu }], threads: [], settings: {}, syncStatus: {} }, bram: { logs: [] } });
            for (const wie of ['anna', 'bram']) {
                const q = await pagina(v2, { gekoppeld: false, vooraf: `if (!localStorage.length) { localStorage.setItem('lt_users', ${JSON.stringify(vol)}); localStorage.setItem('lt_current_user', '"${wie}"'); }` });
                assert.equal(await q.js("!!document.getElementById('dashboard-container').offsetHeight"), wie === 'anna');
                if (wie === 'anna') await q.js("document.getElementById('btn-logout').click()");
                assert.deepEqual(await q.js("['username', 'btn-login', 'btn-open-qr-scanner'].map(id => !!document.getElementById(id).offsetHeight)"), [true, true, true]);
                await q.sluit();
            }
        });
        // Makes a picture of the codes, and gives it to the page as a pasted or a chosen one.
        const beeldVan = (q, teksten, hoe) => q.js(`(async () => {
            const c = document.createElement('canvas'); c.width = 500; c.height = 420 * Math.max(1, ${teksten.length}); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 500, c.height);
            for (const [n, t] of ${JSON.stringify(teksten)}.entries()) { const i = new Image(); i.src = 'data:image/svg+xml,' + encodeURIComponent(pairingQrSvg(t).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"').replace(/xmlns="[^"]*"(.*?)xmlns="[^"]*"/, 'xmlns="http://www.w3.org/2000/svg"$1')); await i.decode(); x.drawImage(i, 80, 40 + 420 * n, 340, 340); }
            const d = new DataTransfer(); d.items.add(new File([await new Promise(r => c.toBlob(r))], 'code.png', { type: 'image/png' }));
            if (${JSON.stringify(hoe)} === 'plak') document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
            else { const e = document.getElementById('qr-image-input'); e.files = d.files; e.dispatchEvent(new Event('change')); } })()`);
        const LINK = `https://voorbeeld.invalid/index.html?key=${KEY}&bin=proef&provider=firebase`, ONDER = `usage-login:?key=${KEY}&bin=proef&provider=firebase#lk=${'Qr0-'.repeat(10)}Qr0`, LOS = `usage-login:#lk=${'Qr0-'.repeat(10)}Qr0`, FOUT = 'Pair this device first.';
        const geenCamera = "MediaDevices.prototype.getUserMedia = () => Promise.reject(new Error('no'));";
        await proef('start: an image of the code pairs, without a camera', async () => {
            // The old app shows two: the lower one has everything; with only a login key in it, the upper one counts.
            for (const [teksten, hoe, sleutel] of [[[LINK], 'plak'], [[LINK], 'kies'], [[LINK, ONDER], 'plak', 1], [[ONDER], 'kies', 1], [[LINK, LOS], 'kies']]) {
                const q = await pagina(v2, { gekoppeld: false, vooraf: geenCamera });
                await beeldVan(q, teksten, hoe);
                await tot(() => q.js('!!isSyncClient()'), 'paired by ' + hoe);      // a second before the page reloads
                assert.equal(await q.js("sessionStorage.getItem('lt_inlog_nieuw')"), sleutel ? 'Qr0-'.repeat(10) + 'Qr0' : null, 'login key: waits for the server and a yes');
                await tot(async () => { try { return await q.js("document.querySelectorAll('.mp-card').length >= 4"); } catch { return false; } }, 'tiles after ' + hoe);
                await q.sluit();
            }
        });
        await proef('start: a code without a pairing, no code and no camera each say what to do', async () => {
            for (const telefoon of [false, true]) {
                const q = await pagina(v2, { telefoon, gekoppeld: false, vooraf: geenCamera }), toast = () => q.js("[...document.querySelectorAll('.toast-notification')].pop()?.textContent.trim()"), melding = () => q.js("document.getElementById('qr-scanner-msg').textContent");
                await beeldVan(q, [LOS], 'plak'); await tot(async () => await toast() === FOUT, 'wrong code');
                await beeldVan(q, [], 'plak'); await tot(async () => await toast() === 'No QR code found. Try another image.', 'no code');
                await q.js(`document.getElementById('pairing-input-url').value = 'https://voorbeeld.invalid/'; document.querySelectorAll('.toast-notification').forEach(t => t.remove()); document.getElementById('btn-submit-pairing-url').click()`); assert.equal(await toast(), 'That is not a pairing link.');
                await q.js("document.getElementById('btn-open-qr-scanner').click()"); await tot(async () => await melding() === 'No camera. Choose an image instead.', 'no camera');
                assert.deepEqual(await q.js("[document.querySelector('#qr-scanner-modal [for=qr-image-input]'), document.querySelector('.foto-maken')].map(e => !!e.offsetHeight)"), [true, telefoon]);
                assert.equal(await q.js("document.querySelector('.camera-beeld').offsetHeight"), 0, 'no empty frame'); bewaar(`begin-scanner-${telefoon ? 'telefoon' : 'pc'}`, await q.beeld());
                await beeldVan(q, [], 'plak'); await tot(async () => /No QR code/.test(await melding()), 'no code in the scanner'); assert.equal(await q.js('qrScannerOpen()'), true);
                assert.equal(await q.js('isSyncClient()'), null); await q.sluit();
            }
        });
        await proef('start: the extension is the same', async () => {
            // As in the extension: its storage, and every other part of chrome that answers nothing.
            const vooraf = `{ const niets = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' || typeof k === 'symbol' ? undefined : niets()), apply: () => undefined }), la = {};
                const local = { get: (k, f) => { const uit = {}; for (const n of [].concat(typeof k === 'object' && !Array.isArray(k) && k ? Object.keys(k) : k || Object.keys(la))) if (n in la) uit[n] = structuredClone(la[n]); return f ? void setTimeout(f, 0, uit) : Promise.resolve(uit); }, set: (o, f) => { Object.assign(la, structuredClone(o)); return f ? void setTimeout(f, 0) : Promise.resolve(); }, remove: (k, f) => { for (const n of [].concat(k)) delete la[n]; return f ? void setTimeout(f, 0) : Promise.resolve(); } };
                Object.defineProperty(window, 'chrome', { value: { storage: { local, onChanged: { addListener() {} } }, runtime: { getManifest: () => ({ version: '0.50.0' }), getURL: u => u, onMessage: { addListener() {} }, sendMessage: (...a) => { const f = a.pop(); if (typeof f === 'function') setTimeout(f, 0); else return Promise.resolve(); } }, tabs: { query: (q, f) => (f ? void setTimeout(f, 0, []) : Promise.resolve([])), create() {}, onUpdated: { addListener() {} } } } }); }`;
            for (const telefoon of [false, true]) {
                const p = [await pagina(oud, { telefoon, gekoppeld: false, vooraf }), await pagina(site, { telefoon, gekoppeld: false, vooraf })], zichtbaar = q => q.js("[...document.querySelectorAll('#login-container *, #qr-scanner-modal *')].filter(e => e.offsetHeight && e.tagName !== 'I').map(e => e.tagName + '#' + e.id + ':' + [e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight] + ':' + (e.children.length ? '' : e.textContent.trim()))");
                for (const q of p) { await tot(() => q.js("state.currentUser === 'Dashboard User' && !!document.getElementById('dashboard-container').offsetHeight"), 'opens by itself'); await q.js("document.getElementById('btn-logout').click()"); await tot(() => q.js("!!document.getElementById('username').offsetHeight"), 'form'); }
                assert.deepEqual(await zichtbaar(p[1]), await zichtbaar(p[0]));
                assert.equal(await naast(await p[0].beeld(), await p[1].beeld()), 0, 'pixels that differ');
                for (const q of p) { await q.js(geenCamera + "document.getElementById('btn-open-qr-scanner').click()"); await tot(() => q.js("document.getElementById('qr-file-fallback').style.display === 'block'"), 'scanner'); }
                assert.deepEqual(await zichtbaar(p[1]), await zichtbaar(p[0]));
                for (const q of p) await q.sluit();
            }
        });
        await proef('trial: refresh goes through usage-api, login is off, nothing is written', async () => {
            apiVragen.length = 0;
            await p.js("document.getElementById('btn-mobile-refresh').click()"); await tot(() => apiVragen.includes('GET /v1/usage?ververs=1'), 'refresh');
            await p.js("document.querySelectorAll('.toast-notification').forEach(t => t.remove()); inlogOpen()");
            assert.deepEqual([await p.js("!!document.getElementById('inlog-venster')"), await p.js("document.querySelector('.toast-notification').textContent"), await p.js("document.getElementById('btn-inlog-nieuw').tagName")], [false, 'Login starts Tuesday 5 January', 'P']);
            await p.js("Promise.allSettled([cs2UpdateEnc(isSyncClient(), 'meta', m => ({ ...m, x: 1 })), publishPwaPresence(true), fetch(FIREBASE_DB_URL + '/profiles/proef/status.json', { method: 'DELETE' })])");
            await slaap(500);
            assert.deepEqual(geschreven.filter(g => g.startsWith(v2.slice(0, -1))), []);
            assert.deepEqual(apiVragen.filter(v => !v.startsWith('GET ')), []);
            assert.equal(await p.js(`document.documentElement.outerHTML.includes(${JSON.stringify(TOKEN)}) || JSON.stringify(localStorage).includes(${JSON.stringify(TOKEN)})`), false);
            assert.deepEqual(await p.js('__csp.filter(c => !/^(style|font)/.test(c))'), []);
        });
        await p.sluit();
        await proef('trial: the pairing never reaches another service on this host, and an old cookie is not used', async () => {
            const naarBuur = async (w, zet) => {
                const q = await pagina(w); if (zet) await zet(q);
                koekjes.length = 0; await q.js(`fetch('${buurAdres}buur', { mode: 'no-cors', credentials: 'include' }).then(() => 1)`);
                const uit = [koekjes.length, koekjes[0], await q.js("JSON.parse(localStorage.getItem('lt_sync_client_config')).binId")]; await q.sluit(); return uit;
            };
            assert.match((await naarBuur(site))[1], /lt_sync_client_config=.*PROEF1/, 'the website does set it, so this check can see one');
            assert.deepEqual(await naarBuur(v2), [1, '', 'proef']);
            const q = await pagina(v2, { gekoppeld: false });
            await q.doe('Network.setCookie', { url: v2, name: 'lt_sync_client_config', value: encodeURIComponent(JSON.stringify({ enabled: true, binId: 'oud', pairingKey: KEY, provider: 'firebase' })), path: '/', secure: true, sameSite: 'Strict' });
            assert.equal((await q.doe('Network.getCookies', { urls: [v2] })).cookies.length, 1);
            await q.ga(); await slaap(300);
            assert.deepEqual([await q.js('isSyncClient()'), await q.js("localStorage.getItem('lt_sync_client_config')"), (await q.doe('Network.getCookies', { urls: [v2] })).cookies.length], [null, null, 0]);
            await q.sluit();
        });
        await proef('trial: the lock also holds when app.js stops halfway', async () => {
            geschreven.length = 0;
            const q = await pagina(half, { gekoppeld: false }); await q.ga(`?key=${KEY}&bin=proef&provider=firebase`); await slaap(1500);
            assert.equal(await q.js('typeof usageApi'), 'object', 'the last part did not run');
            await q.js("Promise.allSettled([publishPwaPresence(true), requestRemoteRefresh(undefined, true), fetch(FIREBASE_DB_URL + '/x.json', { method: 'PUT', body: '1' })])"); await slaap(500);
            assert.deepEqual(geschreven.filter(g => g.startsWith(half.slice(0, -1))), []); await q.sluit();
            const verwacht = fouten.filter(f => /halfway/.test(f)).length; assert.ok(verwacht); for (let i = fouten.length; i--;) if (/halfway/.test(fouten[i])) fouten.splice(i, 1);
        });
        await proef('website: the same files work without the history', async () => {
            const w = await pagina(site, { telefoon: true }); await w.tab('analytics');
            assert.deepEqual(await w.js("[usageApi, document.getElementById('analyze-trend').hidden, document.getElementById('analyze-filter').hidden, document.querySelectorAll('#accounts-body tr').length, document.querySelectorAll('.model-lijst li').length > 0]"), [null, true, true, 5, true]);
            await w.tab('settings'); assert.equal(await w.js("document.getElementById('history-export').hidden && document.getElementById('agents-status').hidden"), true);
            await w.js("(e => { e.value = 'Nieuw'; e.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#tiles-list input[type=text]'))");
            await tot(() => geschreven.some(g => g.startsWith(site.slice(0, -1)) && g.endsWith('/meta.json')), 'shared setting'); await w.sluit();
        });
        await proef('no errors in the page', async () => assert.deepEqual(fouten, []));
    } finally {
        await cdp('Browser.close').catch(() => {}); await Promise.race([klaar, slaap(5000)]);
        for (const s of [db, api, dienst, stuk, ...servers]) { s.closeAllConnections(); s.close(); }
        for (const m of [oudMap, nieuwMap, stukMap, profiel]) fs.rmSync(m, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
    if (mis.length) { console.log(`${mis.length} failed`); process.exit(1); }
    console.log('all good');
})().catch(e => { console.error(e); process.exit(1); });
