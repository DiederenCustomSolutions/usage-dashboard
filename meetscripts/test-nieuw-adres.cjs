// node meetscripts/test-nieuw-adres.cjs [folder for screenshots]
// Moving over to the new, encrypted address (lib/kluis.js) in headless Edge, against a made-up database with the real
// server side (agent-api/doorgeven.mjs) on it. Made-up keys and figures; nothing leaves this pc.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const repo = path.join(__dirname, '..'), foto = process.argv[2], VORIGE = 'f047c86';      // 0.49.0
const KEY = 'LT-PROEF1', SLEUTEL = randomBytes(32).toString('base64url'), LINK = `usage-login:#lk=${SLEUTEL}`;
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat, keer = 240) { for (let i = 0; i < keer; i++) { const v = await fn(); if (v) return v; await slaap(50); } throw new Error('duurt te lang: ' + wat); }
const xor = b => { const k = Buffer.from(KEY); return b.map((x, i) => x ^ k[i % k.length]); };
const dicht = o => ({ data: xor(Buffer.from(JSON.stringify(o))).toString('base64') });
const los = d => JSON.parse(xor(Buffer.from(d.data, 'base64')).toString());
const stap = tekst => process.env.STAPPEN && console.log(tekst);

async function main() {
    const { createDoorgever } = await import('../agent-api/doorgeven.mjs'), { createKluis } = await import('../agent-api/kluis.mjs');
    const { versleutel, ontsleutel, nieuwId } = await import('../agent-api/inlog-geheim.mjs');
    const kluis = createKluis(SLEUTEL), nu = Date.now(), uur = 3600e3, map = fs.mkdtempSync(path.join(os.tmpdir(), 'nieuw-adres-app-'));
    const cijfers = (a, op = Date.now()) => ({ lastSynced: op, pctRemaining: a, pctRemaining5h: a, pctRemainingWeekly: a, resetSessionAbsoluteTs: nu + 2 * uur, reset5hAbsoluteTs: nu + 2 * uur, resetWeeklyAbsoluteTs: nu + 60 * uur });

    // The database: a tree with streams, as Firebase. gevraagd: every request the browser made.
    let boom = {}, storing = false, schil = true, oudeApp = false, nr = 0;
    const stromen = new Set(), gevraagd = [];
    const lees = pad => pad.split('/').filter(Boolean).reduce((n, k) => n?.[k], boom) ?? null;
    const zet = (pad, waarde) => {
        const p = pad.split('/').filter(Boolean), laatste = p.pop();
        let n = boom; for (const k of p) n = n[k] ??= {};
        if (waarde === null) delete n[laatste]; else n[laatste] = waarde;
        nr++;
        for (const s of stromen) if (`${pad}/`.startsWith(`${s.pad}/`)) s.stuur(pad.slice(s.pad.length) || '/', waarde); else if (s.pad.startsWith(`${pad}/`)) s.stuur('/', lees(s.pad));
    };
    const oud = (tak, x) => zet(`profiles/proef/${tak}`, dicht(x)), oudMeta = () => los(lees('profiles/proef/meta'));
    const opOud = () => gevraagd.filter(g => g.pad.startsWith('profiles/proef')), opNieuw = () => gevraagd.filter(g => g.pad.startsWith(`profiles/${kluis.adres}`));
    const van0490 = naam => execFileSync('git', ['show', `${VORIGE}:${naam}`], { cwd: repo, maxBuffer: 1e8, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const soorten = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', json: 'application/json' };
    const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        if (u.pathname.startsWith('/profiles/')) {
            const pad = decodeURIComponent(u.pathname.slice(1).replace(/\.json$/, '')), browser = /Mozilla/.test(req.headers['user-agent'] || '');
            if (browser) gevraagd.push({ methode: req.method, pad, stroom: /event-stream/.test(req.headers.accept || '') });
            if (storing && browser) return req.socket.destroy();
            if (/event-stream/.test(req.headers.accept || '')) {
                res.writeHead(200, { 'content-type': 'text/event-stream' });
                const s = { pad, res, browser, stuur: (p, data) => res.write(`event: put\ndata: ${JSON.stringify({ path: p, data })}\n\n`) };
                stromen.add(s); req.on('close', () => stromen.delete(s));
                return s.stuur('/', lees(pad));
            }
            if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json', etag: 'e' + nr }); return res.end(JSON.stringify(lees(pad))); }
            let b = ''; req.on('data', c => (b += c)).on('end', () => {
                if (req.headers['if-match'] && req.headers['if-match'] !== 'e' + nr) { res.writeHead(412); return res.end('{}'); }
                zet(pad, JSON.parse(b)); res.writeHead(u.searchParams.has('print') ? 204 : 200); res.end(u.searchParams.has('print') ? undefined : '{}');
            });
            return;
        }
        if (!schil) return req.socket.destroy();
        const naam = path.posix.normalize(u.pathname).slice(1) || 'index.html', bestand = path.join(repo, naam);
        let inhoud;
        try { inhoud = oudeApp ? van0490(naam) : fs.readFileSync(bestand); } catch { res.writeHead(404); return res.end(); }
        if (naam === 'app.js') inhoud = inhoud.toString().replace(/(FIREBASE_DB_URL = )"[^"]+"/, `$1"http://127.0.0.1:${server.address().port}"`);
        res.writeHead(200, { 'content-type': soorten[path.extname(naam).slice(1)] || 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(inhoud);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const wortel = `http://127.0.0.1:${server.address().port}`, basis = `${wortel}/index.html`, oudeLink = `${basis}?key=${KEY}&bin=proef&provider=firebase`;
    const leegOud = (meta = {}) => { oud('meta', { schema: 2, dashboardConfig: { labels: { 'pid-a|claude': 'Eigen naam' }, blocks: {}, providersOff: {}, updatedAt: 5 }, ...meta }); oud('status/pid-a', { label: 'Voorbeeld A', lastSeen: nu, syncStatus: { claude: cijfers(70) } }); oud('status/pid-b', { label: 'Voorbeeld B', lastSeen: nu, syncStatus: { chatgpt: cijfers(40) } }); };

    // The real server side on made-up Chromes.
    const stand = { 'pid-a': { label: 'Voorbeeld A', lastSeen: nu, syncStatus: { claude: cijfers(70) } }, 'pid-b': { label: 'Voorbeeld B', lastSeen: nu, syncStatus: { chatgpt: cijfers(40) } } };
    const ververst = [];
    let meld = () => {}, doorgever = null;
    const lezer = { pids: () => Object.keys(stand), standen: () => structuredClone(stand), straks: async () => {}, lees: async () => {}, bijStand: fn => { meld = fn; },
        archief: async pid => ({ logs: [{ id: `${pid}-1`, timestamp: nu - 1000, provider: 'claude', model: 'x', type: 'message', title: 'proef' }], threads: [] }) };
    const meet = (pid, dienst, a) => { stand[pid].syncStatus[dienst] = cijfers(a); stand[pid].lastSeen = Date.now(); meld(); };
    const begin = () => { doorgever = createDoorgever({ sleutel: SLEUTEL, dbUrl: wortel, bestand: path.join(map, 'kluis.json'), lezer, vraagVerversing: at => { ververst.push(at); } }); doorgever.start({ oudeStatus: `${wortel}/profiles/proef/status.json` }); };
    const open = tak => { const b = lees(`profiles/${kluis.adres}/${tak}`); return b && kluis.open(tak, 'server', b); };
    const verzoeken = () => Object.entries(lees(`profiles/${kluis.adres}/verzoek`) || {}).map(([id, b]) => kluis.open(`verzoek/${id}`, id, b));

    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'nieuw-adres-edge-'));
    const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless', '--no-first-run', '--disable-gpu', '--disable-extensions', '--disable-sync',
        '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profiel, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
    const dicht_ = new Promise(r => edge.once('close', r)), sockets = [], regels = [], fouten = [];
    try {
        const [poort, pad] = await tot(() => { try { const d = fs.readFileSync(path.join(profiel, 'DevToolsActivePort'), 'utf8').split('\n'); return d[1] && d; } catch { return null; } }, 'Edge');
        const verbind = async url => {
            const ws = new WebSocket(url); sockets.push(ws);
            await new Promise(r => ws.addEventListener('open', r, { once: true }));
            let volg = 0; const wacht = new Map();
            ws.addEventListener('message', e => {
                const m = JSON.parse(e.data);
                if (m.id) { wacht.get(m.id)(m); wacht.delete(m.id); }
                else if (m.method === 'Runtime.exceptionThrown') fouten.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
                else if (m.method === 'Runtime.consoleAPICalled') regels.push(m.params.args.map(a => a.description || JSON.stringify(a.value)).join(' '));
            });
            return (method, params = {}) => new Promise((r, x) => { const id = ++volg; wacht.set(id, m => (m.error ? x(new Error(method + ' ' + m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
        };
        const heel = await verbind(`ws://127.0.0.1:${poort}${pad.trim()}`);
        // toestel: a browser context, so its own storage. sw: with the service worker.
        const toestel = async () => (await heel('Target.createBrowserContext')).browserContextId;
        async function tab(browserContextId, { sw = false, klok = 0 } = {}) {
            const { targetId } = await heel('Target.createTarget', { url: 'about:blank', browserContextId }), cdp = await verbind(`ws://127.0.0.1:${poort}/devtools/page/${targetId}`);
            await cdp('Runtime.enable'); await cdp('Page.enable');
            await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `${sw ? '' : 'delete Navigator.prototype.serviceWorker;'} window.__vragen = []; window.__ja = true; window.confirm = v => { __vragen.push(v); return __ja; }; window.alert = () => {};
                ${klok ? `{ const echt = Date.now; Date.now = () => echt() + ${klok}; }` : ''}
                document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '#refresh-status-bar, .toast-notification { display: none !important; }'; document.head.append(s); });` });
            await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
            const js = async expression => { const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(expression.slice(0, 200) + ': ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
            const t = { cdp, js, sluit: () => heel('Target.closeTarget', { targetId }), klik: s => js(`document.querySelector(${JSON.stringify(s)}).click()`),
                wacht: (code, wat = code) => tot(() => js(code).catch(() => false), wat),
                laad: async url => { await cdp('Page.navigate', { url: 'about:blank' }); await cdp('Page.navigate', { url }); await t.wacht("document.readyState === 'complete' && typeof initApp === 'function'", 'laden'); },
                plak: tekst => js(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(tekst)}); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`),
                ziet: (pid, dienst) => js(`state.cloudProfiles?.[${JSON.stringify(pid)}]?.syncStatus?.${dienst}?.pctRemaining`),
                alleen: "!!localStorage.getItem('lt_kluis_alleen') && kluis.vers && !!state.cloudProfiles?.['pid-a']" };
            // The clipboard of this pc is never touched.
            await cdp('Page.addScriptToEvaluateOnNewDocument', { source: "try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {}, readText: async () => '' } }); } catch {}" });
            return t;
        }
        async function leg(t, naam, id) {
            if (!foto) return;
            for (const [wat, width, height] of [['telefoon', 390, 844], ['pc', 1280, 800]]) for (const thema of ['dark', 'light']) {
                await t.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: wat === 'telefoon' });
                await t.js(`document.documentElement.dataset.theme='${thema}'; document.getElementById('${id}').scrollIntoView({ block: 'center' })`);
                await slaap(350);
                assert.ok(await t.js(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })()`), `${naam} past op ${wat}`);
                fs.writeFileSync(path.join(foto, `${naam}-${wat}-${thema === 'dark' ? 'donker' : 'licht'}.png`), Buffer.from((await t.cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
            }
            await t.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        }

        stap('off: the same requests as 0.49.0, also on a device with the login key');
        const beeld = [];
        for (const vorige of [true, false]) {
            oudeApp = vorige; boom = {}; leegOud(); gevraagd.length = 0;
            const t = await tab(await toestel());
            await t.laad(oudeLink); await t.wacht("!!state.cloudProfiles?.['pid-a']");
            await t.js(`localStorage.setItem('lt_inlog_sleutel', '${SLEUTEL}'); localStorage.setItem('lt_pwa_device_name', 'x')`);
            await slaap(4000);                            // the notice of this device comes after 3 s
            await t.js("removeBlockFromView('pid-b', 'chatgpt')"); await slaap(500);
            beeld.push({ vragen: gevraagd.map(g => `${g.methode} ${g.stroom ? 'stream ' : ''}${g.pad}`).sort(), meta: Object.keys(oudMeta()).sort(), blocks: oudMeta().dashboardConfig.blocks, tekst: await t.js("document.getElementById('multi-profile-grid').innerText").then(s => s.replace(/Measured [^\n]+/g, 'Measured')), balk: await t.js("!document.getElementById('kluis-balk') || document.getElementById('kluis-balk').hidden") });
            await t.sluit();
        }
        const uniek = l => [...new Set(l)];
        assert.deepEqual({ ...beeld[1], vragen: uniek(beeld[1].vragen) }, { ...beeld[0], vragen: uniek(beeld[0].vragen) });
        assert.ok(Math.abs(beeld[1].vragen.length - beeld[0].vragen.length) <= 3, 'about as many requests');
        assert.equal(opNieuw().length, 0);

        stap('the sign without the server at the new address: looks once, stays');
        boom = {}; leegOud({ nieuwAdres: true }); gevraagd.length = 0;
        const een = await toestel(), a = await tab(een);
        await a.laad(oudeLink); await a.wacht("!!state.cloudProfiles?.['pid-a']");
        assert.equal(opNieuw().length, 0, 'not without a key');
        assert.equal(await a.js("document.getElementById('inlog-koppel').hidden"), false, 'the field for the login link is there');
        await a.js('__ja = false'); await a.plak(LINK); await a.wacht('__vragen.length === 1');
        assert.equal(await a.js('inlogSleutel()'), null, 'no is no');
        await a.js('__ja = true; __vragen = []'); await a.plak(LINK); await a.wacht(`inlogSleutel() === '${SLEUTEL}'`);
        await tot(() => opNieuw().length === 1, 'kijkt'); await slaap(400);
        oud('status/pid-a', { label: 'Voorbeeld A', lastSeen: nu, syncStatus: { claude: cijfers(69) } }); await a.wacht("state.cloudProfiles['pid-a'].syncStatus.claude.pctRemaining === 69");
        assert.deepEqual([opNieuw().length, await a.js("localStorage.getItem('lt_kluis_alleen')")], [1, null]);

        stap('moves over by itself; a second tab goes along; the settings only after a yes');
        const a2 = await tab(een); await a2.laad(basis); await a2.wacht("!!state.cloudProfiles?.['pid-a']");
        begin(); await tot(() => open('server/meta') && open('server/status/pid-a'), 'server');
        await a.laad(basis); await a.wacht(a.alleen, 'over'); await a2.wacht(a2.alleen, 'tweede tab over');
        await slaap(600);                                 // what was on its way
        gevraagd.length = 0;
        assert.deepEqual(await a.js("[localStorage.getItem('lt_sync_client_config'), CookieStorage.get('lt_sync_client_config'), CookieStorage.get('lt_kluis_alleen')]"), [null, null, 1]);
        await a.wacht("!document.getElementById('kluis-balk').hidden", 'aanbod');
        await tot(() => Object.keys(open('server/meta').clients || {}).length === 1, 'toestel bekend');
        assert.equal(await a.js("state.dashboardConfig.labels['pid-a|claude']"), 'Eigen naam', 'its own settings stay meanwhile');
        await a.js("addBlockToView('pid-a', 'gemini')"); await slaap(400);
        assert.ok(open('server/meta').dashboardConfig === undefined && verzoeken().every(v => !v.instellingen && !v.labels && !v.clients), 'nothing sent unasked');
        await leg(a, '1-instellingen', 'kluis-balk');
        await a.klik('[data-kluis=neem]');
        await tot(() => open('server/meta').dashboardConfig?.labels['pid-a|claude'] === 'Eigen naam', 'instellingen');
        assert.equal(open('server/meta').dashboardConfig.blocks['pid-a|gemini'], 'added', 'with what was changed meanwhile');
        assert.ok(open('server/meta').dashboardConfig.updatedAt > nu);
        await a.wacht("document.getElementById('kluis-balk').hidden && !localStorage.getItem('lt_kluis_instellingen')"); await a2.wacht("document.getElementById('kluis-balk').hidden", 'ook in de tweede tab weg');
        await leg(a, '3-alles-goed', 'multi-profile-grid');

        stap('figures come from the new address; false ones at the old one do not show');
        meet('pid-a', 'claude', 61); await a.wacht("state.cloudProfiles['pid-a'].syncStatus.claude.pctRemaining === 61");
        oud('status/pid-a', { label: 'nep', lastSeen: Date.now(), syncStatus: { claude: cijfers(1) } }); oud('meta', { schema: 2, dashboardConfig: { labels: { 'pid-a|claude': 'nep' }, updatedAt: 9e15 } });
        await slaap(500);
        assert.deepEqual([await a.ziet('pid-a', 'claude'), await a.js("state.dashboardConfig.labels['pid-a|claude']")], [61, 'Eigen naam']);

        stap('the button asks the Chromes; the tile of a device goes with a request');
        const keer = ververst.length;
        await a.wacht('!remoteRefreshInFlight'); await a.klik('#btn-sync-all'); await tot(() => ververst.length > keer, 'knop');
        meet('pid-a', 'claude', 60); meet('pid-b', 'chatgpt', 39); await a.wacht('fastPollIntervalId === null', 'klaar');

        stap('the history only when it comes into view');
        const b0 = await tab(een); await b0.laad(basis); await b0.wacht(b0.alleen);
        await b0.klik('[data-tab=tab-analytics]'); await b0.wacht('state.userLogs.length === 2', 'historie');
        await b0.sluit();

        stap('lower numbers and a database that was put back');
        const kopie = structuredClone(lees(`profiles/${kluis.adres}`));
        meet('pid-a', 'claude', 55); await a.wacht("state.cloudProfiles['pid-a'].syncStatus.claude.pctRemaining === 55"); await a2.wacht("state.cloudProfiles['pid-a'].syncStatus.claude.pctRemaining === 55");
        doorgever.close(); await slaap(100);
        zet(`profiles/${kluis.adres}/server`, structuredClone(kopie.server)); await slaap(400);
        assert.deepEqual([await a.ziet('pid-a', 'claude'), await a2.ziet('pid-a', 'claude')], [55, 55]);
        await a.laad(basis); await a.wacht("state.cloudProfiles?.['pid-a']", 'laatste goede');
        await slaap(600); assert.equal(await a.ziet('pid-a', 'claude'), 55, 'also after a reload');
        zet(`profiles/${kluis.adres}/server/status/pid-a`, { ...kopie.server.status['pid-a'], n: Date.now() + 1e6 }); await slaap(300);
        assert.equal(await a.ziet('pid-a', 'claude'), 55, 'an altered message does not count');
        begin(); await tot(() => open('server/status/pid-a')?.syncStatus.claude.pctRemaining === 55, 'server hersteld'); await a.wacht('kluis.vers', 'weer bij');

        stap('a second screen: no question, and it takes the settings of the server');
        const b = await tab(await toestel());
        await b.laad(oudeLink); await b.js(`localStorage.setItem('lt_inlog_sleutel', '${SLEUTEL}')`);
        oud('meta', { schema: 2, nieuwAdres: true, dashboardConfig: { labels: { 'pid-a|claude': 'nep' }, updatedAt: 9e15 } });
        await b.wacht(b.alleen, 'tweede scherm over'); gevraagd.length = 0;
        await slaap(1000);
        assert.deepEqual([await b.js("document.getElementById('kluis-balk').hidden"), await b.js("state.dashboardConfig.labels['pid-a|claude']"), open('server/meta').dashboardConfig.labels['pid-a|claude']], [true, 'Eigen naam', 'Eigen naam']);
        await b.js("removeBlockFromView('pid-b', 'chatgpt')"); await a.wacht("state.dashboardConfig.blocks['pid-b|chatgpt'] === 'hidden'", 'andere scherm ziet het');
        await tot(() => Object.keys(open('server/meta').clients).length === 2, 'twee toestellen');

        stap('S1: an old or put back message of a server that is off moves nobody; its answer does');
        doorgever.close(); await slaap(100);
        const f = await tab(await toestel()), vraagVan = async () => { const wie = await f.js("localStorage.getItem('lt_pwa_device_id')"); return wie && lees(`profiles/${kluis.adres}/verzoek/${wie}`); };
        await f.laad(oudeLink); await f.wacht("!!state.cloudProfiles?.['pid-a']"); await f.js(`localStorage.setItem('lt_inlog_sleutel', '${SLEUTEL}')`);
        oud('meta', { schema: 2, nieuwAdres: true });
        await tot(vraagVan, 'eenmalige vraag'); const eerst = (await vraagVan()).n;
        const goedeServer = structuredClone(lees(`profiles/${kluis.adres}/server`));
        zet(`profiles/${kluis.adres}/server`, structuredClone(kopie.server)); await slaap(300); zet(`profiles/${kluis.adres}/server`, goedeServer); await slaap(700);
        oud('status/pid-a', { label: 'Voorbeeld A', lastSeen: nu, syncStatus: { claude: cijfers(68) } }); await f.wacht("state.cloudProfiles['pid-a'].syncStatus.claude.pctRemaining === 68", 'oude adres werkt nog');
        assert.deepEqual(await f.js("[localStorage.getItem('lt_kluis_alleen'), !!localStorage.getItem('lt_sync_client_config'), !!isSyncClient()]"), [null, true, true]);
        assert.equal((await vraagVan()).n, eerst, 'asked once');
        begin(); await f.wacht(f.alleen, 'over na antwoord'); await f.sluit();
        oud('status/pid-a', { label: 'nep', lastSeen: nu, syncStatus: { claude: cijfers(1) } });
        await a.wacht('kluis.vers', 'a weer bij'); await b.wacht('kluis.vers', 'b weer bij'); gevraagd.length = 0;

        stap('a login through the new address');
        const id = nieuwId();
        await doorgever.kanaal.update(m => { m.inlogStand = { id, n: 1 }; });
        const inlogStand = { id, ...await versleutel(SLEUTEL, id, 'stand', Date.now(), { logins: [] }) };
        await doorgever.kanaal.update(m => { m.inlogStand = inlogStand; });
        await b.wacht('inlog.standOp > 0'); await b.js("inlogOpen({ account: 'x', naam: 'b', soort: 'codex' })");
        const vraag = await tot(async () => Object.entries((await doorgever.kanaal.readMeta()).meta.inlogVraag || {})[0], 'inlogverzoek');
        assert.equal((await ontsleutel(SLEUTEL, vraag[0], 'app', vraag[1])).type, 'start');
        const antwoord = await versleutel(SLEUTEL, vraag[0], 'server', Date.now(), { stap: 'inloggen', link: 'https://auth.openai.com/voorbeeld', code: 'ABCD-12345', plakken: false, tot: Date.now() + 9e5 });
        await doorgever.kanaal.update(m => { m.inlogAntwoord = { [vraag[0]]: { at: Date.now(), ...antwoord } }; });
        await b.wacht("document.getElementById('inlog-venster')?.innerText.includes('ABCD-12345')", 'code'); await b.klik('[data-inlog=sluit]');
        await tot(async () => { const v = (await doorgever.kanaal.readMeta()).meta.inlogVraag?.[vraag[0]]; return v && (await ontsleutel(SLEUTEL, vraag[0], 'app', v)).type === 'stop'; }, 'stop');
        await b.sluit();

        stap('nothing goes to the old address: old link, cookie, errors, no key');
        await a.js(`localStorage.setItem('lt_sync_client_config', '{"pairingKey":"${KEY}","binId":"proef","provider":"firebase","enabled":true}'); CookieStorage.set('lt_sync_client_config', { pairingKey: '${KEY}', binId: 'proef', provider: 'firebase', enabled: true })`);
        await a.laad(oudeLink); await a.wacht(a.alleen);
        assert.deepEqual([await a.js('location.search'), await a.js("localStorage.getItem('lt_sync_client_config')"), await a.js("CookieStorage.get('lt_sync_client_config')")], ['', null, null]);
        await a.js(`handleQRResult('${oudeLink}')`); await slaap(300); assert.ok(await a.js(a.alleen));
        await a.js("localStorage.clear()"); await a.js(`localStorage.setItem('lt_inlog_sleutel', '${SLEUTEL}')`);       // a phone that emptied its storage but not the cookie
        await a.laad(basis); await a.wacht(a.alleen);
        storing = true; for (const s of stromen) if (s.browser) s.res.destroy();
        await a.laad(basis); await a.wacht("!!state.cloudProfiles?.['pid-a']", 'laatste cijfers zonder verbinding'); await a.js('loadCloudUserData(true); refreshAll(true)'); await slaap(3500);
        storing = false; await a.js("dispatchEvent(new Event('online'))"); await a.wacht('kluis.vers', 'verbinding terug');
        await a2.sluit(); await a.js("localStorage.removeItem('lt_inlog_sleutel')"); await a.laad(oudeLink);
        await slaap(300); const stil = gevraagd.length;
        await a.js('loadCloudUserData(true); refreshAll(true); publishPwaPresence(true); renderSyncDevices(); restartPwaCloudStream("x")'); await slaap(3800);
        assert.equal(gevraagd.length, stil, 'no key: no request at all');
        assert.equal(await a.js("document.getElementById('kluis-balk').innerText.includes('Paste the login link')"), true);
        assert.equal(await a.js("document.getElementById('log-feed-list').offsetParent"), null, 'no empty cards below it');
        await leg(a, '2-sleutel-weg', 'kluis-balk');
        await a.js('__ja = false; __vragen = []'); await a.plak(`usage-login:?key=${KEY}&bin=proef&provider=firebase#lk=${SLEUTEL}`); await a.wacht('__vragen.length === 1'); assert.equal(await a.js('inlogSleutel()'), null);
        await a.plak(`usage-login:#lk=${randomBytes(32).toString('base64url')}`); await slaap(500); assert.equal(await a.js('__vragen.length'), 1, 'a wrong key is not even asked about');
        await a.js("__ja = true; const v = document.getElementById('kluis-plak'); v.value = " + JSON.stringify(LINK) + "; v.dispatchEvent(new Event('input', { bubbles: true }))");
        await a.wacht(a.alleen, 'sleutel terug');
        assert.deepEqual(opOud(), [], 'not one request to the old address since the move');

        stap('Add a phone: no old pairing in the codes; the second one is enough for a new device');
        await a.klik('[data-tab=tab-settings]'); await a.js("window.__qr = []; const echt = pairingQrSvg; pairingQrSvg = t => { __qr.push(t); return echt(t); }; document.getElementById('client-pair-phone').open = true"); await a.wacht('__qr.length === 2');
        const codes = await a.js('__qr');
        assert.ok(/\/index\.html$/.test(codes[0]) && codes[1] === LINK && !codes.join().includes(KEY));
        await leg(a, '4-telefoon-toevoegen', 'client-pair-phone');
        const c = await tab(await toestel()); await c.laad(basis); await c.js('inlogSleutel()');
        await c.js(`handleQRResult(${JSON.stringify(LINK)})`); await c.wacht(c.alleen, 'nieuw toestel');
        assert.deepEqual(opOud(), []);
        stap('Unpair takes everything away');
        await c.js('document.getElementById("btn-logout").click()'); await c.wacht("!kluisAlleen() && typeof initApp === 'function' && !isSyncClient()");
        assert.deepEqual(await c.js("Object.keys(localStorage).filter(k => /kluis|sleutel|sync_client/.test(k))"), []);

        stap('a clock that is ahead');
        const d = await tab(await toestel(), { klok: 20 * 60000 }); await d.laad(basis); await d.js(`handleQRResult(${JSON.stringify(LINK)})`); await d.wacht(d.alleen);
        await d.wacht("Math.abs(Number(localStorage.getItem('lt_kluis_klok')) + 20 * 60000) < 10000", 'klok');
        await d.js("state.dashboardConfig.labels['pid-b|chatgpt'] = 'Van later'; persistDashboardConfig()"); await tot(() => open('server/meta').dashboardConfig.labels['pid-b|chatgpt'] === 'Van later', 'instelling ondanks klok');
        assert.ok(Math.abs(open('server/meta').dashboardConfig.updatedAt - Date.now()) < 60000);

        stap('0.49.0 from its service worker on a device that moved over');
        oudeApp = true;
        const e = await tab(await toestel(), { sw: true }); await e.laad(basis); await e.js('navigator.serviceWorker.ready.then(() => 1)'); await slaap(500);
        await e.js(`localStorage.setItem('lt_kluis_alleen', '1'); localStorage.setItem('lt_inlog_sleutel', '${SLEUTEL}')`);
        schil = false; gevraagd.length = 0;
        await e.laad(basis); assert.equal(await e.js('APP_VERSION'), '0.49.0', 'from the cache'); await slaap(3800);
        assert.deepEqual(gevraagd, []);
        // The worker of the last part could not look for its own update: that was the point.
        fouten.splice(0, Infinity, ...fouten.filter(f => !f.includes('Failed to update a ServiceWorker')));
        oudeApp = false; schil = true;

        const alles = regels.join('\n');
        for (const geheim of [SLEUTEL, kluis.adres, 'profiles/', `:${server.address().port}/profiles`]) assert.ok(!alles.includes(geheim), 'not in the console');
        assert.deepEqual(fouten, []);
        console.log('nieuw adres: all checks passed');
    } finally {
        doorgever?.close(); sockets.forEach(s => s.close()); edge.kill(); await dicht_; server.closeAllConnections(); server.close();
        await slaap(300); for (const m of [profiel, map]) fs.rmSync(m, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
}
main().catch(e => { console.error(e); process.exit(1); });
