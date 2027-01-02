// node meetscripts/test-wizard.cjs [--net] [--foto=<folder>] [--alleen=<text in the name of a check>]
// The installation wizard of the trial: which device gets which steps, the install button, and the whole way from only the web
// address to a paired app. Made-up data, headless Edge with an empty profile of its own; nothing leaves this pc.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { maakWereld } = require('./onboarding-proef.cjs');
const optie = n => process.argv.find(a => a.startsWith(n + '='))?.slice(n.length + 1), foto = optie('--foto'), alleen = optie('--alleen'), net = process.argv.includes('--net');
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat) { for (let i = 0; i < 240; i++) { let v; try { v = await fn(); } catch { /* the page reloads */ } if (v) return v; await slaap(50); } throw new Error('took too long: ' + wat); }

const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ', CHROME = 'Chrome/143.0.0.0', IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ', DROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) ', MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) ';
const UA = { chrome: `${WIN}${CHROME} Safari/537.36`, edge: `${WIN}${CHROME} Safari/537.36 Edg/143.0.0.0`, firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0', opera: `${WIN}${CHROME} Safari/537.36 OPR/127.0.0.0`,
    android: `${DROID}${CHROME} Mobile Safari/537.36`, samsung: `${DROID}SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`, droidFirefox: 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0', droidWebview: `Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/X; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 ${CHROME} Mobile Safari/537.36`, droidFacebook: `${DROID}Version/4.0 ${CHROME} Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/500.0;]`,
    safari: `${IOS}Version/18.5 Mobile/15E148 Safari/604.1`, iosChrome: `${IOS}CriOS/143.0.0.0 Mobile/15E148 Safari/604.1`, iosEdge: `${IOS}Version/18.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/604.1`, iosWebview: `${IOS}Mobile/15E148`, iosInstagram: `${IOS}Mobile/15E148 Instagram 400.0`, iosGoogle: `${IOS}GSA/400.0 Mobile/15E148 Safari/604.1`, macSafari: `${MAC}Version/18.5 Safari/605.1.15` };
const IPHONE = 'Tap Share. Not there? Tap ••• first|Choose Add to Home Screen, then Add|Open Usage 2 from your home screen', ANDROID = 'Open the Chrome menu|Choose Install and create shortcut, then Install|Open Usage 2 from your home screen', PC = 'Click this icon in the address bar|Choose Install';

(async () => {
    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-edge-'));
    const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless', '--no-first-run', '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--hide-scrollbars', '--remote-debugging-pipe', '--user-data-dir=' + profiel,
        ...(net ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']), 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const dicht = new Promise(r => edge.once('close', r)), wacht = new Map(), fouten = [];
    let volg = 0, rest = '';
    edge.stdio[3].on('error', () => {});
    edge.stdio[4].setEncoding('utf8').on('data', d => { const delen = (rest + d).split('\0'); rest = delen.pop(); for (const deel of delen) {
        const m = JSON.parse(deel);
        if (m.id) { wacht.get(m.id)(m); wacht.delete(m.id); }
        else if (m.method === 'Runtime.exceptionThrown') fouten.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
        else if (m.method === 'Page.javascriptDialogOpening') cdp('Page.handleJavaScriptDialog', { accept: true }, m.sessionId).catch(() => {});
    } });
    const cdp = (method, params = {}, sessionId) => new Promise((r, x) => { const id = ++volg; wacht.set(id, m => (m.error ? x(new Error(method + ' ' + m.error.message)) : r(m.result))); edge.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0'); });
    // app: opened from its own icon. eigen: the profile itself instead of a private window.
    async function toestel(adres, ua, { telefoon, ipad, app, licht, eigen } = {}) {
        const context = eigen ? {} : await cdp('Target.createBrowserContext'), { targetId } = await cdp('Target.createTarget', { url: 'about:blank', ...context });
        const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }), doe = (m, p) => cdp(m, p, sessionId);
        await doe('Runtime.enable'); await doe('Page.enable');
        const [b, h] = telefoon ? [390, 844] : ipad ? [820, 1180] : [1280, 900];
        await doe('Emulation.setDeviceMetricsOverride', { width: b, height: h, deviceScaleFactor: foto ? 2 : 1, mobile: !!(telefoon || ipad) });
        if (telefoon || ipad) await doe('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        if (ua) await doe('Emulation.setUserAgentOverride', { userAgent: ua });
        await doe('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: licht ? 'light' : 'dark' }] });
        // The real offer of a browser to install needs a person; this one answers what the check says. And never the real clipboard.
        await doe('Page.addScriptToEvaluateOnNewDocument', { source: `if (window.MediaDevices) MediaDevices.prototype.getUserMedia = () => Promise.reject(new Error('no')); window.__klem = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { if (window.__dicht) throw new Error('no'); __klem.push(t); } } });
            ${app === 'ios' ? "Object.defineProperty(navigator, 'standalone', { value: true });" : app ? "{ const echt = matchMedia; window.matchMedia = q => (q === '(display-mode: standalone)' ? { matches: true, addEventListener() {} } : echt(q)); }" : ''}
            window.__bied = antwoord => { const e = new Event('beforeinstallprompt', { cancelable: true }); window.__gevraagd = 0; e.prompt = async () => { __gevraagd++; if (antwoord === 'fout') throw new Error('no'); }; e.userChoice = Promise.resolve({ outcome: antwoord }); dispatchEvent(e); return e.defaultPrevented; };` });
        const js = async expression => { const r = await doe('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(expression.slice(0, 140) + ': ' + r.exceptionDetails.exception?.description); return r.result.value; };
        const t = { js, doe,
            ga: async a => { await doe('Page.navigate', { url: 'about:blank' }); await doe('Page.navigate', { url: a }); await tot(() => js("document.readyState === 'complete' && typeof initApp === 'function' && (document.body.classList.contains('koppelscherm') || document.body.classList.contains('dashboard-view'))"), 'load'); },
            klik: s => js(`document.querySelector(${JSON.stringify(s)}).click()`), ziet: s => js(`!!document.querySelector(${JSON.stringify(s)})?.getClientRects().length`), tekst: s => js(`document.querySelector(${JSON.stringify(s)})?.innerText || ''`),
            stappen: () => js("[...document.querySelectorAll('#wizard li')].filter(l => l.getClientRects().length).map(l => l.innerText.trim()).join('|')"), toast: () => js("[...document.querySelectorAll('.toast-notification')].pop()?.textContent.trim()"),
            koppel: async tekst => { await js(`document.getElementById('pairing-input-url').value = ${JSON.stringify(tekst)}`); await t.klik('#btn-submit-pairing-url'); await tot(() => js("document.querySelectorAll('.mp-card').length >= 3"), 'tiles'); },
            plaatje: async naam => { await js("document.fonts.ready.then(() => 1)"); await slaap(300); assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, naam + ' fits'); if (foto) { await js("document.querySelectorAll('.toast-notification').forEach(e => e.remove())"); fs.mkdirSync(foto, { recursive: true }); fs.writeFileSync(path.join(foto, naam + '.png'), Buffer.from((await doe('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } },
            sluit: () => (eigen ? cdp('Target.closeTarget', { targetId }) : cdp('Target.disposeBrowserContext', context)) };
        await t.ga(adres);
        return t;
    }
    const mis = [], proef = async (naam, fn) => { if (alleen && !naam.includes(alleen)) return; try { await fn(); console.log('ok   ' + naam); } catch (e) { mis.push(naam); console.log('FAIL ' + naam + '\n     ' + String(e.stack).split('\n').slice(0, 12).join('\n     ')); } };
    const w = await maakWereld({ inloggen: false });
    try {
        await proef('device: every browser gets what it can do', async () => {
            const t = await toestel(w.v2, UA.chrome), wat = (ua, punten = 0) => t.js(`(d => [d.soort, d.ander].join(' '))(v2Toestel({ userAgent: ${JSON.stringify(ua)}, maxTouchPoints: ${punten} }))`);
            for (const [naam, uit, punten] of [['chrome', 'pc '], ['edge', 'pc '], ['firefox', 'pc Chrome or Edge'], ['opera', 'pc Chrome or Edge'], ['chrome', 'pc ', 10], ['android', 'android '], ['samsung', 'android Chrome'], ['droidFirefox', 'android Chrome'], ['droidWebview', 'android Chrome'], ['droidFacebook', 'android Chrome'],
                ['safari', 'ios '], ['iosChrome', 'ios Safari'], ['iosEdge', 'ios Safari'], ['iosWebview', 'ios Safari'], ['iosInstagram', 'ios Safari'], ['iosGoogle', 'ios Safari'], ['macSafari', 'pc Chrome or Edge'], ['macSafari', 'ios ', 5]]) assert.equal(await wat(UA[naam], punten), uit, naam);
            await t.sluit();
        });
        for (const [naam, ua, o, stappen] of [['pc', UA.chrome, {}, PC], ['pc-edge', UA.edge, { licht: true }, PC], ['android', UA.android, { telefoon: true }, ANDROID], ['iphone', UA.safari, { telefoon: true }, IPHONE], ['iphone-licht', UA.safari, { telefoon: true, licht: true }, IPHONE], ['ipad', UA.macSafari, { ipad: true }, IPHONE]])
            await proef(`steps: only those of this device, and Continue in browser (${naam})`, async () => {
                const t = await toestel(w.v2, ua, o);
                assert.equal(await t.stappen(), stappen); assert.deepEqual([await t.ziet('#mobile-pairing-section'), await t.ziet('[data-wizard=installeer]'), await t.ziet('#username')], [false, false, false]);
                for (const regel of (await t.tekst('#wizard')).split('\n')) assert.ok(regel.split(/\s+/).length <= 8, regel);
                assert.equal(await t.js("[...document.querySelectorAll('#wizard li')].every(l => l.querySelector('svg, img').getBoundingClientRect().width >= 20)"), true, 'pictures');
                await t.plaatje(`1-installeren-${naam}`);
                await t.klik('[data-wizard=hier]'); assert.deepEqual([await t.ziet('#wizard'), await t.ziet('#btn-open-qr-scanner')], [false, true]);
                await t.ga(w.v2); assert.deepEqual([await t.ziet('#wizard'), await t.ziet('#btn-open-qr-scanner')], [false, true], 'remembered'); await t.sluit();
            });
        for (const [naam, ua, o] of [['firefox', UA.firefox, {}], ['iphone-chrome', UA.iosChrome, { telefoon: true }], ['android-in-app', UA.droidFacebook, { telefoon: true }]]) await proef(`another browser: says which one, and copies the address (${naam})`, async () => {
            const t = await toestel(w.v2 + '?x=1#y', ua, o), welke = { firefox: 'Chrome or Edge', 'iphone-chrome': 'Safari', 'android-in-app': 'Chrome' }[naam];
            assert.ok((await t.tekst('#wizard')).includes('Open this page in ' + welke)); assert.deepEqual([await t.stappen(), await t.ziet('[data-wizard=installeer]')], ['', false]); await t.plaatje(`1-andere-browser-${naam}`);
            await t.klik('[data-wizard=kopieer]'); await tot(async () => await t.toast() === 'Link copied.', 'copied'); assert.deepEqual(await t.js('__klem'), [w.v2]);
            await t.js('window.__dicht = 1'); await t.klik('[data-wizard=kopieer]'); await tot(async () => /selected address/.test(await t.toast()), 'selected'); assert.equal(await t.js('getSelection().toString().trim()'), w.v2.slice(0, -1)); await t.sluit();
        });
        await proef('offer: the button asks once; no, or a prompt that fails, gives the steps', async () => {
            for (const [ua, o, antwoord, na] of [[UA.chrome, {}, 'dismissed', PC], [UA.android, { telefoon: true }, 'dismissed', ANDROID], [UA.edge, {}, 'fout', PC]]) {
                const t = await toestel(w.v2, ua, o); assert.equal(await t.js(`__bied('${antwoord}')`), true); assert.deepEqual([await t.stappen(), await t.tekst('[data-wizard=installeer]')], ['', 'Install app']);
                if (antwoord === 'dismissed') await t.plaatje(`2-installatieknop-${o.telefoon ? 'android' : 'pc'}`);
                await t.klik('[data-wizard=installeer]'); await tot(async () => await t.stappen() === na, 'steps'); assert.equal(await t.js('__gevraagd'), 1); await t.sluit();
            }
        });
        await proef('offer: caught before the app loads, and it also helps in a browser we do not know', async () => {
            const t = await toestel(w.v2, UA.samsung, { telefoon: true });
            await t.doe('Page.addScriptToEvaluateOnNewDocument', { source: "new MutationObserver((l, o) => { if (document.querySelector('script[src^=\"lib/\"]') && !window.__vroeg) { window.__vroeg = typeof initApp; o.disconnect(); __bied('accepted'); } }).observe(document, { childList: true, subtree: true });" });
            await t.ga(w.v2); assert.equal(await t.js('__vroeg'), 'undefined'); assert.equal(await t.ziet('[data-wizard=installeer]'), true); await t.sluit();
        });
        await proef('offer: after a yes it says to open the app, and a new offer starts again', async () => {
            for (const [ua, o, tekst] of [[UA.chrome, {}, 'Open the Usage 2 app to continue'], [UA.android, { telefoon: true }, 'Open Usage 2 from your home screen']]) {
                const t = await toestel(w.v2, ua, o); await t.js("__bied('accepted')"); await t.klik('[data-wizard=installeer]'); await tot(async () => (await t.tekst('#wizard')).includes(tekst), 'open the app'); await t.js("dispatchEvent(new Event('appinstalled'))");
                await t.plaatje(`3-geinstalleerd-${o.telefoon ? 'android' : 'pc'}`); await t.ga(w.v2); assert.ok((await t.tekst('#wizard')).includes(tekst)); assert.equal(await t.ziet('[data-wizard=hier]'), true);
                await t.js("__bied('accepted')"); assert.equal(await t.ziet('[data-wizard=installeer]'), true, 'removed from the device'); await t.sluit();
            }
        });
        await proef('installed or paired: no wizard', async () => {
            for (const [ua, o] of [[UA.safari, { telefoon: true, app: 'ios' }], [UA.android, { telefoon: true, app: 'pwa' }], [UA.chrome, { app: 'pwa' }]]) { const t = await toestel(w.v2, ua, o); assert.deepEqual([await t.ziet('#wizard'), await t.ziet('#btn-open-qr-scanner')], [false, true]); await t.sluit(); }
            const t = await toestel(w.koppel(w.v2), UA.chrome); await tot(() => t.ziet('.mp-card'), 'tiles'); await t.js("__bied('accepted')"); assert.deepEqual([await t.ziet('#wizard'), await t.ziet('#wizard-telefoon')], [false, false]); await t.sluit();
        });
        await proef('whole way: an iPhone pairs in the installed app, not in Safari', async () => {
            const s = await toestel(w.v2, UA.safari, { telefoon: true }); assert.equal(await s.ziet('#btn-open-qr-scanner'), false); assert.equal(await s.js('localStorage.length'), 0); await s.sluit();
            // The installed app: a storage of its own, so empty.
            const t = await toestel(w.v2, UA.safari, { telefoon: true, app: 'ios' }); await t.plaatje('4-koppelen-iphone'); await t.koppel(w.allesIn); assert.equal(await t.ziet('#wizard-telefoon'), false); await t.js('scrollTo(0, 0)'); await t.plaatje('5-gekoppeld-iphone');
            await t.ga(w.v2); await tot(() => t.ziet('.mp-card'), 'still paired'); assert.equal(await t.ziet('#wizard'), false); await t.sluit();
        });
        await proef('pairing link: on an iPhone installing still comes first, elsewhere it pairs at once', async () => {
            const los = t => t.js("[location.search, isSyncClient(), JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes('LT-PROEF1')]"), link = w.koppel(w.v2);
            for (const [ua, o] of [[UA.safari, { telefoon: true }], [UA.macSafari, { ipad: true }]]) {
                const t = await toestel(link, ua, o); assert.equal(await t.stappen(), IPHONE); assert.deepEqual(await los(t), ['', null, false], 'kept nowhere');
                await t.klik('[data-wizard=hier]'); await tot(() => t.ziet('.mp-card'), 'paired after all'); assert.equal(await t.js('location.search'), '');
                await t.ga(link); await tot(() => t.ziet('.mp-card'), 'paired already'); await t.sluit();
            }
            const c = await toestel(link, UA.iosChrome, { telefoon: true }); await c.klik('[data-wizard=kopieer]'); await tot(async () => (await c.js('__klem')).length, 'copied'); assert.deepEqual(await c.js('__klem'), [w.v2 + 'index.html'], 'no key'); await c.sluit();
            for (const [ua, o] of [[UA.android, { telefoon: true }], [UA.chrome, {}], [UA.safari, { telefoon: true, app: 'ios' }]]) { const t = await toestel(link, ua, o); await tot(() => t.ziet('.mp-card'), 'paired at once'); assert.equal(await t.ziet('#wizard'), false); await t.sluit(); }
            // A browser with a local profile has no wizard, so the link may not wait there.
            const p = await toestel(w.v2, UA.safari, { telefoon: true }); await p.js(`localStorage.setItem('lt_users', '{"anna":{"passHash":"x","logs":[{"id":1,"provider":"claude","tokens":5,"timestamp":1}]}}')`); await p.ga(link); await tot(() => p.ziet('.mp-card'), 'paired with a local profile'); await p.sluit();
        });
        await proef('whole way: an Android phone installs, pairs and sees figures', async () => {
            const t = await toestel(w.v2, UA.android, { telefoon: true }); await t.js("__bied('accepted')"); await t.klik('[data-wizard=installeer]'); await tot(async () => /home screen/.test(await t.tekst('#wizard')), 'installed');
            await t.doe('Page.addScriptToEvaluateOnNewDocument', { source: "{ const echt = matchMedia; window.matchMedia = q => (q === '(display-mode: standalone)' ? { matches: true, addEventListener() {} } : echt(q)); }" });
            await t.ga(w.v2); assert.equal(await t.ziet('#wizard'), false); await t.plaatje('4-koppelen-android'); await t.koppel(w.allesIn); assert.equal(await t.ziet('#wizard-telefoon'), false); await t.js('scrollTo(0, 0)'); await t.plaatje('5-gekoppeld-android'); await t.sluit();
        });
        await proef('whole way: a pc in an empty profile, installable, pairs and adds a phone', async () => {
            const t = await toestel(w.v2, null, { eigen: true });
            assert.deepEqual((await t.doe('Page.getInstallabilityErrors')).installabilityErrors, []);
            const m = await t.doe('Page.getAppManifest'); assert.deepEqual(m.errors, []); assert.equal(JSON.parse(m.data).name, 'Usage Dashboard 2'); await tot(() => t.ziet('[data-wizard=installeer]'), 'the real offer of the browser'); /* not clicked: that would install it on this pc */
            await t.klik('[data-wizard=hier]'); await t.plaatje('4-koppelen-pc'); await t.koppel(w.allesIn); await tot(() => t.ziet('#wizard-telefoon'), 'phone'); await t.js('scrollTo(0, 0)'); await t.plaatje('5-telefoon-toevoegen-pc');
            await t.ga(w.v2); await tot(() => t.ziet('#wizard-telefoon'), 'still offered'); await t.klik('[data-wizard=telefoon]'); await tot(() => t.ziet('#client-pair-qr svg'), 'code'); assert.equal(await t.ziet('#wizard-telefoon'), false); assert.equal(await t.tekst('#client-pair-page'), w.v2.slice(0, -1), 'an address that opens when typed'); await t.plaatje('6-code-voor-telefoon-pc');
            await t.ga(w.v2); await tot(() => t.ziet('.mp-card'), 'tiles'); assert.equal(await t.ziet('#wizard-telefoon'), false); await t.sluit();
            const s = await toestel(w.v2, UA.chrome); await s.klik('[data-wizard=hier]'); await s.koppel(w.allesIn); await tot(() => s.ziet('#wizard-telefoon'), 'phone'); await s.klik('[data-wizard=klaar]'); assert.equal(await s.ziet('#wizard-telefoon'), false);
            await s.ga(w.v2); await tot(() => s.ziet('.mp-card'), 'tiles'); assert.equal(await s.ziet('#wizard-telefoon'), false, 'skipped'); await s.sluit();
        });
        await proef('website: no wizard, its own icon and name', async () => {
            const t = await toestel(w.site, UA.chrome); assert.deepEqual([await t.ziet('#btn-open-qr-scanner'), await t.js("!!document.getElementById('wizard')"), await t.js("document.querySelector('[rel=apple-touch-icon]').getAttribute('href').startsWith('assets/')")], [true, false, true]); await t.sluit();
        });
        await proef('nothing written, no errors in the page', async () => assert.deepEqual([w.geschreven.filter(g => g.van + '/' === w.v2), fouten], [[], []]));
    } finally {
        await cdp('Browser.close').catch(() => {}); await Promise.race([dicht, slaap(5000)]); w.stop();
        fs.rmSync(profiel, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
    if (mis.length) { console.log(`${mis.length} failed`); process.exit(1); }
    console.log('all good');
})().catch(e => { console.error(e); process.exit(1); });
