// node meetscripts/test-inloggen.cjs [folder for screenshots]
// Logging in through the app in headless Edge, against a made-up database and a made-up login server. Nothing leaves this pc.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const repo = path.join(__dirname, '..'), foto = process.argv[2];
const KEY = 'LT-PROEF1', SLEUTEL = randomBytes(32).toString('base64url');
const LINK = { codex: 'https://auth.openai.com/voorbeeld', antigravity: 'https://accounts.google.com/voorbeeld' };
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat) { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await slaap(50); } throw new Error('duurt te lang: ' + wat); }
const xor = b => { const k = Buffer.from(KEY); return b.map((x, i) => x ^ k[i % k.length]); };
const dicht = o => ({ data: xor(Buffer.from(JSON.stringify(o))).toString('base64') });
const los = d => JSON.parse(xor(Buffer.from(d.data, 'base64')).toString());

async function main() {
    const { versleutel, ontsleutel, nieuwId } = await import('../agent-api/inlog-geheim.mjs');
    const nu = Date.now(), uur = 3600e3;
    const cijfers = (a, b) => ({ lastSynced: nu, pctRemaining: a, pctRemaining5h: a, pctRemainingWeekly: b, resetSessionAbsoluteTs: nu + 2 * uur, reset5hAbsoluteTs: nu + 2 * uur, resetWeeklyAbsoluteTs: nu + 60 * uur });
    const status = { 'pid-a': dicht({ label: 'Voorbeeld A', lastSeen: nu, syncStatus: { claude: cijfers(70, 55) } }), 'pid-b': dicht({ label: 'Voorbeeld B', lastSeen: nu, syncStatus: { chatgpt: cijfers(40, 62) } }) };
    let meta = { schema: 2 }, nr = 0, offline = false, stuk = false;
    const open = new Set(), geschreven = [];
    const schrijf = m => { meta = m; nr++; geschreven.push(JSON.stringify(m)); for (const r of open) r.write('event: put\ndata: {}\n\n'); };
    const stand = async logins => { const id = nieuwId(); schrijf({ ...meta, inlogStand: { id, ...await versleutel(SLEUTEL, id, 'stand', Date.now(), { logins }) } }); };
    let n = 0;
    const antwoord = async (id, inhoud) => { n = Math.max(n + 1, Date.now()); schrijf({ ...meta, inlogAntwoord: { [id]: { at: n, ...await versleutel(SLEUTEL, id, 'server', n, inhoud) } } }); };
    const vraag = (type, niet) => tot(async () => { for (const [id, b] of Object.entries(meta.inlogVraag || {})) { const v = id !== niet && await ontsleutel(SLEUTEL, id, 'app', b); if (v && v.type === type) return { id, ...v }; } }, 'verzoek ' + type);
    const soorten = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png' };
    const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        if (u.pathname.startsWith('/profiles/')) {
            if (offline) return req.socket.destroy();
            const isMeta = u.pathname.endsWith('/meta.json');
            if (/event-stream/.test(req.headers.accept || '')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: put\ndata: {}\n\n'); if (isMeta) { open.add(res); req.on('close', () => open.delete(res)); } return; }
            if (stuk && isMeta) { res.writeHead(500, { 'content-type': 'application/json' }); return res.end('{"error":"x"}'); }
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
    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'inloggen-test-'));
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
        const toont = tekst => tot(() => js(`(document.getElementById('inlog-venster')?.innerText || '').includes(${JSON.stringify(tekst)})`), tekst);
        const weg = () => tot(() => js("!document.getElementById('inlog-venster')"), 'venster dicht');
        const beelden = [['telefoon', 390, 844], ['pc', 1280, 800]].flatMap(([wat, b, h]) => ['dark', 'light'].map(thema => [wat, b, h, thema]));
        async function leg(naam, vak = '') {
            for (const [wat, width, height, thema] of beelden) {
                await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: wat === 'telefoon' });
                await js(`document.documentElement.dataset.theme='${thema}'`);
                await slaap(350);
                const maat = await js(`(() => { const v = document.getElementById('${vak}') || document.getElementById('inlog-venster') || document.getElementById('inlog-tegels'), r = v.getBoundingClientRect(); return { ok: r.left >= 0 && r.right <= innerWidth && v.scrollWidth <= v.clientWidth + 1 }; })()`);
                assert.ok(maat.ok, `${naam} past op ${wat}`);
                if (foto) fs.writeFileSync(path.join(foto, `${naam}-${wat}-${thema === 'dark' ? 'donker' : 'licht'}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
            }
        }
        const menu = () => js("[...document.querySelectorAll('.sidebar-body > button')].filter(b => b.style.display !== 'none').map(b => b.innerText.trim() || b.textContent.trim())");
        await cdp('Runtime.enable'); await cdp('Page.enable');
        await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `delete Navigator.prototype.serviceWorker;
            document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '#refresh-status-bar, .toast-notification { display: none !important; }'; document.head.append(s); });` });
        const laad = async url => { await cdp('Page.navigate', { url }); await tot(() => js("document.readyState === 'complete' && typeof inlogOpen === 'function'"), 'laden'); };

        // A paired device without the login key: a hint, nothing sent.
        // Off: the menu as it always was. On: only "Add user"; the rest works from Settings. And back.
        const oudMenu = ['Add profile', 'Guided setup', 'Add measuring profile'];
        await laad(`${basis}?key=${KEY}&bin=proef&provider=firebase`);
        await tot(async () => (await menu()).length === 2, 'menu uit');
        assert.deepEqual(await menu(), oudMenu.slice(0, 2), 'no measuring profile while the server does not handle it');
        schrijf({ ...meta, chromeInlog: true });
        await tot(async () => (await menu()).length === 3, 'menu Chrome');
        assert.deepEqual(await menu(), oudMenu);
        const volgorde = () => js("[...document.querySelector('.sidebar-body').children].map(e => e.id)"), eerst = await volgorde();
        await stand([]);
        await tot(async () => (await menu()).length === 1, 'menu aan');
        assert.deepEqual(await menu(), ['Add user']);
        schrijf({ ...meta, inlogStand: null });
        await tot(async () => (await menu()).length === 3, 'menu weer uit');
        assert.deepEqual([await volgorde(), await js("document.getElementById('settings-chrome').hidden")], [eerst, true]);
        await stand([]);
        await tot(() => js("document.getElementById('btn-inlog-nieuw').style.display === ''"), 'knop');
        await klik('#btn-inlog-nieuw'); await toont('Scan the pairing code again'); await klik('[data-inlog=sluit]'); await weg();
        assert.equal(meta.inlogVraag, undefined);

        // The link with the key, in the tab that is already open. The key leaves the address bar.
        await js('window.confirm = v => { window.__vraag = v; return true; }');
        await js(`location.hash = 'lk=${SLEUTEL}'`);
        await tot(() => js(`inlogSleutel() === '${SLEUTEL}' && !location.href.includes('lk=')`), 'sleutel');
        assert.ok(await js(`inlogSleutelDeel() === '#lk=${SLEUTEL}'`));
        await tot(() => js('inlog.standOp > 0'), 'the logins are read right away');

        // New user, Codex.
        await js("document.getElementById('profiles-sidebar').classList.add('open'); document.getElementById('profiles-sidebar-overlay').classList.add('open')");
        await leg('0-menu', 'btn-inlog-nieuw');
        await klik('#btn-close-sidebar');
        await klik('[data-tab=tab-settings]'); await js("document.getElementById('settings-chrome').scrollIntoView({ block: 'center' })");
        await leg('7-settings', 'settings-chrome');
        await klik('#btn-open-add-measuring'); await klik('#btn-open-add-profile');
        assert.ok(await js("['add-measuring-name', 'add-profile-panel'].every(id => document.getElementById(id).offsetParent)"), 'panels open in Settings');
        await klik('#btn-open-onboarding-sidebar'); assert.ok(await js("document.getElementById('onboarding-modal').style.display === 'flex'"));
        await klik('#btn-close-onboarding'); await klik('#btn-open-add-measuring'); await klik('#btn-open-add-profile');
        await klik('[data-tab=tab-dashboard]');
        await klik('#btn-inlog-nieuw'); await toont('Add user');
        assert.ok(await js("document.querySelector('#inlog-venster [value=claude]').disabled")); await toont('Not available yet');
        await js("document.getElementById('inlog-naam').value = 'Anna'");
        await leg('1-gebruiker-toevoegen');
        await js("document.getElementById('inlog-naam').value = ''"); await klik('[data-inlog=start]'); await toont('Use 2–24 letters');
        await js("document.getElementById('inlog-naam').value = 'Anna'"); await klik('[data-inlog=start]');
        let v = await vraag('start');
        assert.deepEqual([v.naam, v.soort], ['anna', 'codex']);
        await antwoord(v.id, { stap: 'inloggen', link: LINK.codex, code: 'ABCD-12345', plakken: false, tot: Date.now() + 9e5 });
        await toont('ABCD-12345');
        assert.equal(await js("document.querySelector('.inlog-venster a').href"), LINK.codex);
        await leg('2-codex');
        // The phone closed the app during the login: it picks up where it was.
        await laad(basis); await toont('ABCD-12345');
        await antwoord(v.id, { stap: 'controle' }); await toont('Checking');
        await antwoord(v.id, { stap: 'gelukt' }); await toont('Logged in');
        await slaap(400); assert.ok(meta.inlogAntwoord[v.id], 'stays for another tab; the server cleans up');
        await leg('4-gelukt'); await klik('[data-inlog=sluit]'); await weg();
        schrijf({ ...meta, inlogVraag: {} });

        // Expired login: on its tile, or on a small one of its own. Antigravity with a pasted code.
        await stand([{ account: 'x', naam: 'Voorbeeld B', soort: 'codex', pid: 'pid-b', verlopen: true }, { account: 'antigravity-ben', naam: 'ben', soort: 'antigravity', verlopen: true }, { account: 'y', naam: 'goed', soort: 'codex', verlopen: false }]);
        await tot(() => js("document.querySelectorAll('[data-inlog-account]').length === 2 && !!document.querySelector('[data-tile-key] [data-inlog-account=x]')"), 'tegels');
        await js("document.getElementById('inlog-tegels').scrollIntoView({block:'start'})");
        await leg('6-login-verlopen');
        await klik('[data-inlog-account=antigravity-ben]');
        v = await vraag('start');
        assert.deepEqual([v.account, v.naam], ['antigravity-ben', undefined]);
        // A link to another site is never shown.
        await antwoord(v.id, { stap: 'inloggen', link: 'https://accounts.google.com.example.invalid/', plakken: true, tot: Date.now() + 9e5 });
        await slaap(400); assert.equal(await js("document.querySelector('.inlog-venster a')"), null);
        await antwoord(v.id, { stap: 'inloggen', link: LINK.antigravity, plakken: true, tot: Date.now() + 9e5 });
        await toont('Open login page');
        await leg('3-antigravity');
        await js("document.getElementById('inlog-code').value = 'half'"); await stand([]);
        await slaap(400); assert.equal(await js("document.getElementById('inlog-code').value"), 'half', 'typing survives an update');
        await js("document.getElementById('inlog-code').value = 'abc'"); await klik('[data-inlog=code]'); await toont('Code not accepted');
        await js("document.getElementById('inlog-code').value = ' verzonnen/ code'"); await klik('[data-inlog=code]');
        assert.equal((await vraag('code')).code, 'verzonnen/code');
        await antwoord(v.id, { stap: 'fout', fout: 'code' }); await toont('Code not accepted');
        await leg('5-fout');
        await klik('[data-inlog=opnieuw]');
        const w = await vraag('start', v.id);
        await klik('[data-inlog=sluit]'); await weg();
        assert.equal((await vraag('stop')).id, w.id);
        // An expired login whose tile is not on the screen still gets its button.
        await stand([{ account: 'x', naam: 'Voorbeeld B', soort: 'codex', pid: 'pid-b', verlopen: true }]);
        const plek = p => tot(() => js(`!!document.querySelector('${p} [data-inlog-account=x]')`), p);
        await plek('[data-tile-key]');
        await js("removeBlockFromView('pid-b', 'chatgpt'); renderMultiProfileCards()"); await plek('#inlog-tegels:not([hidden])');
        // The connection drops while the code is sent: the same attempt goes on, no second one.
        await klik('[data-inlog-account=x]');
        const z = await vraag('start', w.id), starts = () => Object.keys(meta.inlogVraag).length, eerder = starts();
        await antwoord(z.id, { stap: 'inloggen', link: LINK.antigravity, plakken: true, tot: Date.now() + 9e5 });
        await toont('Open login page');
        await js("document.getElementById('inlog-code').value = 'verzonnen/code'");
        offline = true; await klik('[data-inlog=code]'); await toont('No connection'); offline = false;
        await klik('[data-inlog=opnieuw]'); await slaap(500);
        assert.equal(starts(), eerder, 'no second attempt');
        await toont('Open login page');
        await js("document.getElementById('inlog-code').value = 'tweede/code'"); await klik('[data-inlog=code]');
        assert.equal((await vraag('code', v.id)).code, 'tweede/code');
        // A cancel without a connection is sent as soon as there is one, before the next login.
        offline = true; await klik('[data-inlog=sluit]'); await weg(); await slaap(300); offline = false;
        await js("inlogOpen({ account: 'x', naam: 'b', soort: 'codex' })");
        const nieuw = await tot(async () => { for (const [id, b] of Object.entries(meta.inlogVraag)) { const q = ![z.id, w.id].includes(id) && await ontsleutel(SLEUTEL, id, 'app', b); if (q?.type === 'start') return id; } }, 'nieuwe start');
        assert.equal((await ontsleutel(SLEUTEL, z.id, 'app', meta.inlogVraag[z.id])).type, 'stop');
        await antwoord(nieuw, { stap: 'fout', fout: 'opslag' }); await toont('Could not save');
        await klik('[data-inlog=sluit]'); await weg();
        // An answer from the database that cannot be read is not "switched off": the attempt stays.
        await klik('[data-inlog-account=x]'); await toont('Starting');
        await slaap(500); stuk = true;
        for (const r of open) r.write('event: put\ndata: {}\n\n');
        await slaap(800); stuk = false;
        assert.ok(await js("!!document.getElementById('inlog-venster')"), 'window stays'); assert.deepEqual(await menu(), ['Add user']);
        await klik('[data-inlog=sluit]'); await weg(); await slaap(300);
        const bekend = Object.keys(meta.inlogVraag);
        // Switched off during a login: the three old buttons, no window, no tile, no small tile, nothing written.
        await js("inlogOpen({ account: 'x', naam: 'b', soort: 'codex' })");
        await tot(async () => { for (const [id, b] of Object.entries(meta.inlogVraag)) if (!bekend.includes(id) && (await ontsleutel(SLEUTEL, id, 'app', b))?.type === 'start') return true; }, 'laatste start');
        const uit = { ...meta }; delete uit.inlogStand; delete uit.inlogVraag; delete uit.inlogAntwoord; schrijf(uit);
        await weg();
        await tot(async () => (await menu()).length === 3, 'menu uit na gebruik');
        assert.deepEqual(await menu(), oudMenu);
        await tot(() => js("!document.querySelector('[data-inlog-account]')"), 'geen oude tegels');
        await slaap(300);
        assert.deepEqual([meta.inlogVraag, await js("localStorage.getItem('lt_inlog_poging') || localStorage.getItem('lt_inlog_stop')")], [undefined, null]);
        await stand([]);
        // No connection.
        offline = true;
        await js("inlogOpen({ account: 'x', naam: 'b', soort: 'codex' })"); await toont('No connection');
        offline = false;
        // Reading fails while writing works: nothing is written over the rest.
        await klik('[data-inlog=sluit]'); await weg(); await slaap(300); stuk = true;
        await js("inlogOpen({ account: 'x', naam: 'b', soort: 'codex' })"); await toont('No connection');
        assert.deepEqual([meta.schema, !!meta.inlogStand], [2, true]); stuk = false;

        // Pasting the pairing link takes the key along; unpairing forgets it.
        await js("inlogVergeet()"); assert.equal(await js("inlogSleutel()"), null);
        await js(`handleQRResult('index.html?key=${KEY}&bin=proef&provider=firebase#lk=${SLEUTEL}'); window.__oud = true`);
        assert.equal(await js("JSON.parse(localStorage.getItem('lt_sync_client_config')).binId"), 'proef');
        assert.equal(await js("inlogSleutel()"), null, 'not before a yes');
        await cdp('Page.addScriptToEvaluateOnNewDocument', { source: 'window.confirm = () => true;' });
        await tot(() => js(`!window.__oud && typeof inlogSleutel === 'function' && inlogSleutel() === '${SLEUTEL}'`), 'sleutel na herladen');

        const alles = geschreven.join('');
        for (const geheim of [SLEUTEL, 'ABCD-12345', 'openai.com', 'google.com', 'verzonnen/code', 'anna']) assert.ok(!alles.includes(geheim), 'not readable in the database');
        assert.deepEqual(fouten, []);
        console.log('inloggen: all checks passed');
    } finally {
        ws?.close(); edge.kill(); await dicht_; server.closeAllConnections(); server.close();
        await slaap(300); fs.rmSync(profiel, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
}
main().catch(e => { console.error(e); process.exit(1); });
