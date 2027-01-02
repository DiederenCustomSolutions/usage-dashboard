// node meetscripts/test-onboarding.cjs [--net] [--foto=<folder>] [--alleen=<text in the name of a check>] [--zonder=<text>]
// A new device, from the start screen to figures, in the trial (login on and off) and on the website; a new user: test-uitnodigen.cjs. Made-up data,
// headless Edge with its own profile; nothing leaves this pc. --net loads the real fonts and icons for the pictures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { maakWereld } = require('./onboarding-proef.cjs');
const optie = n => process.argv.find(a => a.startsWith(n + '='))?.slice(n.length + 1), foto = optie('--foto'), alleen = optie('--alleen'), zonder = optie('--zonder'), net = process.argv.includes('--net');
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat) { for (let i = 0; i < 240; i++) { let v; try { v = await fn(); } catch { /* the page reloads */ } if (v) return v; await slaap(50); } throw new Error('took too long: ' + wat); }

(async () => {
    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-edge-'));
    const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless', '--no-first-run', '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--hide-scrollbars', '--remote-debugging-pipe', '--user-data-dir=' + profiel,
        ...(net ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']), 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const dichtGegaan = new Promise(r => edge.once('close', r)), wacht = new Map(), fouten = [], vragen = [];
    let volg = 0, rest = '', ja = true;
    edge.stdio[3].on('error', () => {});
    edge.stdio[4].setEncoding('utf8').on('data', d => { const delen = (rest + d).split('\0'); rest = delen.pop(); for (const deel of delen) {
        const m = JSON.parse(deel);
        if (m.id) { wacht.get(m.id)(m); wacht.delete(m.id); }
        else if (m.method === 'Runtime.exceptionThrown') fouten.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
        else if (m.method === 'Page.javascriptDialogOpening') { vragen.push(m.params.message.split('\n')[0]); cdp('Page.handleJavaScriptDialog', { accept: ja }, m.sessionId).catch(() => {}); }
    } });
    const cdp = (method, params = {}, sessionId) => new Promise((r, x) => { const id = ++volg; wacht.set(id, m => (m.error ? x(new Error(method + ' ' + m.error.message)) : r(m.result))); edge.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0'); });
    async function toestel(adres, { telefoon, licht } = {}) {
        const { browserContextId } = await cdp('Target.createBrowserContext'), { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }), doe = (m, p) => cdp(m, p, sessionId);
        await doe('Runtime.enable'); await doe('Page.enable');
        await doe('Emulation.setDeviceMetricsOverride', { width: telefoon ? 390 : 1280, height: telefoon ? 844 : 900, deviceScaleFactor: 1, mobile: !!telefoon });
        if (telefoon) await doe('Emulation.setTouchEmulationEnabled', { enabled: true });
        await doe('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: licht ? 'light' : 'dark' }] });
        await doe('Page.addScriptToEvaluateOnNewDocument', { source: `try { sessionStorage.setItem('ud_v2_in_browser', '1'); } catch {} delete Navigator.prototype.serviceWorker; if (window.MediaDevices) MediaDevices.prototype.getUserMedia = () => Promise.reject(new Error('no')); window.__klem = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { __klem.push(t); } } });` });
        const js = async expression => { const r = await doe('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(expression.slice(0, 140) + ': ' + r.exceptionDetails.exception?.description); return r.result.value; };
        const t = { js, doe, telefoon,
            ga: async a => { await doe('Page.navigate', { url: 'about:blank' }); await doe('Page.navigate', { url: a }); await tot(() => js("document.readyState === 'complete' && typeof initApp === 'function'"), 'load'); },
            klik: s => js(`document.querySelector(${JSON.stringify(s)}).click()`), vul: (s, v) => js(`document.querySelector(${JSON.stringify(s)}).value = ${JSON.stringify(v)}`),
            ziet: s => js(`!!document.querySelector(${JSON.stringify(s)})?.getClientRects().length`), tekst: s => js(`document.querySelector(${JSON.stringify(s)})?.innerText || ''`),
            tegels: n => tot(() => js(`document.querySelectorAll('.mp-card').length >= ${n}`), n + ' tiles'),
            venster: w => tot(async () => (await t.tekst('#inlog-venster')).includes(w), 'login window: ' + w),
            plaatje: async naam => { await slaap(300); assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, naam + ' fits'); if (foto) { await js("document.querySelectorAll('.toast-notification').forEach(e => e.remove())"); await slaap(100); fs.mkdirSync(foto, { recursive: true }); fs.writeFileSync(path.join(foto, `${naam}-${telefoon ? 'telefoon' : 'pc'}.png`), Buffer.from((await doe('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } },
            sluit: () => cdp('Target.disposeBrowserContext', { browserContextId }) };
        await t.ga(adres);
        return t;
    }
    // A device that is paired and has the login key, as an existing user has.
    const bestaand = async (w, basis, o) => { const t = await toestel(basis, o); ja = true; await t.js(`handleQRResult(${JSON.stringify(w.allesIn)})`); await t.tegels(3); await tot(() => t.js('!!inlogSleutel() && inlog.aan'), 'key'); return t; };
    const mis = [], proef = async (naam, fn) => { if ((alleen && !naam.includes(alleen)) || (zonder && naam.includes(zonder))) return; vragen.length = 0; try { await fn(); console.log('ok   ' + naam); } catch (e) { mis.push(naam); console.log('FAIL ' + naam + '\n     ' + String(e.stack).split('\n').slice(0, 12).join('\n     ')); } };
    const [aan, uit] = await Promise.all([{}, { inloggen: false }].map(maakWereld));
    try {
        await proef('trial with login on: only the login message is written, with the version it was read at', async () => {
            const w = aan, rest = m => JSON.stringify({ ...m, inlogVraag: 0 }), t = await bestaand(w, w.v2);
            await t.js('inlogOpen()'); await t.venster('Add user'); await t.vul('#inlog-naam', 'fleur'); await t.klik('[data-inlog=start]'); await tot(() => Object.values(w.wie).some(v => v.naam === 'fleur'), 'start'); await t.klik('[data-inlog=sluit]'); await slaap(500);
            const van = w.geschreven.filter(g => g.van + '/' === w.v2); assert.ok(van.length);
            for (const g of van) assert.deepEqual([g.pad, !!g.versie, rest(g.na) === rest(g.voor)], ['/profiles/proef/meta.json', true, true]);
            for (const geheim of [w.SLEUTEL, 'fleur', 'ABCD-12345']) assert.ok(!JSON.stringify(van.map(g => g.na)).includes(geheim));
            const eerder = w.geschreven.length;
            const r = await t.js("Promise.allSettled([cs2UpdateEnc(isSyncClient(), 'meta', m => ({ ...m, x: 1 })), cs2UpdateEnc(isSyncClient(), 'status', m => m), ...['meta', 'status'].map(s => fetch(FIREBASE_DB_URL + '/profiles/proef/' + s + '.json', { method: 'PUT', body: '{}' })), fetch(FIREBASE_DB_URL + '/profiles/proef/status.json', { method: 'PUT', headers: { 'if-match': 'e' }, body: '{}' }), fetch(FIREBASE_DB_URL + '/profiles/proef/meta.json', { method: 'DELETE', headers: { 'if-match': 'e' } })]).then(r => r.map(x => x.status))");
            assert.deepEqual([r, w.geschreven.length], [Array(6).fill('rejected'), eerder]);
            // The lock itself, past proef.js: what is written with the right version, and differs from one login message.
            await t.js(`window.__schrijf = async (maak, { lees = true, versie, raw } = {}) => {
                const c = isSyncClient(), { obj, etag } = await cs2ReadEnc(c, 'meta'), na = await maak(structuredClone(obj)), body = raw || JSON.stringify({ data: CryptoSync.encrypt(JSON.stringify(na), c.pairingKey) });
                return fetch(cs2Url(c.binId, 'meta'), { method: 'PUT', headers: versie === null ? {} : { 'if-match': versie || etag }, body }).then(r => r.status, e => e.message); };
                window.__id = k => k.repeat(22); window.__bij = (m, id, b) => ({ ...m, inlogVraag: { ...m.inlogVraag, [id]: b } });
                window.__start = { type: 'start', naam: 'gijs', soort: 'codex' }; window.__b = (id, i, r = 'app') => inlogVersleutel(id, r, Date.now(), i); 1`);
            const mag = [`async m => __bij(m, __id('a'), await __b(__id('a'), { type: 'stop' }))`, `async m => __bij(m, __id('a'), await __b(__id('a'), { type: 'code', code: 'abcd' }))`];
            for (const m of mag) assert.equal(await t.js(`__schrijf(${m})`), 200, m);
            const voor = w.geschreven.length, NEE = 'Trial: read only', eerste = `__bij(m, __id('b'), await __b(__id('b'), __start))`;
            for (const [wat, maak, o] of [
                ['something else changed too', `async m => ({ ...${eerste}, x: 1 })`], ['something else gone', `async m => { const { inlogStand, ...r } = ${eerste}; return r; }`], ['nothing new', 'm => m'],
                ['two messages', `async m => __bij(${eerste}, __id('c'), await __b(__id('c'), __start))`], ['another message gone', `async m => ({ ...m, inlogVraag: { [__id('b')]: await __b(__id('b'), __start) } })`],
                ['no id', `async m => __bij(m, 'x', await __b('x', __start))`], ['an extra field', `async m => __bij(m, __id('b'), { ...await __b(__id('b'), __start), x: 1 })`], ['plain text', `m => __bij(m, __id('b'), { n: 1, iv: 'a', d: 'hello' })`],
                ['not a login', `async m => __bij(m, __id('b'), await __b(__id('b'), { type: 'remove' }))`], ['a login with more in it', `async m => __bij(m, __id('b'), await __b(__id('b'), { ...__start, x: 'y' }))`], ['of another kind', `async m => __bij(m, __id('b'), await __b(__id('b'), __start, 'server'))`],
                ['older than what is there', `async m => __bij(m, __id('a'), { ...m.inlogVraag[__id('a')], n: 1 })`], ['no version', `async m => ${eerste}`, '{ versie: null }'], ['a version it never read', `async m => ${eerste}`, "{ versie: 'zelf' }"], ['not our form', 'm => m', `{ raw: '{"data":"AAAA","x":1}' }`], ['no form', 'm => m', `{ raw: 'null' }`], ['unreadable', 'm => m', `{ raw: 'x{' }`], ['unreadable inside', 'm => m', `{ raw: '{"data":"AAAA"}' }`], ['not even text', 'm => m', `{ raw: '{"data":"%%"}' }`]
            ]) assert.equal(await t.js(`__schrijf(${maak}, ${o || '{}'})`), NEE, wat);
            assert.equal(await t.js(`(async () => { const c = isSyncClient(), { obj, etag } = await cs2ReadEnc(c, 'meta'), m = obj, goed = JSON.stringify({ data: CryptoSync.encrypt(JSON.stringify(${eerste}), c.pairingKey) }), o = { method: 'PUT', headers: { 'if-match': etag }, body: goed };
                return (await Promise.allSettled([fetch(new Request(cs2Url(c.binId, 'meta'), o)), fetch(cs2Url('ander', 'meta'), o), fetch(cs2Url(c.binId, 'meta') + '?x=1', o), fetch(cs2Url(c.binId, 'status'), o), fetch(cs2Url(c.binId, 'meta'), { ...o, method: 'PATCH' }), cs2WriteEnc(c, 'meta', { leeg: 1 }, etag)])).map(r => r.status).join(); })()`), Array(6).fill('rejected').join());
            // What was there cannot be read: the same answer.
            assert.equal(await t.js(`(async () => { const echt = CryptoSync.decrypt, { obj: m } = await cs2ReadEnc(isSyncClient(), 'meta'), na = ${eerste}; try { return await __schrijf(() => { CryptoSync.decrypt = () => '<html>'; return na; }); } finally { CryptoSync.decrypt = echt; } })()`), NEE);
            assert.equal(w.geschreven.length, voor, 'nothing got out'); assert.equal(await t.js(`__schrijf(async m => ${eerste})`), 200, 'and the good one still does');
            assert.equal(await t.js("!!document.getElementById('btn-open-add-measuring')"), false); await t.sluit();
        });
        for (const telefoon of [false, true]) await proef(`trial with login off: adding says when, and nothing is written (${telefoon ? 'phone' : 'pc'})`, async () => {
            const w = uit, t = await toestel(w.koppel(w.v2), { telefoon }), BIJ = 'Login starts Tuesday 5 January'; await t.tegels(3);
            await tot(async () => JSON.stringify(await t.js("(e => [e.tagName, e.textContent, e.style.display])(document.getElementById('btn-inlog-nieuw'))")) === JSON.stringify(['P', BIJ, '']), 'says when');
            await t.js('inlogOpen()'); assert.deepEqual([await t.ziet('#inlog-venster'), await t.ziet('#welkom-balk')], [false, false]); await t.sluit();
            assert.deepEqual(w.geschreven.filter(g => g.van + '/' === w.v2), []);
        });
        for (const telefoon of [false, true]) await proef(`new device: one code arranges everything (${telefoon ? 'phone' : 'pc'})`, async () => {
            const w = aan, oud = await bestaand(w, w.v2, { telefoon });
            await oud.klik('[data-tab="tab-settings"]'); await oud.js("window.__qr = []; { const echt = pairingQrSvg; pairingQrSvg = t => { __qr.push(t); return echt(t); }; } document.getElementById('client-pair-phone').open = true");
            await tot(() => oud.ziet('#client-pair-qr svg'), 'code'); await oud.js("document.getElementById('client-pair-phone').scrollIntoView({ block: 'start' })"); await oud.plaatje('a-koppelcode');
            await oud.klik('#btn-copy-pair'); assert.deepEqual([await oud.js('__qr'), await oud.js('__klem')], [[w.allesIn], [w.allesIn]]); assert.ok(w.v2.includes(await oud.tekst('#client-pair-page')));
            await oud.js("document.getElementById('client-pair-phone').open = false"); await tot(async () => !(await oud.js("document.getElementById('client-pair-qr').innerHTML")), 'gone when closed'); await oud.sluit();
            vragen.length = 0; const t = await toestel(w.v2, { telefoon });
            await t.klik('#btn-open-qr-scanner'); await tot(async () => /No camera/.test(await t.tekst('#qr-scanner-msg')), 'no camera'); assert.equal(await t.ziet('.camera-beeld'), false); await t.plaatje('b-geen-camera'); await t.klik('#btn-close-qr-scanner');
            await t.js(`document.getElementById('pairing-input-url').dispatchEvent(Object.assign(new ClipboardEvent('paste', { clipboardData: (d => (d.setData('text/plain', ${JSON.stringify(w.allesIn)}), d))(new DataTransfer()), bubbles: true, cancelable: true })))`);
            await t.tegels(3); await tot(() => t.js('!!inlogSleutel()'), 'key'); assert.deepEqual(vragen, ['Add the login key?']);
            assert.deepEqual([await t.ziet('#welkom-balk'), await t.ziet('#inlog-venster'), await t.ziet('#getting-started-banner')], [false, false, false]); await t.js('scrollTo(0, 0)'); await t.plaatje('c-gekoppeld'); await t.sluit();
        });
        await proef('a device without the login key: its code is a web address', async () => {
            const w = aan, t = await toestel(w.koppel(w.v2)); await t.tegels(3); await tot(() => t.js('inlog.aan'), 'on');
            await t.klik('[data-tab="tab-settings"]'); await t.js("document.getElementById('client-pair-phone').open = true"); await slaap(300);
            await t.klik('#btn-copy-pair'); assert.deepEqual(await t.js('__klem'), [w.koppel(w.v2)]); await t.sluit();
        });
        for (const telefoon of [false, true]) await proef(`a server without access per person: nothing of it in Settings (${telefoon ? 'phone' : 'pc'})`, async () => {
            const g = await bestaand(uit, uit.v2, { telefoon }); await g.klik('[data-tab="tab-settings"]'); assert.equal(await g.ziet('#settings-toegang'), false); assert.doesNotMatch(await g.tekst('#tab-settings'), /invite|\bPeople\b/i);
            await g.js("document.getElementById('client-pair-phone').open = true"); assert.match(await g.tekst('#client-pair-phone'), /Only for your own devices/); await g.sluit();
        });
        await proef('website: start screen, login with a pasted code, sign out', async () => {
            const w = aan, t = await bestaand(w, w.site);
            assert.deepEqual(await t.js("['getting-started-banner', 'btn-open-onboarding-sidebar'].map(id => getComputedStyle(document.getElementById(id)).display)"), ['none', 'none']);
            await t.js('inlogOpen()'); await t.venster('Add user');
            await t.vul('#inlog-naam', 'eva'); await t.js("document.querySelector('[value=antigravity]').checked = true"); await t.klik('[data-inlog=start]');
            const id = await tot(async () => Object.entries(w.wie).find(([, v]) => v.naam === 'eva')?.[0], 'start'); await w.link(id, 'eva', 'antigravity'); await t.venster('Open login page'); await t.vul('#inlog-code', 'verzonnen/code'); await t.klik('[data-inlog=code]');
            await tot(async () => Object.values(await w.vragen()).some(v => v?.type === 'code'), 'code'); await w.antwoord(id, { stap: 'fout', fout: 'code' }); await t.venster('Code not accepted'); await t.klik('[data-inlog=sluit]'); assert.equal(await t.ziet('#welkom-balk'), false);
            await t.js("document.getElementById('btn-logout').click()"); await tot(() => t.ziet('#start-invite'), 'start screen'); assert.match(await t.tekst('.pairing-hint'), /Settings, Pair a phone/);
            await t.vul('#invite-input-url', 'https://voorbeeld.invalid/'); await t.klik('#btn-open-invite'); await tot(async () => /not an invite link/.test(await t.js("[...document.querySelectorAll('.toast-notification')].pop()?.textContent || ''")), 'message'); await t.sluit();
        });
        await proef('no errors in the page', async () => assert.deepEqual(fouten, []));
    } finally {
        await cdp('Browser.close').catch(() => {}); await Promise.race([dichtGegaan, slaap(5000)]); for (const w of [aan, uit]) w.stop();
        fs.rmSync(profiel, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
    if (mis.length) { console.log(`${mis.length} failed`); process.exit(1); }
    console.log('all good');
})().catch(e => { console.error(e); process.exit(1); });
