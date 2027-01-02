// node meetscripts/test-metertegels.cjs [folder for screenshots]
// The tiles of the meters and the refresh button in headless Edge, against a made-up database. Nothing leaves this pc.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const repo = path.join(__dirname, '..'), foto = process.argv[2];
const KEY = 'LT-PROEF1', SLEUTEL = Buffer.alloc(32, 7).toString('base64url');
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat) { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await slaap(50); } throw new Error('duurt te lang: ' + wat); }
const xor = b => { const k = Buffer.from(KEY); return b.map((x, i) => x ^ k[i % k.length]); };
const dicht = o => ({ data: xor(Buffer.from(JSON.stringify(o))).toString('base64') });
const los = d => JSON.parse(xor(Buffer.from(d.data, 'base64')).toString());

async function main() {
    const nu = Date.now(), uur = 3600e3;
    const cijfers = (a, b) => ({ lastSynced: nu, pctRemaining: a, pctRemaining5h: a, pctRemainingWeekly: b, resetSessionAbsoluteTs: nu + 2 * uur, reset5hAbsoluteTs: nu + 2 * uur, resetWeeklyAbsoluteTs: nu + 60 * uur });
    const open = new Set();
    // What the server writes for a meter (agent-api/tegels.mjs).
    const meter = (label, dienst, sync, extra = {}) => ({ label, lastSeen: nu, syncStatus: { [dienst]: { source: 'meter', lastSynced: nu, reset5hAbsoluteTs: nu + 2 * uur, resetWeeklyAbsoluteTs: nu + 60 * uur, ...sync } }, meter: { dienst, fout: null, ...extra } });
    const chrome = { 'pid-a': { label: 'Voorbeeld A', lastSeen: nu, syncStatus: { claude: cijfers(70, 55) } }, 'pid-b': { label: 'Voorbeeld B', lastSeen: nu, syncStatus: { claude: cijfers(80, 90), chatgpt: cijfers(40, 62) }, lastError: { provider: 'chatgpt', message: 'No data received' } } };
    let status = {};
    // The list of the server goes along, unless a list is given.
    const lijst = s => Object.fromEntries(Object.entries(s).filter(([k, v]) => k.startsWith('meter-') && v.meter).map(([k, v]) => [k, { dienst: v.meter.dienst, ...(v.meter.voor ? { voor: v.meter.voor } : {}) }]));
    const zetStatus = (s, tegels = lijst(s)) => { meta = { ...meta, meterTegels: tegels }; nr++; status = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, dicht(v)])); for (const r of open) r.write('event: put\ndata: {}\n\n'); };
    let meta = { schema: 2 }, nr = 0;
    zetStatus(chrome);
    const schrijf = m => { meta = m; nr++; for (const r of open) r.write('event: put\ndata: {}\n\n'); };
    const soorten = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png' };
    const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        if (u.pathname.startsWith('/profiles/')) {
            const isMeta = u.pathname.endsWith('/meta.json');
            if (/event-stream/.test(req.headers.accept || '')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: put\ndata: {}\n\n'); open.add(res); req.on('close', () => open.delete(res)); return; }
            if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json', etag: 'e' + nr }); return res.end(JSON.stringify(isMeta ? dicht(meta) : u.pathname.endsWith('/status.json') ? status : null)); }
            let b = ''; req.on('data', c => (b += c)).on('end', () => {
                if (isMeta && req.headers['if-match'] && req.headers['if-match'] !== 'e' + nr) { res.writeHead(412); return res.end('{}'); }
                if (isMeta) schrijf(los(JSON.parse(b)));
                res.end('{}');
            });
            return;
        }
        const bestand = path.join(repo, path.normalize(u.pathname));
        if (!bestand.startsWith(repo) || !fs.existsSync(bestand) || !fs.statSync(bestand).isFile()) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': soorten[path.extname(bestand).slice(1)] || 'application/octet-stream' });
        let inhoud = fs.readFileSync(bestand);
        if (u.pathname === '/app.js') inhoud = inhoud.toString().replace(/(FIREBASE_DB_URL = )"[^"]+"/, `$1"http://127.0.0.1:${server.address().port}"`);
        res.end(inhoud);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const basis = `http://127.0.0.1:${server.address().port}/index.html`;
    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'metertegels-test-'));
    const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless', '--no-first-run', '--disable-gpu', '--disable-extensions', '--disable-sync',
        '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profiel, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
    const dicht_ = new Promise(r => edge.once('close', r));
    let ws;
    try {
        const poort = await tot(() => { try { return fs.readFileSync(path.join(profiel, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { return null; } }, 'Edge');
        const doel = await tot(async () => (await (await fetch(`http://127.0.0.1:${poort}/json`)).json()).find(t => t.type === 'page'), 'pagina');
        ws = new WebSocket(doel.webSocketDebuggerUrl);
        await new Promise(r => ws.addEventListener('open', r, { once: true }));
        let volg = 0; const wacht = new Map(), fouten = [];
        ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id) { wacht.get(m.id)(m); wacht.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') fouten.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
        const cdp = (method, params = {}) => new Promise((r, x) => { const id = ++volg; wacht.set(id, m => (m.error ? x(new Error(method + ' ' + m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
        const js = async expression => { const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(expression + ': ' + r.exceptionDetails.exception?.description); return r.result.value; };
        const klik = s => js(`document.querySelector(${JSON.stringify(s)}).click()`);
        const beelden = [['telefoon', 390, 844], ['pc', 1280, 800]].flatMap(([wat, b, h]) => ['dark', 'light'].map(thema => [wat, b, h, thema]));
        async function leg(naam, vak) {
            for (const [wat, width, height, thema] of beelden) {
                await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: wat === 'telefoon' });
                await js(`document.documentElement.dataset.theme='${thema}'; document.querySelector(${JSON.stringify(vak)}).scrollIntoView({ block: 'center', behavior: 'instant' })`);
                await slaap(350);
                const maat = await js(`(() => { const v = document.querySelector(${JSON.stringify(vak)}), r = v.getBoundingClientRect(); return { ok: r.left >= 0 && r.right <= innerWidth && v.scrollWidth <= v.clientWidth + 1 }; })()`);
                assert.ok(maat.ok, `${naam} past op ${wat}`);
                if (foto) fs.writeFileSync(path.join(foto, `${naam}-${wat}-${thema === 'dark' ? 'donker' : 'licht'}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
            }
        }
        await cdp('Runtime.enable'); await cdp('Page.enable');
        await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `delete Navigator.prototype.serviceWorker; window.__toasts = [];
            const echt = window.setInterval; window.setInterval = (fn, ms, ...a) => echt(fn, ms === 2500 ? 60 : ms, ...a);
            document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '#refresh-status-bar, .toast-notification { display: none !important; }'; document.head.append(s);
                const t = window.showToast; window.showToast = h => { window.__toasts.push(h); return t(h); }; });` });
        const laad = async () => { await cdp('Page.navigate', { url: `${basis}?key=${KEY}&bin=proef&provider=firebase` }); await tot(() => js("document.readyState === 'complete' && typeof inlogOpen === 'function' && document.querySelectorAll('[data-tile-key]').length > 1"), 'laden'); };
        const tegel = sleutel => js(`document.querySelector('[data-tile-key="${sleutel}"]')?.innerText.replace(/\\s+/g, ' ') ?? null`);
        const sleutels = () => js("[...document.querySelectorAll('[data-tile-key]')].map(t => t.dataset.tileKey).filter(k => /pid-|meter-/.test(k)).sort()");
        const wordt = (sleutel, test, wat) => tot(async () => { const t = await tegel(sleutel); return t !== null && test(t) && t; }, wat);
        const TEKSTEN = /Measured|Measuring|Login expired|Last seen|Scraped|Tab sync/;

        await laad();
        const A = (await sleutels()).filter(k => k.includes('pid-a')), sleutel = (pid, dienst) => A[0].replace('pid-a', pid).replace('pid-b', pid).replace(/claude|chatgpt/, dienst);
        const gewoon = await tegel(sleutel('pid-b', 'chatgpt'));
        assert.match(gewoon, /Last seen/); assert.equal((await sleutels()).length, 3);
        assert.equal(meta.meterRefreshAt, undefined, 'opening the app');

        // A meter of its own: an ordinary tile without extra text. Two services, two pools.
        const los_ = { ...chrome, 'meter-codex-anna': meter('Anna', 'chatgpt', { pctRemaining5h: 81, pctRemainingWeekly: 44, resetCredits: { count: 2, items: [{ title: 'Reset', expiresAt: nu + 90 * uur }] } }),
            'meter-agy': meter('Ben', 'antigravity', { pctRemaining5h: 90, pctRemainingWeekly: 70, thirdParty: { pctRemaining5h: 20, pctRemainingWeekly: 30, reset5hAbsoluteTs: nu + uur, resetWeeklyAbsoluteTs: nu + 50 * uur } }) };
        const anna = sleutel('meter-codex-anna', 'chatgpt'), agy = sleutel('meter-agy', 'antigravity');
        schrijf({ ...meta, meterKnop: true }); zetStatus(los_);
        let t = await wordt(anna, x => /19%/.test(x), 'Anna');
        assert.match(t, /Anna/); assert.doesNotMatch(t, TEKSTEN); assert.doesNotMatch(await tegel(agy), TEKSTEN);
        assert.match(await tegel(agy), /10%/);
        await js(`document.querySelector('[data-tile-key="${agy}"] [data-ag-pool="3p"]').click()`); await wordt(agy, x => /80%/.test(x), '3p');
        assert.equal(await tegel(sleutel('pid-b', 'chatgpt')), gewoon, 'the tile of Chrome is as it was');
        await leg('1-normaal', `[data-tile-key="${anna}"]`);

        // Deviations.
        // The app never goes back to an older measurement, so it starts empty each time.
        const met = async (sync, extra) => { await js('state.cloudProfiles = {}'); zetStatus({ ...los_, 'meter-codex-anna': meter('Anna', 'chatgpt', { pctRemaining5h: 81, pctRemainingWeekly: 44, ...sync }, extra) }); };
        await met({ lastSynced: nu - 3 * uur - 1000 }); await wordt(anna, x => x.includes('Measured 3h ago'), 'oud'); await leg('2-oud', `[data-tile-key="${anna}"]`);
        await met({ lastSynced: nu - 59 * 60e3 + 30e3 }); await wordt(anna, x => !TEKSTEN.test(x), 'under an hour');
        await met({ lastSynced: nu - 10 * 60e3, reset5hAbsoluteTs: nu - 60e3 }); await wordt(anna, x => x.includes('Measured 10m ago'), 'reset passed');
        await met({}, { fout: 'timeout' }); await wordt(anna, x => x.includes('Measuring failed'), 'mislukt'); await leg('3-mislukt', `[data-tile-key="${anna}"]`);
        await met({}, { fout: 'login' }); await wordt(anna, x => x.includes('Login expired'), 'login');
        schrijf({ ...meta });
        // Never measured: the tile is there all the same, without a figure.
        await js('state.cloudProfiles = {}');
        zetStatus({ ...los_, 'meter-codex-anna': { label: 'Anna', lastSeen: nu, syncStatus: { chatgpt: { source: 'meter', lastSynced: null } }, meter: { dienst: 'chatgpt', fout: 'timeout' } } });
        t = await wordt(anna, x => x.includes('—'), 'zonder cijfer'); assert.match(t, /Measuring failed/); assert.doesNotMatch(t, /never/);

        // The meter leads: the same tile, nothing of Chrome in it, and back again also when Chrome measured earlier.
        const b = sleutel('pid-b', 'chatgpt'), leidt = { ...chrome, 'meter-codex-b': meter('Voorbeeld B', 'chatgpt', { pctRemainingWeekly: 9 }, { voor: 'pid-b' }) };
        zetStatus(leidt);
        t = await wordt(b, x => /91%/.test(x), 'meter leidt');
        assert.doesNotMatch(t, TEKSTEN); assert.doesNotMatch(t, /60%|No data received|5h/);
        await tot(async () => (await sleutels()).length === 3, 'one tile'); assert.match(await tegel(sleutel('pid-b', 'claude')), /20%/, 'the other service of that profile stays');
        await leg('4-omgezet', `[data-tile-key="${b}"]`);
        await js("state.selectedProfileId = 'pid-b'; renderDashboardProgress()");
        const vast = () => js("(() => { const k = document.getElementById('card-chatgpt'); return [k.querySelector('.badge').style.display, document.getElementById('sync-time-chatgpt').innerText, k.querySelector('.sync-status-indicator').style.display]; })()");
        assert.deepEqual(await vast(), ['none', '', 'none']);
        await js("state.selectedProfileId = 'pid-a'; renderDashboardProgress()"); assert.equal((await vast())[0], '');
        await js("state.selectedProfileId = null; renderDashboardProgress()");

        // Two services of one profile on their meters: both keep their mark, in the table too. What only Chrome knows stays.
        const beide = { 'pid-b': { ...chrome['pid-b'], syncStatus: { ...chrome['pid-b'].syncStatus, chatgpt: { ...cijfers(40, 62), account: 'kantoor', modelUsage: { days: [] } }, antigravity: cijfers(50, 50) } },
            'meter-codex-b': meter('Voorbeeld B', 'chatgpt', { pctRemaining5h: 9, pctRemainingWeekly: 9 }, { voor: 'pid-b', fout: 'login' }), 'meter-agy-b': meter('Voorbeeld B', 'antigravity', { pctRemaining5h: 8, pctRemainingWeekly: 8 }, { voor: 'pid-b' }) };
        zetStatus({ ...beide, 'pid-a': chrome['pid-a'] });
        const agb = sleutel('pid-b', 'antigravity');
        await wordt(agb, x => /92%/.test(x) && !TEKSTEN.test(x), 'antigravity'); await wordt(b, x => /91%/.test(x) && /Login expired/.test(x) && /kantoor/.test(x) && !/Scraped|Last seen/.test(x), 'chatgpt naast antigravity');
        assert.equal(await js("!!state.cloudProfiles['pid-b'].syncStatus.chatgpt.modelUsage"), true);
        await js('renderAccounts()');
        assert.match(await js("[...document.querySelectorAll('#accounts-body tr')].find(r => /Voorbeeld B . ChatGPT/.test(r.textContent)).textContent"), /Login expired/);

        // One profile, nothing chosen: the fixed cards follow the meter, also with a last attempt of long ago.
        const kaart = p => js(`(() => { const k = document.getElementById('card-${p}'); return [document.getElementById('pct-${p}').innerText, k.querySelector('.badge').style.display, document.getElementById('sync-time-${p}').innerText, k.style.display]; })()`);
        await js('state.cloudProfiles = {}'); zetStatus(beide);
        await tot(async () => (await kaart('chatgpt')).join() === '91%,none,Login expired,', 'vaste kaart'); assert.deepEqual(await kaart('antigravity'), ['92%', 'none', '', '']);
        // Another meter for the same account, not measured yet: the figure of the previous one goes, without a reload.
        zetStatus({ 'pid-b': beide['pid-b'], 'meter-codex-c': { ...meter('Voorbeeld B', 'chatgpt', {}, { voor: 'pid-b' }), syncStatus: { chatgpt: { source: 'meter', lastSynced: null } } } });
        await tot(async () => (await kaart('chatgpt'))[2] === 'Not measured yet', 'andere meter');
        const lang = nu - 9 * uur, oud = { 'meter-codex-los': { ...meter('Los', 'chatgpt', { lastSynced: lang, pctRemaining5h: 9, pctRemainingWeekly: 9 }), lastSeen: lang } };
        await js('state.cloudProfiles = {}'); zetStatus(oud);
        await tot(async () => { const k = await kaart('chatgpt'); return k[0] === '91%' && k[1] === 'none' && k[2] === 'Measured 9h ago' && k[3] === ''; }, 'lang geleden');
        // The extension with only its own profile: its own state is what Chrome measured, the card shows the meter.
        await js('state.cloudProfiles = {}'); zetStatus(beide); await tot(async () => (await kaart('chatgpt'))[2] === 'Login expired', 'terug op B');
        await js(`state.myProfileId = 'pid-b'; state.syncStatus = ${JSON.stringify(beide['pid-b'].syncStatus)}; renderDashboardProgress()`);
        assert.deepEqual((await kaart('chatgpt')).slice(0, 3), ['91%', 'none', 'Login expired']);
        // Its own profile is not in the database yet: nothing of the only other one.
        await js("state.myProfileId = 'pid-nieuw'; renderDashboardProgress()"); assert.notEqual((await kaart('chatgpt'))[2], 'Login expired');
        await js('state.myProfileId = null; state.cloudProfiles = {}'); zetStatus(leidt); await wordt(b, x => /91%/.test(x), 'terug op het raster');
        chrome['pid-b'].syncStatus.chatgpt.lastSynced = nu - 20 * 60e3;
        zetStatus(chrome); await wordt(b, x => /60%/.test(x) && /Last seen/.test(x), 'terug');

        // Only a tile that the server lists, for the same service and the same profile. Any doubt: Chrome.
        const nep = { ...chrome, 'meter-nep': meter('Nep', 'chatgpt', { lastSynced: nu + 24 * uur, pctRemaining5h: 9, pctRemainingWeekly: 9 }, { voor: 'pid-b' }) };
        for (const [wat, tegels] of [['no list', undefined], ['not in it', {}], ['null', null], ['text', 'meter-nep'], ['true', { 'meter-nep': true }], ['a tile of its own', { 'meter-nep': { dienst: 'chatgpt' } }], ['another profile', { 'meter-nep': { dienst: 'chatgpt', voor: 'pid-a' } }], ['another service', { 'meter-nep': { dienst: 'antigravity', voor: 'pid-b' } }]]) {
            await js('state.cloudProfiles = {}'); zetStatus(nep, tegels === undefined ? null : tegels); if (tegels === undefined) { const { meterTegels, ...rest } = meta; schrijf(rest); }
            await tot(() => js("!!state.cloudProfiles['pid-b']"), wat); await slaap(250);
            assert.match(await tegel(b), /60%/, wat); assert.equal((await sleutels()).length, 3, wat);
        }
        // A tile that says less than the list: no place of its own either.
        zetStatus({ ...chrome, 'meter-nep': meter('Nep', 'chatgpt', {}) }, { 'meter-nep': { dienst: 'chatgpt', voor: 'pid-b' } }); await slaap(400); assert.equal((await sleutels()).length, 3);
        // A made-up figure in the tile of a real meter, newer than the real one: gone as soon as the server has put it right.
        zetStatus({ ...leidt, 'meter-codex-b': meter('Voorbeeld B', 'chatgpt', { lastSynced: nu + 24 * uur, pctRemaining5h: 50, pctRemainingWeekly: 50 }, { voor: 'pid-b' }) }); await wordt(b, x => /50%/.test(x), 'vals');
        zetStatus(leidt); await wordt(b, x => /91%/.test(x), 'hersteld'); zetStatus(chrome); await wordt(b, x => /60%/.test(x), 'chrome');

        // Text out of the database is never code, and unknown things are left out.
        const kwaad = '<img src=x onerror="window.__kwaad=1">';
        zetStatus({ ...chrome, 'meter-x': { label: kwaad, lastSeen: kwaad, syncStatus: { chatgpt: { lastSynced: kwaad, pctRemaining5h: kwaad, pctRemainingWeekly: 1e9, reset5hAbsoluteTs: kwaad, account: kwaad, plan: kwaad, resetCredits: { count: 1, items: [{ title: kwaad, expiresAt: kwaad }, null] } } }, meter: { dienst: 'chatgpt', fout: kwaad, voor: '__proto__' } },
            'meter-y': { label: 'y', syncStatus: {}, meter: { dienst: 'constructor' } }, 'meter-z': { meter: null }, ['meter-' + kwaad]: meter('z', 'chatgpt', {}) });
        await tot(async () => (await sleutels()).length === 4, 'one of the four'); await slaap(300);
        assert.deepEqual([await js('window.__kwaad'), await js("document.querySelectorAll('[data-tile-key] img[src=x]').length"), await js("({}).meter")], [undefined, 0, undefined]);
        assert.match(await tegel(sleutel('meter-x', 'chatgpt')), /Measuring failed/);

        // The button asks for the meters; the answer of the server ends the wait. Without one it stops, with a short text.
        zetStatus(los_); await tot(async () => (await sleutels()).length === 5 && js('meterTileShown()'), 'tegels');
        const toasts = tekst => js(`window.__toasts.filter(t => t.includes(${JSON.stringify(tekst)})).length`), draait = () => js('fastPollIntervalId !== null');
        const klaar = () => js('if (fastPollIntervalId) { clearInterval(fastPollIntervalId); fastPollIntervalId = null; } remoteRefreshInFlight = false; window.__toasts = []; undefined');
        await klaar();
        await js('lastOpenRefreshAt = 0; refreshOnOpen()'); await slaap(300); assert.equal(meta.meterRefreshAt, undefined, 'only the button');
        await klaar(); await js('refreshAll(true)');
        await tot(() => meta.meterRefreshAt && draait(), 'gevraagd'); assert.equal(meta.meterRefreshAt, meta.refreshRequestedAt);
        // Answered, but no pc has measured yet: still waiting. Both: done.
        schrijf({ ...meta, meterAntwoordAt: meta.meterRefreshAt }); await slaap(400); assert.equal(await draait(), true); assert.equal(await toasts('Data synced'), 1, 'only the first read');
        const vers = structuredClone(los_); for (const p of ['pid-a', 'pid-b']) for (const c of Object.values(vers[p].syncStatus)) c.lastSynced = Date.now() + 1000;
        zetStatus(vers); schrijf({ ...meta, refreshRequested: false }); await tot(async () => !(await draait()), 'antwoord'); assert.equal(await toasts('No answer'), 0);
        assert.equal(await toasts('from your PC'), 0);
        // Only meters: no pc to wait for.
        const alleen = Object.fromEntries(Object.entries(los_).filter(([k]) => k.startsWith('meter-')));
        await klaar(); await js('state.cloudProfiles = {}'); zetStatus(alleen); await tot(async () => (await sleutels()).length === 2 && js('meterTileShown()'), 'alleen meters');
        const vorig = meta.meterRefreshAt; await js('refreshAll(true)'); await tot(() => meta.meterRefreshAt !== vorig && draait(), 'gevraagd');
        schrijf({ ...meta, meterAntwoordAt: meta.meterRefreshAt }); await tot(async () => !(await draait()), 'klaar zonder pc'); assert.equal(await toasts('No answer'), 0);
        // Every meter off on the server: it will not answer, so the button only waits for the pc.
        const { meterKnop, meterRefreshAt, meterAntwoordAt, ...uit } = meta;
        await klaar(); await js('state.cloudProfiles = {}'); schrijf(uit); zetStatus(los_); await tot(async () => (await sleutels()).length === 5 && js('meterTileShown()'), 'tegels');
        await js('refreshAll(true)'); await tot(() => meta.refreshRequestedAt !== uit.refreshRequestedAt && draait(), 'gevraagd'); assert.equal(meta.meterRefreshAt, undefined);
        zetStatus(vers); schrijf({ ...meta, refreshRequested: false }); await tot(async () => !(await draait()), 'klaar met de pc'); assert.equal(await toasts('No answer'), 0);
        await klaar(); await js('state.cloudProfiles = {}'); schrijf({ ...meta, meterKnop: true }); zetStatus(los_); await tot(async () => (await sleutels()).length === 5 && js('meterTileShown()'), 'tegels');
        await js('window.__toasts = []; refreshAll(true)');
        await tot(() => toasts('No answer. Showing older figures'), 'geen antwoord'); assert.equal(await draait(), false); assert.match(await tegel(anna), /19%/, 'what was there stays');
        // Meters off on the server: the message is as it always was.
        const zonder = { ...meta }; for (const k of ['meterKnop', 'meterRefreshAt', 'meterAntwoordAt']) delete zonder[k]; schrijf(zonder); zetStatus(chrome);
        await js('refreshAll(true)'); await tot(() => meta.refreshRequestedAt !== zonder.refreshRequestedAt, 'gevraagd'); assert.equal(meta.meterRefreshAt, undefined);

        // A second tile with the same name for the same service: a question first.
        await js(`localStorage.setItem('lt_inlog_sleutel', '${SLEUTEL}')`);
        const { versleutel, nieuwId } = await import('../agent-api/inlog-geheim.mjs'), id = nieuwId();
        schrijf({ ...meta, inlogStand: { id, ...await versleutel(SLEUTEL, id, 'stand', Date.now(), { logins: [] }) } }); await tot(() => js('inlog.aan && inlog.standOp > 0'), 'inloggen aan');
        const start = (naam, soort) => js(`inlog.poging = null; window.__start = null; window.inlogStart = w => { window.__start = w; }; inlogOpen(); document.getElementById('inlog-naam').value = '${naam}'; document.querySelector('#inlog-venster [value=${soort}]').checked = true; document.querySelector('[data-inlog=start]').click()`);
        const venster = () => js("document.getElementById('inlog-venster')?.innerText ?? ''");
        await start('voorbeeld-b', 'codex'); assert.match(await venster(), /Name in use\. This adds a second tile\./); assert.equal(await js('window.__start'), null);
        await leg('5-zelfde-naam', '#inlog-venster');
        await klik('[data-inlog=naam]'); assert.deepEqual(await js("[document.getElementById('inlog-naam').value, document.querySelector('[name=inlog-dienst]:checked').value, window.__start]"), ['voorbeeld-b', 'codex', null], 'back to the name');
        await js("inlog.logins = [{ account: 'codex-voorbeeld-b' }]"); await start('voorbeeld-b', 'codex'); assert.match(await venster(), /Name already exists/); assert.equal(await js("window.__start || document.querySelector('[data-inlog=toch]')"), null, 'the server would refuse it');
        await js('inlog.logins = []'); await start('voorbeeld-b', 'codex');
        await klik('[data-inlog=toch]'); assert.deepEqual(await js('window.__start'), { naam: 'voorbeeld-b', soort: 'codex' });
        await start('voorbeeld-b', 'antigravity'); assert.deepEqual(await js('window.__start'), { naam: 'voorbeeld-b', soort: 'antigravity' }, 'another service');
        await start('nieuw', 'codex'); assert.deepEqual(await js('window.__start'), { naam: 'nieuw', soort: 'codex' });

        assert.deepEqual(fouten, []);
        console.log('metertegels: all checks passed');
    } finally {
        ws?.close(); edge.kill(); await dicht_; server.closeAllConnections(); server.close();
        await slaap(300); fs.rmSync(profiel, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
}
main().catch(e => { console.error(e); process.exit(1); });
