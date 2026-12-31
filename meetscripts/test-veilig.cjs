// node meetscripts/test-veilig.cjs [--net]
// Outside text stays text, a link never replaces a pairing by itself, and login links only go to our own server.
// Headless Edge with made-up data; nothing leaves this pc. --net also loads the real fonts and icons.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const repo = path.join(__dirname, '..'), net = process.argv.includes('--net');
// --alleen=<text> or --zonder=<text>: only, or all but, the checks with that in their name; so two halves can run side by side.
const optie = naam => process.argv.find(a => a.startsWith(naam + '='))?.slice(naam.length + 1), alleen = optie('--alleen'), zonder = optie('--zonder');
const KEY = 'LT-PROEF1', HOST = 'agents-controller.tail00aec2.ts.net', VERSIE = require('../manifest.json').version;
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat) { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await slaap(50); } throw new Error('took too long: ' + wat); }
const dicht = (o, sleutel = KEY) => { const k = Buffer.from(sleutel); return { data: Buffer.from(JSON.stringify(o)).map((x, i) => x ^ k[i % k.length]).toString('base64') }; };

// Runs in the page: puts a mark that would become an element in every value and every name of the document, one at a time.
async function vreemdeTekst() {
    const MERK = `x"'><b data-vreemd>x</b>`, nu = Date.now(), uur = 3600e3, gevonden = new Set();
    const cijfers = o => ({ lastSynced: nu, account: 'a@voorbeeld.nl', plan: 'Pro', pctRemaining: 40, pctRemaining5h: 40, pctRemainingWeekly: 60, resetSession: 'Resets in 2 hr 5 min', resetWeekly: 'Tue 06:00', reset5h: '15:00', ...o });
    const basis = () => ({
        profiles: {
            'pid-a': { label: 'Een', lastSeen: nu - 9e5, appVersion: '0.1.0', lastError: { provider: 'claude', message: 'No data received - check if logged in', at: nu }, syncStatus: {
                claude: cijfers({ scopedWeekly: [{ name: 'Fable', pctUsed: 11 }], usageBreakdown: { checkedAt: nu, rows: [{ name: 'Chats', pct: 25 }] } }),
                chatgpt: cijfers({ resetCredits: { count: 2, checkedAt: nu, items: [{ title: 'Full reset', expiresAt: nu + uur }] }, modelUsage: { units: 'percent', checkedAt: nu, days: [{ date: new Date(nu).toISOString().slice(0, 10), models: { 'gpt-6-sol': 3 } }] } }),
                codex: { lastSynced: nu, pctRemainingMonthly: 30, resetMonthly: '12 jun 2027 15:49' } } },
            'pid-b': { label: 'Twee', lastSeen: nu, appVersion: '0.1.0', syncStatus: {
                antigravity: cijfers({ thirdParty: cijfers() }), gemini: cijfers({ limitReached: true }), zai: cijfers({ reset5hAt: nu + uur }) } }
        },
        clients: { 'dev-1': { label: 'Phone (iOS)', name: 'Tel', appVersion: '0.1.0', lastSeen: nu } },
        dashboardConfig: { providersOff: {}, blocks: { 'pid-b|claude': 'hidden', 'pid-a|gemini': 'added' }, labels: { 'pid-a|claude': 'Eigen' } },
        settings: { claude: { limitTokens: 200000, windowHours: 5 } },
        loginLinks: { 'pid-a': { error: 'mislukt', at: nu } }, loginRequests: {}, addRequests: {}, addResults: { r: { name: 'anna', error: 'bestaat al', at: nu } },
        refreshClaimedBy: 'pid-a',
        logs: [{ id: 'l1', model: 'claude', size: 'S', note: 'Notitie', tokens: 500, timestamp: nu }, { id: 'l2', model: 'chatgpt', size: 'M', timestamp: nu }],
        threads: [{ id: 't1', name: 'Gesprek', model: 'claude' }]
    });
    const paden = (o, p = []) => Object.entries(o).flatMap(([k, v]) => [[...p, k], ...(v && typeof v === 'object' ? paden(v, [...p, k]) : [])]);
    const kijk = wat => { document.querySelectorAll('[data-vreemd]').forEach(e => { gevonden.add(wat + ' in ' + (e.closest('[id]')?.id || '?')); e.remove(); }); };
    const stil = fn => { try { fn(); } catch { /* a wrong type may stop one part; it must never become an element */ } };
    refreshPwaArchives = triggerSyncRetry = () => {}; confirm = () => true;
    cs2ReadState = () => Promise.resolve(window.__doc);
    const dbGet = DB.get;
    DB.get = (k, cb) => cb({ lt_sync_config: { enabled: true, pairingKey: 'k', binId: 'b', provider: 'firebase' }, lt_profile_id: 'pid-z', lt_pwa_host: 'https://voorbeeld.nl' });
    document.getElementById('local-log').open = true;
    const alle = paden(basis());
    for (const naam of [false, true]) for (const pad of alle) {
        const doc = basis(), ouder = pad.slice(0, -1).reduce((o, k) => o[k], doc), k = pad.at(-1);
        if (naam && Array.isArray(ouder)) continue;
        if (!naam && ouder[k] && typeof ouder[k] === 'object') continue;
        if (naam) { ouder[MERK] = ouder[k]; delete ouder[k]; } else ouder[k] = MERK;
        const wat = (naam ? 'name ' : 'value ') + pad.join('.');
        state.cloudProfiles = {}; window.__doc = doc;
        for (const pid of [null, naam && pad.length === 2 && pad[0] === 'profiles' ? MERK : 'pid-a']) {
            state.selectedProfileId = pid;
            for (const fn of [() => processNormalizedCloudDoc(doc, isSyncClient(), true), renderLogsList, renderAccounts, renderHealth, renderMobileSyncSettings, renderPsmProfileList, renderBlockFabMenu, openAddProfilePanel]) stil(fn);
            kijk(wat);
        }
        if (['profiles', 'clients'].includes(pad[0])) { stil(renderSyncDevices); await new Promise(r => setTimeout(r)); kijk(wat); }
    }
    // Messages with outside text in them.
    state.cloudProfiles = { p: { label: MERK } };
    cs2UpdateEnc = cs2WriteStatus = () => Promise.resolve();
    cs2ReadState = () => Promise.reject(new Error(MERK));
    stil(() => loadCloudUserData(true)); await new Promise(r => setTimeout(r)); kijk('sync error');
    getExtensionDirHandle = () => Promise.reject(new Error(MERK)); DB.isExtension = true; runSelfUpdate(); await new Promise(r => setTimeout(r, 50)); DB.isExtension = false; kijk('update error');
    document.getElementById('self-update-dialog')?.remove();
    document.getElementById('sync-profile-label').value = MERK; stil(saveProfileLabel); kijk('own name');
    DB.get = dbGet;
    return { gevonden: [...gevonden], proeven: alle.length, fouten: window.__csp };
}

async function main() {
    // The app as it is live now: main before this branch (on main itself: before the last merge).
    const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
    const kop = git('rev-parse', 'HEAD'), basisMain = git('merge-base', 'HEAD', 'origin/main'), oudeCommit = basisMain === kop ? git('rev-parse', 'HEAD^1') : basisMain;
    const oudeApp = fs.mkdtempSync(path.join(os.tmpdir(), 'veilig-oud-'));
    execFileSync('tar', ['x'], { cwd: oudeApp, input: execFileSync('git', ['archive', oudeCommit], { cwd: repo, maxBuffer: 1 << 28, windowsHide: true }), windowsHide: true });
    const OUD = JSON.parse(fs.readFileSync(path.join(oudeApp, 'manifest.json'), 'utf8')).version;
    let bron = repo;
    const geschreven = []; let verstuurd = '';
    let metaTraag = 0, inlogAan = false;     // does the server handle logging in?
    const nu = Date.now();
    const cijfers = { lastSynced: nu, pctRemaining: 70, pctRemaining5h: 70, pctRemainingWeekly: 55, resetSessionAbsoluteTs: nu + 72e5, resetWeeklyAbsoluteTs: nu + 2e8 };
    const status = { 'pid-a': dicht({ label: 'Een', lastSeen: nu, syncStatus: { claude: cijfers } }), 'pid-b': dicht({ label: 'Twee', lastSeen: nu, syncStatus: { chatgpt: cijfers } }) };
    const soorten = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json' };
    const server = http.createServer(async (req, res) => {
        const u = new URL(req.url, 'http://x');
        if (u.pathname.startsWith('/profiles/')) {
            // Another origin than the app, as in real life: the service worker leaves it alone.
            res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', '*'); res.setHeader('access-control-allow-methods', '*'); res.setHeader('access-control-expose-headers', 'etag');
            if (req.method === 'OPTIONS') return res.end();
            if (/event-stream/.test(req.headers.accept || '')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.write('event: put\ndata: {}\n\n'); }
            if (req.method !== 'GET') { geschreven.push(u.pathname); for await (const d of req) verstuurd += d; return res.end('{}'); }
            res.writeHead(200, { 'content-type': 'application/json', etag: 'e' });
            if (metaTraag && u.pathname.endsWith('/meta.json')) await slaap(metaTraag);
            return res.end(JSON.stringify(u.pathname.endsWith('/meta.json') ? dicht({ schema: 2, ...(inlogAan ? { inlogStand: { id: 'x', n: 1, iv: '', d: '' } } : {}) }, u.pathname.includes('/ander/') ? 'LT-ANDER' : KEY) : u.pathname.endsWith('/status.json') ? status : null));
        }
        const bestand = path.join(bron, path.normalize(u.pathname === '/' ? '/index.html' : u.pathname));
        if (!bestand.startsWith(bron) || !fs.existsSync(bestand) || !fs.statSync(bestand).isFile()) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': soorten[path.extname(bestand).slice(1)] || 'application/octet-stream', 'cache-control': 'max-age=600' });
        let inhoud = fs.readFileSync(bestand);
        if (u.pathname === '/app.js') inhoud = inhoud.toString().replace(/(FIREBASE_DB_URL = )"[^"]+"/, `$1"http://localhost:${server.address().port}"`);
        res.end(inhoud);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const basis = `http://127.0.0.1:${server.address().port}/index.html`;
    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'veilig-test-'));
    const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless', '--no-first-run', '--disable-gpu', '--disable-sync', '--disable-background-networking',
        '--disable-features=BackForwardCache', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--user-data-dir=' + profiel, ...(net ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']), 'about:blank'],
    { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const klaar = new Promise(r => edge.once('close', r));
    let volg = 0, rest = ''; const wacht = new Map(), luister = [];
    edge.stdio[3].on('error', () => {});
    edge.stdio[4].setEncoding('utf8').on('data', d => {
        const delen = (rest + d).split('\0'); rest = delen.pop();
        for (const deel of delen) { const m = JSON.parse(deel); if (m.id) { wacht.get(m.id)(m); wacht.delete(m.id); } else luister.forEach(f => f(m)); }
    });
    const cdp = (method, params = {}, sessionId) => new Promise((r, x) => { const id = ++volg; wacht.set(id, m => (m.error ? x(new Error(method + ' ' + m.error.message)) : r(m.result))); edge.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0'); });
    const vragen = []; let ja = false; const fouten = [];
    async function pagina(url, vooraf = '', browserContextId) {
        const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
        const doe = (m, p) => cdp(m, p, sessionId);
        luister.push(m => {
            if (m.sessionId !== sessionId) return;
            if (m.method === 'Page.javascriptDialogOpening') { vragen.push(m.params.message); doe('Page.handleJavaScriptDialog', { accept: ja }).catch(() => {}); }
            if (m.method === 'Runtime.exceptionThrown') fouten.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
        });
        await doe('Runtime.enable'); await doe('Page.enable');
        await doe('Page.addScriptToEvaluateOnNewDocument', { source: `window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); ${vooraf}` });
        const js = async expression => { const r = await doe('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(expression.slice(0, 200) + ': ' + r.exceptionDetails.exception?.description); return r.result.value; };
        const ga = async url => { await doe('Page.navigate', { url }); await tot(async () => { try { return await js("document.readyState === 'complete' && typeof initApp === 'function'"); } catch { return false; } }, 'load ' + url.slice(0, 40)); await slaap(300); };
        await ga(url);
        return { js, ga, doe, targetId, sluit: () => cdp('Target.closeTarget', { targetId }) };
    }
    const mis = [];
    const proef = async (naam, fn) => { if ((alleen && !naam.includes(alleen)) || (zonder && naam.includes(zonder))) return; try { await fn(); console.log('ok   ' + naam); } catch (e) { mis.push(naam); console.log('FAIL ' + naam + '\n     ' + String(e.message).split('\n').slice(0, 14).join('\n     ')); } };
    const koppel = (k, b, extra = '') => `${basis}?key=${k}&bin=${b}&provider=firebase${extra}`;
    // The login key is no web address: usage-login:?<pairing>#lk=<key>, or without the pairing.
    const inlogtekst = (k, sleutel = KEY, b = 'proef') => `usage-login:?key=${sleutel}&bin=${b}&provider=firebase#lk=${k}`;
    const plakt = (tekst, veld) => `(() => {
        const el = document.getElementById('${veld || ''}') || document.body, dt = new DataTransfer(), klembord = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { klembord.push(t); } } });
        dt.setData('text/plain', ${JSON.stringify(tekst)}); const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
        el.dispatchEvent(e); return { tegengehouden: e.defaultPrevented, veld: el.value || '', klembord };
    })()`;
    const zonderSw = 'delete Navigator.prototype.serviceWorker;';
    try {
        const p = await pagina(koppel(KEY, 'proef'), zonderSw);
        const nuGekoppeld = () => p.js("(({ pairingKey, binId } = {}) => pairingKey + ' ' + binId)(isSyncClient() || undefined)");
        const goed = KEY + ' proef';

        await proef('pairing: first link and same link without a question', async () => {
            assert.equal(await nuGekoppeld(), goed);
            await p.ga(koppel(KEY, 'proef')); await p.ga(koppel(KEY, 'proef', '&join=1&from=x'));
            assert.deepEqual([await nuGekoppeld(), vragen], [goed, []]);
        });
        await proef('pairing: another link asks first, no keeps the old one', async () => {
            ja = false; vragen.length = 0;
            for (const extra of ['', '&join=1&from=x']) {
                await p.ga(koppel('LT-ANDER', 'ander', extra));
                assert.deepEqual([await nuGekoppeld(), vragen.length, await p.js('location.search')], [goed, 1, '']);
                await p.ga(basis); assert.equal(await nuGekoppeld(), goed); vragen.length = 0;
            }
            await p.js("handleQRResult('https://x.nl/?key=LT-ANDER&bin=ander')");
            await p.js("document.getElementById('pairing-input-url').value = 'https://x.nl/?key=LT-ANDER&bin=ander'; document.getElementById('btn-submit-pairing-url').click()");
            assert.deepEqual([await nuGekoppeld(), vragen.length], [goed, 2]);
        });
        await proef('pairing: yes replaces it', async () => {
            ja = true; vragen.length = 0;
            await p.ga(koppel('LT-ANDER', 'ander'));
            assert.deepEqual([await nuGekoppeld(), vragen], ['LT-ANDER ander', ['Replace the current pairing?']]);
            await p.ga(koppel(KEY, 'proef')); assert.equal(await nuGekoppeld(), goed);
            await p.ga(koppel('LT-ANDER', 'ander', '&join=1&from=x'));
            assert.deepEqual([await p.js('isSyncClient()'), vragen.length, vragen[2]], [null, 3, 'Remove the current pairing?']);
            await p.ga(koppel(KEY, 'proef')); assert.equal(vragen.length, 3);
            await p.js('clearMobileSyncClientConfig()'); await p.ga(basis);
            assert.equal(await p.js("!!document.querySelector('.invite-install-message')"), false, 'the invite is over');
            await p.ga(koppel(KEY, 'proef')); assert.equal(await nuGekoppeld(), goed);
        });
        await proef('invite over a page: asks when the extension has a pairing', async () => {
            const bron = fs.readFileSync(path.join(repo, 'background.js'), 'utf8'), begin = bron.indexOf('function showInviteOverlay');
            const neemAan = replaces => p.js(`(() => {
                ${bron.slice(begin, bron.indexOf('function acceptInvite'))}
                const oud = window.chrome, gestuurd = []; window.chrome = { runtime: { sendMessage: (m, klaar) => { gestuurd.push(m); klaar({ status: 'success' }); } } };
                showInviteOverlay({ key: 'k', bin: 'b', provider: 'firebase', from: 'x', replaces: ${replaces} });
                const vak = document.getElementById('usage-dashboard-invite-overlay'); vak.querySelector('input').value = 'Test'; vak.querySelectorAll('button')[1].click(); vak.remove();
                window.chrome = oud; return gestuurd.map(m => m.replace);
            })()`);
            vragen.length = 0; ja = false;
            assert.deepEqual([await neemAan(false), await neemAan(true), vragen.length], [[false], [], 1]);
            ja = true; assert.deepEqual([await neemAan(true), vragen], [[true], Array(2).fill('Replace the current pairing?')]);
        });
        await proef('login key: always asks, also for the first one, and goes with the pairing', async () => {
            const [k1, k2] = ['A', 'B'].map(c => c.repeat(43)), sleutel = () => p.js("localStorage.getItem('lt_inlog_sleutel')");
            const uitleg = ' This device can then log in to accounts. Continue only if you made this link yourself.', koppelvraag = 'Replace the current pairing?';
            const vraag = 'Replace the login key?' + uitleg, eerste = 'Add the login key?' + uitleg;
            const stap = async (wat, antwoord, doe, na, vraagt) => {
                ja = antwoord; vragen.length = 0; await doe(); for (let i = 0; i < 100 && vragen.length < vraagt.length; i++) await slaap(50); await slaap(300);
                assert.deepEqual([await sleutel(), vragen.map(v => v.replace(/\n/g, ' ')), await p.js('location.href')], [na, vraagt, basis], wat);
            };
            const wegen = k => [['QR', () => p.js(`handleQRResult('${inlogtekst(k)}')`)], ['QR with only the key', () => p.js(`handleQRResult('usage-login:#lk=${k}')`)],
                ['pasted', () => p.js(plakt(inlogtekst(k), 'inlog-plak'))], ['pasted, only the key', () => p.js(plakt('usage-login:#lk=' + k, 'inlog-plak'))], ['pasted outside a field', () => p.js(plakt(inlogtekst(k)))]];
            // An answer that is not expected can come after a reload: wait for that.
            const herladen = () => slaap(1200);
            await p.js("localStorage.removeItem('lt_inlog_sleutel')"); await p.ga(basis);
            for (const [wat, doe] of wegen(k1)) await stap('off, ' + wat, true, async () => { await doe(); await herladen(); }, null, []);
            inlogAan = true;
            // Never from an address: a browser keeps that in its history.
            for (const adres of [koppel(KEY, 'proef', '#lk=' + k1), basis + '#lk=' + k1]) { ja = true; vragen.length = 0; await p.ga(adres); await slaap(500); assert.deepEqual([await sleutel(), vragen, await p.js('sessionStorage.length')], [null, [], 0], 'address'); }
            await p.js(`handleQRResult('${koppel(KEY, 'proef', '#lk=' + k1)}')`); await herladen(); assert.deepEqual([await sleutel(), vragen], [null, []], 'web link in a QR code');
            await p.ga(basis + '?a'); await stap('dropped while it was off', true, () => p.ga(basis), null, []);
            for (const [wat, doe] of wegen(k1)) {
                await stap('first, no, ' + wat, false, doe, null, [eerste]);
                assert.ok(!await p.js(`JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]).includes('${k1}')`), 'stored nowhere');
                await p.ga(basis + '?a'); await stap('not asked again', true, () => p.ga(basis), null, []);
                await stap('first, yes, ' + wat, true, doe, k1, [eerste]);
                await p.js("localStorage.removeItem('lt_inlog_sleutel')"); await p.ga(basis + '?a'); await p.ga(basis);
            }
            const plak = tekst => () => p.js(plakt(tekst));
            await stap('first', true, plak(inlogtekst(k1)), k1, [eerste]);
            await stap('same', false, plak(inlogtekst(k1)), k1, []);
            await stap('same pairing without a key', false, () => p.ga(koppel(KEY, 'proef')), k1, []);
            for (const [wat, doe] of wegen(k2)) {
                await stap(wat + ', no', false, doe, k1, [vraag]);
                await p.ga(basis + '?a'); await p.ga(basis);
            }
            await stap('other pairing, no', false, plak(inlogtekst(k2, 'LT-ANDER', 'ander')), k1, [koppelvraag]);
            await p.js("localStorage.setItem('lt_inlog_poging', '{}')");
            await stap('replace, yes', true, plak(inlogtekst(k2)), k2, [vraag]);
            assert.equal(await p.js("localStorage.getItem('lt_inlog_poging')"), null);
            await stap('other pairing, also a question for the key', true, plak(inlogtekst(k1, 'LT-ANDER', 'ander')), k1, [koppelvraag, eerste]);
            await stap('other pairing without a key', true, () => p.ga(koppel(KEY, 'proef')), null, ['Replace the current pairing?']);
            await stap('first again', true, plak(inlogtekst(k1)), k1, [eerste]);
            await stap('invite, no', false, () => p.ga(koppel('LT-ANDER', 'ander', '&join=1&from=x')), k1, ['Remove the current pairing?']);
            await stap('invite, yes', true, () => p.ga(koppel('LT-ANDER', 'ander', '&join=1&from=x')), null, ['Remove the current pairing?']);
            await p.js('sessionStorage.clear()'); await p.ga(koppel(KEY, 'proef')); assert.equal(await nuGekoppeld(), goed);
        });
        await proef('login key: the question survives a page that reloads itself, a refresh and another part of the page', async () => {
            const k = 'C'.repeat(43); inlogAan = true; metaTraag = 1000;
            for (const antwoord of [true, false]) {
                // A new device: the service worker takes over the first page and reloads it.
                const { browserContextId } = await cdp('Target.createBrowserContext');
                ja = antwoord; vragen.length = 0;
                const q = await pagina(basis, '', browserContextId);
                await tot(() => q.js('!!navigator.serviceWorker.controller').catch(() => false), 'service worker'); await slaap(500);
                await q.js(plakt(inlogtekst(k), 'pairing-input-url'));
                await tot(() => q.js('!!isSyncClient() && inlog.nieuweSleutel !== null').catch(() => false), 'paired');
                if (!antwoord) { await q.js("location.hash = 'settings-health'"); await q.doe('Page.reload'); }
                for (let i = 0; i < 160 && !vragen.length; i++) await slaap(50);
                await slaap(1500);
                assert.deepEqual([vragen.length, await q.js("localStorage.getItem('lt_inlog_sleutel')"), await q.js('sessionStorage.length')], [1, antwoord ? k : null, 0]);
                assert.ok(!(await q.js('location.href')).includes('lk='));
                await cdp('Target.disposeBrowserContext', { browserContextId });
            }
            metaTraag = 0;
        });
        await proef('login key: a key that waits on a device without a pairing goes when it is paired by a link without one', async () => {
            const k = 'D'.repeat(43), zonder = koppel(KEY, 'proef'); inlogAan = true; ja = true;
            const wegen = [['link', q => q.ga(zonder)], ['QR', q => q.js(`handleQRResult('${zonder}')`)],
                ['pasted', q => q.js(`document.getElementById('pairing-input-url').value = '${zonder}'; document.getElementById('btn-submit-pairing-url').click()`)]];
            for (const [wat, doe] of wegen) for (const sleutel of ['', '#lk=' + 'E'.repeat(43)]) {
                const { browserContextId } = await cdp('Target.createBrowserContext');
                vragen.length = 0;
                const q = await pagina(basis, zonderSw, browserContextId), lees = () => q.js("localStorage.getItem('lt_inlog_sleutel')");
                await q.js(plakt('usage-login:#lk=' + k)); await slaap(300); assert.equal(await q.js('sessionStorage.length'), 0, 'only the key: pair first');
                await q.js(`sessionStorage.setItem('lt_inlog_nieuw', '${k}')`); await q.ga(basis);
                assert.deepEqual([await q.js('isSyncClient()'), vragen, await lees()], [null, [], null], wat);
                // Its own link with a key asks about that key.
                if (sleutel) await q.js(plakt(inlogtekst(sleutel.slice(4)))); else await doe(q);
                for (let i = 0; i < 120 && !(await q.js("inlog.aan === true").catch(() => false)); i++) await slaap(50);
                await slaap(500);
                assert.deepEqual([vragen.length, await lees(), await q.js('sessionStorage.length')], sleutel ? [1, sleutel.slice(4), 0] : [0, null, 0], wat);
                await cdp('Target.disposeBrowserContext', { browserContextId });
                if (sleutel) break;
            }
        });
        await proef('login key: pasting leaves no trace, and #login-key opens the right place', async () => {
            const k = 'F'.repeat(43); inlogAan = true; ja = true;
            const waar = q => q.js("[document.activeElement.id, !!document.activeElement.offsetParent, location.href].join(' ')");
            for (const [gekoppeld, veld] of [[false, 'pairing-input-url'], [true, 'inlog-plak']]) for (const open of [false, true]) {
                const { browserContextId } = await cdp('Target.createBrowserContext');
                const q = await pagina(gekoppeld ? koppel(KEY, 'proef') : basis, zonderSw, browserContextId);
                if (open) await q.js("location.hash = 'login-key'"); else await q.ga('about:blank').catch(() => {}), await q.ga(basis + '#login-key');
                await tot(async () => await waar(q) === `${veld} true ${basis}`, veld + ' in view').catch(async e => { throw new Error(e.message + ': ' + await waar(q)); });
                vragen.length = 0;
                const gevolg = await q.js(plakt(inlogtekst(k), veld));
                assert.deepEqual(gevolg, { tegengehouden: true, veld: '', klembord: [''] }, 'not in the field, clipboard emptied');
                await tot(() => q.js(`localStorage.getItem('lt_inlog_sleutel') === '${k}'`).catch(() => false), 'key');
                assert.equal(vragen.length, 1);
                assert.ok(!(await q.js("document.documentElement.outerHTML")).includes(k), 'not on the page');
                // The code for the camera has no key; the other one is no web address.
                await q.js("window.__qr = []; const echt = pairingQrSvg; pairingQrSvg = u => { window.__qr.push(u); return echt(u); }; document.getElementById('client-pair-phone').open = true");
                await tot(() => q.js('window.__qr.length === 2'), 'two codes');
                const codes = await q.js('window.__qr'); assert.ok(codes[0].startsWith('https://') && !/lk=/.test(codes[0])); assert.equal(codes[1], inlogtekst(k));
                await cdp('Target.disposeBrowserContext', { browserContextId });
            }
            // Other text: an ordinary paste, the clipboard stays.
            assert.deepEqual(await p.js(plakt('gewone tekst', 'inlog-plak')), { tegengehouden: false, veld: '', klembord: [] });
        });
        await proef('login links: only our own server', async () => {
            const uit = await p.js(`(() => {
                const geopend = [], echt = window.open, nu = Date.now(); window.open = u => { geopend.push(u); };
                const probeer = url => {
                    geopend.length = 0;
                    state.loginLinks = { p: { url, at: nu, until: nu + 6e5 } }; state.addRequests = {}; state.addResults = { a: { name: 'anna', url, at: nu, until: nu + 6e5 } };
                    const vak = document.createElement('div'); document.body.append(vak);
                    vak.innerHTML = '<button data-login-pid="p" data-login-act="open"></button><button data-add-act="open"></button>';
                    [...vak.children].forEach(b => b.click()); vak.remove();
                    return geopend.length;
                };
                const h = '${HOST}', k = 'ab'.repeat(24), l = 'ab'.repeat(32);
                const uit = { goed: ['http://' + h + ':8791/' + k, 'https://' + h + ':8443/' + l].map(probeer),
                    fout: ['https://voorbeeld.nl/' + k, 'http://' + h + '.voorbeeld.nl:8791/' + k, 'http://' + h + '@voorbeeld.nl:8791/' + k, 'https://ander.ts.net:8443/' + l, 'http://' + h + ':8791/' + k + '/meer', 'http://' + h + ':22/' + k, 'data:,x', '//voorbeeld.nl/' + k, { href: 1 }].map(probeer) };
                window.open = echt; state.loginLinks = {}; state.addResults = {}; return uit;
            })()`);
            assert.deepEqual(uit, { goed: [2, 2], fout: Array(9).fill(0) });
        });
        await proef('outside text stays text', async () => {
            const r = await p.js(`(${vreemdeTekst})()`);
            assert.ok(r.proeven > 100, 'enough values tried'); console.log(`     ${r.proeven} values and names`);
            assert.deepEqual(r.gevonden, []);
        });
        await proef('page rule: added code does not run, the app itself is not hindered', async () => {
            await p.ga(basis);
            await p.js("[...document.querySelectorAll('[data-tab]')].forEach(b => b.click())");
            assert.deepEqual(await p.js('__csp'), []);
            assert.equal(await p.js("(() => { const s = document.createElement('script'); s.textContent = 'window.__liep = 1'; document.body.append(s); return !!window.__liep; })()"), false);
            assert.match((await p.js('__csp')).join(), /^script-src/);
            assert.ok(await p.js("pairingQrSvg('https://voorbeeld.nl/?a=1').startsWith('<svg')"));
            assert.equal(await p.js("typeof Chart + getComputedStyle(document.body).margin"), 'function0px');
            if (net) assert.ok(await p.js("document.fonts.load('16px Inter').then(f => f.length > 0)") && await p.js("document.fonts.load('900 16px \"Font Awesome 6 Free\"').then(f => f.length > 0)"), 'fonts');
        });
        await p.sluit();
        await proef('update: an open app of the live version takes over this version when it is resumed', async () => {
            const { browserContextId } = await cdp('Target.createBrowserContext');
            bron = oudeApp;
            const s = await pagina(basis, '', browserContextId);
            const veilig = async code => { try { return await s.js(code); } catch { return undefined; } };       // the page may be reloading
            await tot(() => veilig(`caches.keys().then(k => k.join() === 'usagedashboard-cache-v${OUD}' && !!navigator.serviceWorker.controller)`), 'live version');
            await s.ga(basis); assert.equal(await s.js('APP_VERSION'), OUD);
            bron = repo;
            // Away and back again, without any navigation: another tab in front, then this one.
            await s.js('window.__open = true');
            const ander = await cdp('Target.createTarget', { url: 'about:blank', browserContextId });
            await cdp('Target.activateTarget', { targetId: ander.targetId }); await tot(() => veilig("document.visibilityState === 'hidden'"), 'in the background');
            await cdp('Target.activateTarget', { targetId: s.targetId });
            await tot(() => veilig("!window.__open && document.readyState === 'complete' && typeof initApp === 'function'"), 'new version after resuming'); await slaap(500);
            const echt = f => fs.readFileSync(path.join(repo, f), 'utf8').replace(/(FIREBASE_DB_URL = )"[^"]+"/, `$1"http://localhost:${server.address().port}"`);
            const klopt = async () => {
                assert.equal(await s.js('APP_VERSION'), VERSIE);
                assert.equal(await s.js('caches.keys().then(k => k.join())'), 'usagedashboard-cache-v' + VERSIE);
                const geladen = await s.js("Promise.all(['index.html', ...[...document.querySelectorAll('script[src], link[rel=stylesheet]')].map(e => e.src || e.href).filter(u => u.startsWith(location.origin))].map(async u => [new URL(u, location.href).pathname.slice(1), await (await fetch(u)).text()]))");
                assert.ok(geladen.length > 3); for (const [f, tekst] of geladen) assert.ok(tekst === echt(f), f + ' is the new file');
                assert.deepEqual(await s.js('__csp'), []);
            };
            await klopt();
            await s.doe('Network.enable'); await s.doe('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
            server.closeAllConnections(); await s.ga(basis); await klopt();
            await cdp('Target.disposeBrowserContext', { browserContextId });
        });
        bron = repo;
        await proef('extension: same rule, and an invite asks before it replaces a pairing', async () => {
            const { id } = await cdp('Extensions.loadUnpacked', { path: repo });
            const e = await pagina(`chrome-extension://${id}/index.html`);
            assert.equal(await e.js('!!DB.isExtension'), true);
            await tot(async () => (await e.js("chrome.runtime.sendMessage({ type: 'ONBEKEND' }).then(() => 1, () => 1)")) === 1, 'background');
            const zet = c => e.js(`chrome.storage.local.set({ lt_sync_config: ${JSON.stringify(c)} })`);
            const lees = () => e.js("chrome.storage.local.get('lt_sync_config').then(r => r.lt_sync_config?.binId)");
            // An accepted invite reloads this tab, so look at the stored result.
            const neem = async extra => { await e.js(`void chrome.runtime.sendMessage({ type: 'ACCEPT_INVITE', key: 'k2', bin: 'nieuw', provider: 'firebase', label: 'Test'${extra} })`); await slaap(700); return tot(async () => { try { return await lees(); } catch { return false; } }, 'stored pairing'); };
            await zet(null); assert.equal(await neem(''), 'nieuw');
            await zet({ enabled: true, pairingKey: 'k1', binId: 'oud', provider: 'firebase' });
            assert.equal(await neem(''), 'oud');
            ja = false; vragen.length = 0; await e.js("joinExistingSync('https://x.nl/?key=k2&bin=nieuw')"); await slaap(200);
            assert.deepEqual([await lees(), vragen.length], ['oud', 1]);
            assert.equal(await neem(', replace: true'), 'nieuw');
            // The question on an invite page: also for the same database with another key.
            const { targetInfos } = await cdp('Target.getTargets'), sw = targetInfos.find(t => t.type === 'service_worker' && t.url.includes(id));
            const { sessionId } = await cdp('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
            const vraagt = async (k, b) => (await cdp('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `new Promise(r => { const echt = chrome.scripting.executeScript; chrome.scripting.executeScript = o => { r(o.args[0].replaces); return Promise.resolve(); };
                maybeHandleInviteUrl(1, 'https://' + PWA_INVITE_HOST + PWA_INVITE_PATH + '/?join=1&key=${k}&bin=${b}'); setTimeout(() => { chrome.scripting.executeScript = echt; r('no question'); }, 300); })` }, sessionId)).result.value;
            assert.deepEqual([await vraagt('k2', 'nieuw'), await vraagt('k3', 'nieuw'), await vraagt('k2', 'ander')], ['no question', true, true]);
            await e.js("[...document.querySelectorAll('[data-tab]')].forEach(b => b.click()); renderMobileSyncSettings()"); await slaap(300);
            assert.ok(await e.js("!!document.querySelector('#sync-qrcode svg')"));
            assert.deepEqual(await e.js('__csp'), []);
            assert.equal(await e.js("(() => { const s = document.createElement('script'); s.textContent = 'window.__liep = 1'; document.body.append(s); return !!window.__liep; })()"), false);
            await e.sluit();
        });
        await proef('no errors in the page', () => assert.deepEqual(fouten, []));
        await proef('login key: not in the browser history and not in the database', async () => {
            const k = 'G'.repeat(43), q = await pagina(basis, zonderSw); inlogAan = true; ja = true;
            for (const doe of [() => q.js(plakt(inlogtekst(k))), () => q.js(`handleQRResult('${inlogtekst(k)}')`)]) {
                await q.js('localStorage.clear(); sessionStorage.clear()'); await q.ga(basis + '#login-key'); await doe();
                await tot(() => q.js(`localStorage.getItem('lt_inlog_sleutel') === '${k}'`).catch(() => false), 'key');
            }
            await slaap(1500);
            await cdp('Browser.close').catch(() => {}); await klaar;
            const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(profiel, 'Default', 'History'), { readOnly: true });
            const adressen = db.prepare('SELECT url FROM urls').all().map(r => r.url).filter(u => u.startsWith(basis)); db.close();
            assert.ok(adressen.some(u => u.endsWith('#login-key')), 'the history was read');
            assert.deepEqual(adressen.filter(u => u.includes(k)), []);
            assert.ok(geschreven.length, 'something was written'); assert.ok(!verstuurd.includes(k));
            const leesbaar = [...verstuurd.matchAll(/"data":"([^"]+)"/g)].map(m => { const sl = Buffer.from(KEY); return Buffer.from(m[1], 'base64').map((x, i) => x ^ sl[i % sl.length]).toString(); });
            assert.ok(leesbaar.length && !leesbaar.join().includes(k), 'also not behind the pairing key');
        });
    } finally {
        edge.kill(); await klaar; server.closeAllConnections(); server.close();
        for (let i = 0; i < 20; i++) try { for (const m of [profiel, oudeApp]) fs.rmSync(m, { recursive: true, force: true }); break; } catch { await slaap(200); }
    }
    if (mis.length) { console.log(mis.length + ' failed'); process.exitCode = 1; } else console.log('safe app: all checks passed');
}
main().catch(e => { console.error(e); process.exit(1); });
