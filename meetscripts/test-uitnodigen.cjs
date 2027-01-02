// node meetscripts/test-uitnodigen.cjs [--net] [--foto=<folder>] [--alleen=<text in the name of a check>]
// Access per person, from the invite of the admin to a new member who sees only the own group: pc, Android and iPhone view. The
// real server part with made-up data (uitnodig-proef.cjs), headless Edge with empty temporary profiles. --net: real fonts and icons.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { maakWereld } = require('./onboarding-proef.cjs');
const { maakUitnodigWereld } = require('./uitnodig-proef.cjs');
const optie = n => process.argv.find(a => a.startsWith(n + '='))?.slice(n.length + 1), foto = optie('--foto'), alleen = optie('--alleen'), net = process.argv.includes('--net');
const slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat, n = 300) { let mis; for (let i = 0; i < n; i++) { let v; try { v = await fn(); } catch (e) { mis = e; } if (v) return v; await slaap(50); } throw new Error('took too long: ' + wat + (mis ? ' (' + mis.message + ')' : '')); }
const UA = { android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' };

(async () => {
    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'uitnodig-edge-'));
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
    // soort: pc | android | iphone. app: opened from its own icon. browser: the installation is skipped. bij: a page that shares its storage.
    async function toestel(adres, { soort = 'pc', app, browser, licht, bij } = {}) {
        const context = bij ? bij.context : await cdp('Target.createBrowserContext'), { targetId } = await cdp('Target.createTarget', { url: 'about:blank', ...context });
        const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }), doe = (m, p) => cdp(m, p, sessionId), tel = soort !== 'pc';
        await doe('Runtime.enable'); await doe('Page.enable');
        await doe('Emulation.setDeviceMetricsOverride', { width: tel ? 390 : 1280, height: tel ? 844 : 900, deviceScaleFactor: foto ? 2 : 1, mobile: tel });
        if (tel) { await doe('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); await doe('Emulation.setUserAgentOverride', { userAgent: UA[soort] }); }
        await doe('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: licht ? 'light' : 'dark' }] });
        // Never the real clipboard, and no real offer to install.
        await doe('Page.addScriptToEvaluateOnNewDocument', { source: `delete Navigator.prototype.serviceWorker; delete Navigator.prototype.share; addEventListener('beforeinstallprompt', e => { e.preventDefault(); e.stopImmediatePropagation(); }, true);
            if (window.MediaDevices) MediaDevices.prototype.getUserMedia = () => Promise.reject(new Error('no')); window.__klem = ''; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { __klem = t; }, readText: async () => __klem } });
            ${browser ? "try { sessionStorage.setItem('ud_v2_in_browser', '1'); } catch {}" : ''} ${app === 'ios' ? "Object.defineProperty(navigator, 'standalone', { value: true });" : app ? "{ const echt = matchMedia; window.matchMedia = q => (q === '(display-mode: standalone)' ? { matches: true, addEventListener() {} } : echt(q)); }" : ''}` });
        const js = async expression => { const r = await doe('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(expression.slice(0, 140) + ': ' + r.exceptionDetails.exception?.description); return r.result.value; };
        const t = { js, doe, context,
            ga: async a => { await doe('Page.navigate', { url: 'about:blank' }); await doe('Page.navigate', { url: a }); await tot(() => js("document.readyState === 'complete' && typeof initApp === 'function'"), 'load'); },
            klik: async s => { await tot(() => t.ziet(s), 'to click ' + s); await js(`document.querySelector(${JSON.stringify(s)}).click()`); }, ziet: s => js(`!!document.querySelector(${JSON.stringify(s)})?.getClientRects().length`), tekst: s => js(`document.querySelector(${JSON.stringify(s)})?.innerText || ''`),
            vul: (s, v) => js(`document.querySelector(${JSON.stringify(s)}).value = ${JSON.stringify(v)}`), toast: () => js("[...document.querySelectorAll('.toast-notification')].pop()?.textContent.trim()"),
            uitn: w => tot(async () => (await t.tekst('#uitnodiging-venster')).includes(w), 'invite window: ' + w), leden: w => tot(async () => (await t.tekst('#leden-venster')).includes(w), 'window: ' + w),
            knop: async (s, tekst) => { const k = `[...document.querySelectorAll(${JSON.stringify(s + ' button')})].find(b => b.innerText.trim() === ${JSON.stringify(tekst)} && b.getClientRects().length)`; await tot(() => js('!!' + k), 'button ' + tekst); await js(k + '.click()'); },
            lid: async (naam, tekst) => { const k = `[...document.querySelectorAll('#settings-toegang li')].find(l => l.querySelector('strong').innerText === ${JSON.stringify(naam)} && [...l.querySelectorAll('button')].some(b => b.innerText === ${JSON.stringify(tekst)}))`; await tot(() => js('!!' + k), naam + ' ' + tekst); await js(`[...${k}.querySelectorAll('button')].find(b => b.innerText === ${JSON.stringify(tekst)}).click()`); },
            instellingen: async () => { await js(`document.querySelector('[data-tab="tab-settings"]').click()`); await tot(() => t.ziet('#settings-toegang'), 'panel'); },
            binnen: () => tot(() => js("document.querySelectorAll('.mp-card').length > 0 && !!toegang.mij"), 'own figures'),
            plaatje: async (naam, s) => { await js('document.fonts.ready.then(() => 1)'); if (s) await js(`document.querySelector(${JSON.stringify(s)}).scrollIntoView({ block: 'start' })`); await slaap(300); assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, naam + ' fits'); if (foto) { await js("document.querySelectorAll('.toast-notification').forEach(e => e.remove())"); fs.mkdirSync(foto, { recursive: true }); fs.writeFileSync(path.join(foto, naam + '.png'), Buffer.from((await doe('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } },
            sluit: () => cdp('Target.disposeBrowserContext', context) };
        await t.ga(adres);
        return t;
    }
    const mis = [], proef = async (naam, fn) => { if (alleen && !naam.includes(alleen)) return; try { await fn(); console.log('ok   ' + naam); } catch (e) { mis.push(naam); console.log('FAIL ' + naam + '\n     ' + String(e.stack).split('\n').slice(0, 12).join('\n     ')); } };
    const w = await maakUitnodigWereld(), regels = () => JSON.parse(fs.readFileSync(w.f.pad('toegang.json'), 'utf8'));
    // A device that has the key of somebody, as after the first time.
    const met = async (id, o) => { const t = await toestel(w.v2, { browser: true, ...o }); await t.js(`handleQRResult(${JSON.stringify(w.inlogLink(id))})`); await tot(() => t.js('kluisAlleen()'), 'own address'); await t.binnen(); return t; };
    const nodig = async (t, naam, groep = 'samen') => { await t.klik(`[data-leden=uitnodigen][data-id=${groep}]`); await t.vul('#leden-naam', naam); await t.knop('#leden-venster', 'Make link'); await t.leden('Works once, for 24 hours'); await t.knop('#leden-venster', 'Copy link'); return t.js('__klem'); };
    const fris = async link => { const t = await toestel(w.v2, { browser: true }); await t.ga(link); return t; };
    // Nothing of another group, in what is on the page and in what is kept.
    const schoon = async t => { const alles = await t.js("JSON.stringify([document.documentElement.outerHTML, { ...localStorage }, state.cloudProfiles, kluisMeta()])"); assert.doesNotMatch(alles, /geheim|Studio|77\.\d{3}/i); };
    try {
        // Parts can run on their own (--alleen), also at the same time.
        const anna = await met('anna'); await anna.instellingen();
        await proef('admin: the panel, the members, and only on a server that offers it', async () => {
            assert.match(await anna.tekst('#settings-toegang'), /People & devices[\s\S]*Studio[\s\S]*Anna[\s\S]*You[\s\S]*Samen[\s\S]*Bram/); assert.equal(await anna.ziet('#client-pair-phone'), false);
            await anna.plaatje('1-beheer-pc', '#settings-toegang');
            const t = await toestel(w.site); assert.equal(await t.ziet('#settings-toegang'), false);
            await t.js('window.__voor = 1'); await t.js(`handleQRResult('usage-login:#lk=${w.gedeeld}')`); await tot(() => t.js("!window.__voor && document.readyState === 'complete' && kluisAlleen() && document.querySelectorAll('.mp-card').length > 0"), 'shared address');
            await t.js(`document.querySelector('[data-tab="tab-settings"]').click()`); assert.deepEqual([await t.ziet('#settings-toegang'), await t.ziet('#nav-toegang'), await t.ziet('#client-pair-phone'), await t.js("document.querySelectorAll('[data-leden]').length")], [false, false, true, 0]); await t.sluit();
        });
        for (const soort of ['pc', 'android', 'iphone']) await proef(`new member, the whole way: link, install, join, only the own group (${soort})`, async () => {
            const naam = { pc: 'Cleo', android: 'Daan', iphone: 'Evi' }[soort], baas = soort === 'pc' ? anna : await met('anna', { soort, app: soort === 'iphone' ? 'ios' : true });
            if (baas !== anna) { await baas.instellingen(); await baas.plaatje(`1-beheer-${soort}`, '#settings-toegang'); }
            await baas.klik('[data-leden=uitnodigen][data-id=samen]'); await baas.plaatje(`2-uitnodigen-${soort}`); await baas.knop('#leden-venster', 'Make link'); await baas.leden('Fill in a name');
            await baas.vul('#leden-naam', 'a@b.nl'); await baas.knop('#leden-venster', 'Make link'); await baas.leden('Use a name without @'); await baas.knop('#leden-venster', 'Cancel');
            const link = await nodig(baas, naam); assert.ok(link.startsWith(w.v2 + '#join=')); await baas.plaatje(`3-code-${soort}`);
            let t = await toestel(link, { soort }); assert.equal(await t.js('location.hash'), '');
            await tot(() => t.ziet('#wizard'), 'wizard'); assert.equal(await t.ziet('#uitnodiging-venster'), false, 'installing comes first'); await t.plaatje(`4-installeren-${soort}`);
            if (soort === 'iphone') {
                // The installed app has a storage of its own.
                await t.knop('#wizard', 'Copy invite'); const mee = await t.js('__klem'); assert.equal(mee, link); await t.sluit();
                t = await toestel(w.v2, { soort, app: 'ios' }); assert.equal(await t.ziet('#uitnodiging-venster'), false); assert.match(await t.tekst('#login-container'), /New here\?[\s\S]*Paste invite[\s\S]*Add your own device/); await t.plaatje('5-plakken-iphone', '#start-invite');
                await t.vul('#invite-input-url', 'https://voorbeeld.invalid/'); await t.klik('#btn-open-invite'); await tot(async () => /not an invite link/.test(await t.toast()), 'message');
                await t.js(`__klem = ${JSON.stringify(mee)}`); await t.klik('#btn-open-invite');
            } else if (soort === 'android') { const app = await toestel(w.v2, { soort, app: true, bij: t }); t = app; }
            else await t.knop('#wizard', 'Continue in browser');
            await t.uitn('Join Samen'); await t.uitn('Your name: ' + naam); await t.uitn('Members see your account name'); await t.plaatje(`6-meedoen-${soort}`);
            assert.equal(regels().personen.some(p => p.naam === naam), false, 'nothing happens before the button');
            await t.knop('#uitnodiging-venster', 'Join'); await t.binnen(); await schoon(t);
            assert.deepEqual(await t.js('[toegang.mij.ik.naam, toegang.mij.ik.beheerder, toegang.mij.groepen.map(g => g.naam).join()]'), [naam, false, 'Samen']); assert.equal(await t.js("localStorage.getItem('lt_uitnodiging')"), null);
            await baas.leden(naam + ' joined'); await baas.plaatje(`7-beheer-${soort}-erbij`); await baas.knop('#leden-venster', 'Close'); await tot(async () => (await baas.tekst('#settings-toegang')).includes(naam), 'in the list');
            // The own account.
            await tot(async () => /Add your own account[\s\S]*Members see your account name/.test(await t.tekst('#inlog-venster')), 'own account'); assert.equal(await t.ziet('#inlog-naam'), false); await t.plaatje(`8-eigen-account-${soort}`);
            if (soort === 'pc') {
                // Cancelled: the bar leads back, also after the page was closed.
                await t.klik('[data-inlog=sluit]'); await tot(async () => (await t.tekst('#welkom-balk')).includes('Next: add your own account'), 'bar'); await t.ga(w.v2); await tot(() => t.ziet('#inlog-venster'), 'opens again'); await t.klik('[data-inlog=sluit]'); await t.klik('[data-welkom=verder]'); await tot(() => t.ziet('[data-inlog=start]'), 'window again');
                w.f.wie = 'cleo@example.invalid'; await t.klik('[data-inlog=start]'); await tot(async () => (await t.tekst('#inlog-venster')).includes('AAAA-BBBBB'), 'code'); w.f.draai(); await tot(async () => (await t.tekst('#inlog-venster')).includes('Logged in'), 'logged in');
                await t.klik('[data-inlog=sluit]'); await tot(async () => (await t.js("[...document.querySelectorAll('.mp-card')].map(k => k.innerText).join()")).includes(naam), 'own tile'); assert.equal(await t.ziet('#welkom-balk'), false);
            } else { await t.klik('[data-inlog=sluit]'); await t.klik('[data-welkom=klaar]'); }
            await t.js('scrollTo(0, 0)'); await t.plaatje(`9-dashboard-lid-${soort}`);
            await t.instellingen(); assert.match((await t.tekst('#settings-toegang')).replace(/[\uE000-\uF8FF]/g, '').trim(), /^Your devices\s+Add a device\s+Replace my key$/); await schoon(t); await t.plaatje(`10-settings-lid-${soort}`, '#settings-toegang');
            await t.sluit(); if (baas !== anna) await baas.sluit();
        });
        await proef('a link that does not work: used, withdrawn, expired, unknown, not of this server, no connection', async () => {
            const zegt = async (t, tekst, naam) => { await t.uitn(tekst); if (naam) await t.plaatje(`11-${naam}`); };
            // Two devices with the same link open: the first wins.
            let link = await nodig(anna, 'Fay'), a = await fris(link), b = await fris(link); await a.uitn('Join'); await b.uitn('Join'); await a.knop('#uitnodiging-venster', 'Join'); await a.binnen(); await b.knop('#uitnodiging-venster', 'Join'); await zegt(b, 'used', 'gebruikt');
            await b.knop('#uitnodiging-venster', 'Close'); assert.deepEqual([await b.js("localStorage.getItem('lt_uitnodiging')"), await b.js('kluisAlleen()')], [null, false]); await a.sluit();
            await b.ga(link); await zegt(b, 'This link no longer works', 'onbekend'); await b.sluit();
            await anna.knop('#leden-venster', 'Close');
            link = await nodig(anna, 'Gijs'); await anna.knop('#leden-venster', 'Close'); a = await fris(link); await a.uitn('Join'); await anna.lid('Gijs', 'Withdraw'); await tot(async () => !(await anna.tekst('#settings-toegang')).includes('Gijs'), 'withdrawn');
            await a.knop('#uitnodiging-venster', 'Join'); await zegt(a, 'This link was used or withdrawn', 'ingetrokken'); await a.sluit();
            // The same, but after its time.
            link = await nodig(anna, 'Hugo'); await anna.knop('#leden-venster', 'Close'); a = await fris(link); await a.uitn('Join'); await anna.lid('Hugo', 'Withdraw'); await tot(async () => !(await anna.tekst('#settings-toegang')).includes('Hugo'), 'gone'); await a.js("{ const p = JSON.parse(localStorage.lt_uitnodiging); p.tot = 1; localStorage.lt_uitnodiging = JSON.stringify(p); }"); await a.ga(w.v2); await zegt(a, 'This link has expired', 'verlopen'); await a.sluit();
            link = await nodig(anna, 'Iris'); await anna.knop('#leden-venster', 'Close'); a = await fris(link.slice(0, -22) + 'A'.repeat(22)); await zegt(a, 'not from this dashboard'); await a.knop('#uitnodiging-venster', 'Close');
            // No connection, at the start and after the button; the same device then goes on.
            w.uit = true; await a.ga(link); await zegt(a, 'No connection. Try again', 'geen-verbinding'); w.uit = false; await a.knop('#uitnodiging-venster', 'Try again'); await a.uitn('Join'); w.uit = true; await a.knop('#uitnodiging-venster', 'Join'); await zegt(a, 'No connection'); w.uit = false;
            await a.ga(w.v2); await a.binnen(); assert.equal(await a.js('toegang.mij.ik.naam'), 'Iris'); await a.sluit();
        });
        await proef('a page that closes after the button goes on where it was', async () => {
            const link = await nodig(anna, 'Jet'), t = await fris(link); await anna.knop('#leden-venster', 'Close'); await t.uitn('Join');
            await t.js("toegangStuur = () => new Promise(() => {})"); await t.knop('#uitnodiging-venster', 'Join'); await tot(() => t.js("!!JSON.parse(localStorage.lt_uitnodiging).pub"), 'pair'); await t.ga(w.v2); await t.binnen(); assert.equal(await t.js('toegang.mij.ik.naam'), 'Jet'); await t.sluit();
        });
        for (const [stand, uitnodigen] of [['off', false], ['not in the config', undefined]]) await proef(`inviting ${stand}: no block on the start screen, and a link says so`, async () => {
            const link = await nodig(anna, 'Lara'), z = await maakWereld({ inloggen: false, uitnodigen, andereDb: w.db }); await anna.knop('#leden-venster', 'Close'); await anna.lid('Lara', 'Withdraw');
            try {
                const hier = link.replace(w.v2, z.v2), NEE = 'Invites are not available yet', leeg = async t => { await t.uitn(NEE); assert.equal(await t.js("localStorage.getItem('lt_uitnodiging')"), null); await t.knop('#uitnodiging-venster', 'Close'); assert.equal(await t.ziet('#uitnodiging-venster'), false); };
                for (const soort of ['pc', 'iphone']) {
                    const t = await toestel(hier, { soort }); await t.uitn(NEE); if (uitnodigen === false) await t.plaatje(`18-uit-${soort}`); await leeg(t); assert.doesNotMatch(await t.tekst('#wizard'), /invite/i);
                    await t.knop('#wizard', 'Continue in browser'); assert.equal(await t.ziet('#btn-open-qr-scanner'), true); assert.equal(await t.ziet('#start-invite'), false);
                    await t.js(`handleQRResult(${JSON.stringify(hier)})`); await leeg(t); await t.sluit();
                }
            } finally { z.stop(); }
        });
        await proef('a press that comes twice, and a storage that is full: nothing is lost', async () => {
            const link = await nodig(anna, 'Mila'); await anna.knop('#leden-venster', 'Close'); const t = await met('bram'), oud = await t.js('inlogSleutel()');
            await t.js(`handleQRResult(${JSON.stringify(link)})`); await t.uitn('This replaces the access on this device');
            // The last of the three that have to be kept does not fit.
            await t.js("window.__paren = 0; { const echt = toegangPaar; toegangPaar = () => { __paren++; return echt(); }; const zet = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__vol && k === 'lt_kluis_alleen') throw new Error('full'); return zet.call(this, k, v); }; } window.__vol = true; { const k = document.querySelector('[data-uitnodiging=ja]'); k.click(); k.click(); k.click(); }");
            await t.uitn('Could not save. Try again'); assert.deepEqual(await t.js('[__paren, inlogSleutel(), kluisAlleen()]'), [1, oud, true]);
            await t.js('window.__vol = false'); await t.knop('#uitnodiging-venster', 'Try again'); await tot(() => t.js(`typeof toegang !== 'undefined' && toegang.mij?.ik.naam === 'Mila' && inlogSleutel() !== ${JSON.stringify(oud)}`), 'joined after all'); await t.sluit();
        });
        await proef('HTML in the name of a group is text everywhere', async () => {
            const NAAM = '<img src=x onerror="__html=1"><b>Groep</b>', x = await maakUitnodigWereld({ groep: NAAM });
            try {
                const b = await toestel(x.v2, { browser: true }), gewoon = async t => { await slaap(200); assert.deepEqual(await t.js("[typeof window.__html, document.querySelectorAll('img[src=x]').length]"), ['undefined', 0]); };
                await b.js(`handleQRResult(${JSON.stringify(x.inlogLink('anna'))})`); await b.binnen(); await b.instellingen(); assert.ok((await b.tekst('#settings-toegang')).includes(NAAM)); await gewoon(b);
                await b.js('renderPsmProfileList()'); assert.ok((await b.js("document.getElementById('psm-profile-list').textContent")).includes(NAAM)); await gewoon(b);
                await b.js('inlogOpen()'); await tot(async () => (await b.tekst('#inlog-venster')).includes(NAAM), 'group choice'); await gewoon(b); await b.klik('[data-inlog=sluit]');
                await b.klik('[data-leden=uitnodigen][data-id=samen]'); await b.leden('Invite to ' + NAAM); await gewoon(b); await b.vul('#leden-naam', 'Noor'); await b.knop('#leden-venster', 'Make link'); await b.leden('Works once'); await b.knop('#leden-venster', 'Copy link');
                const t = await toestel(x.v2, { browser: true }); await t.ga(await b.js('__klem')); await t.uitn('Join ' + NAAM); await gewoon(t); await t.knop('#uitnodiging-venster', 'Join'); await t.binnen(); await gewoon(t); await t.sluit(); await b.sluit();
            } finally { await x.stop(); }
        });
        await proef('own extra device: a code that works once; a new own key ends the other devices', async () => {
            const bram = await met('bram'); await bram.instellingen(); await bram.klik('[data-leden=toestel]'); await bram.leden('Works once, for 10 minutes'); await bram.plaatje('12-eigen-toestel'); await bram.knop('#leden-venster', 'Copy link');
            const link = await bram.js('__klem'), twee = await toestel(w.v2, { soort: 'iphone', app: 'ios' });
            await twee.js(`handleQRResult(${JSON.stringify(link)})`); await twee.uitn('Add this device'); await twee.plaatje('13-toestel-erbij-iphone'); await twee.knop('#uitnodiging-venster', 'Add'); await twee.binnen(); await bram.leden('Device added'); await bram.knop('#leden-venster', 'Close');
            assert.deepEqual(await twee.js('[toegang.mij.ik.naam, inlogSleutel() === ' + JSON.stringify(w.f.sleutel('bram')) + ']'), ['Bram', true]);
            const oud = w.f.sleutel('bram'); await bram.js('window.__voor = 1'); await bram.klik('[data-leden=eigen-sleutel]'); await bram.leden('Open invites expire'); await bram.plaatje('14-eigen-sleutel'); await bram.knop('#leden-venster', 'Replace');
            await tot(() => w.f.sleutel('bram') !== oud, 'replaced'); await tot(() => bram.js(`inlogSleutel() === ${JSON.stringify(w.f.sleutel('bram'))} && !window.__voor && document.readyState === 'complete' && typeof initApp === 'function'`), 'the new key is here'); await bram.binnen(); await schoon(bram);
            await tot(() => twee.ziet('#start-weg'), 'the other device is out'); assert.equal(await twee.js("kluisAlleen() || !!inlogSleutel() || Object.keys(localStorage).some(k => k.startsWith('lt_kluis'))"), false); await twee.plaatje('15-toegang-weg-iphone'); await twee.sluit(); await bram.sluit();
        });
        await proef('admin: a new key for somebody, then removing', async () => {
            const bram = await met('bram'); await anna.lid('Bram', 'New key'); await anna.leden('Open invites expire'); await anna.plaatje('16-nieuwe-sleutel'); await anna.knop('#leden-venster', 'New key'); await anna.leden('Works once, for 24 hours'); await anna.knop('#leden-venster', 'Copy link'); const link = await anna.js('__klem');
            await tot(() => bram.ziet('#start-weg'), 'old device out'); await bram.ga(link); await bram.uitn('Add this device'); await bram.knop('#uitnodiging-venster', 'Add'); await bram.binnen(); assert.equal(await bram.ziet('#start-weg'), false); await anna.leden('Bram has a new key'); await anna.knop('#leden-venster', 'Close');
            await anna.lid('Bram', 'Remove'); await anna.leden('This cannot be undone'); await anna.plaatje('17-verwijderen'); await anna.knop('#leden-venster', 'Cancel'); assert.ok(regels().personen.some(p => p.id === 'bram'));
            await anna.lid('Bram', 'Remove'); await anna.knop('#leden-venster', 'Remove'); await tot(async () => !(await anna.tekst('#settings-toegang')).includes('Bram'), 'gone'); assert.ok(!regels().personen.some(p => p.id === 'bram'));
            await tot(() => bram.ziet('#start-weg'), 'removed device'); assert.equal(await bram.js("JSON.stringify({ ...localStorage }).includes('pid-')"), false); await bram.sluit();
        });
        await proef('the admin replaces the own key and keeps everything; open invites are gone', async () => {
            await nodig(anna, 'Kees'); await anna.knop('#leden-venster', 'Close'); const oud = w.f.sleutel('anna'); await anna.js('window.__voor = 1'); await anna.klik('[data-leden=eigen-sleutel]'); await anna.knop('#leden-venster', 'Replace');
            await tot(() => anna.js(`!window.__voor && inlogSleutel() !== ${JSON.stringify(oud)} && document.readyState === 'complete' && typeof initApp === 'function'`), 'new key'); await anna.binnen(); assert.deepEqual(await anna.js('[toegang.mij.ik.beheerder, toegang.mij.uitnodigingen.length]'), [true, 0]);
        });
        await proef('the lock of the trial: an own address is open, the shared one and the old one are not', async () => {
            const r = await anna.js(`(async () => { const stuur = async (sleutel, tak, inhoud, extra = '?print=silent') => { const d = await kluisDeur(sleutel), t = tak.split('/')[1]; return fetch(d.url(tak) + extra, { method: 'PUT', body: JSON.stringify(await d.sluit(tak, t, Date.now(), inhoud)) }).then(r => r.ok, e => e.message); };
                return [await stuur(inlogSleutel(), 'verzoek/toestel-0009', { toestel: { label: 'x' } }), await stuur(inlogSleutel(), 'server/meta', {}), await stuur(inlogSleutel(), 'verzoek/toestel-0009', {}, ''), await stuur('${w.gedeeld}', 'verzoek/toestel-0009', {}), await stuur(toegangWillekeur(32), 'verzoek/toestel-0009', { pub: 'x' }), await fetch(FIREBASE_DB_URL + '/profiles/oud/meta.json', { method: 'PUT', body: '{}' }).catch(e => e.message)]; })()`);
            assert.deepEqual(r, [true, ...Array(5).fill('Trial: read only')]);
        });
        await proef('no errors in the page', async () => assert.deepEqual(fouten, []));
    } finally {
        await cdp('Browser.close').catch(() => {}); await Promise.race([dicht, slaap(5000)]); await w.stop();
        fs.rmSync(profiel, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
    if (mis.length) { console.log(`${mis.length} failed`); process.exit(1); }
    console.log('all good'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
