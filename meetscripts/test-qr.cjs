// node meetscripts/test-qr.cjs [folder to keep the pictures in]
// Scanning in a browser without its own code reader (Safari on iPhone): lib/jsQR-1.4.0.js reads photos and camera pictures.
// The pictures are real JPEG and PNG files: the code of the app, straight, tilted, dim and small. Made-up key; nothing leaves this pc.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const repo = path.join(__dirname, '..'), slaap = ms => new Promise(r => setTimeout(r, ms));
async function tot(fn, wat) { for (let i = 0; i < 120; i++) { let v; try { v = await fn(); } catch { /* the page is reloading */ } if (v) return v; await slaap(50); } throw new Error('took too long: ' + wat); }
const SLEUTEL = 'Qr0-'.repeat(10) + 'Qr0', TEKST = `usage-login:?key=LT-PROEF1&bin=proef&provider=firebase#lk=${SLEUTEL}`, LINK = 'https://voorbeeld.invalid/index.html?key=LT-PROEF1&bin=proef&provider=firebase';
const soorten = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png' };
let gevraagd = [];
const server = http.createServer((req, res) => {
    const bestand = path.join(repo, path.normalize(new URL(req.url, 'http://x').pathname));
    gevraagd.push(path.basename(bestand));
    if (!bestand.startsWith(repo) || !fs.existsSync(bestand) || !fs.statSync(bestand).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': soorten[path.extname(bestand).slice(1)] || 'application/octet-stream' });
    res.end(fs.readFileSync(bestand));
});

async function browser(extra, werk) {
    const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-test-'));
    const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless', '--no-first-run', '--disable-gpu', '--disable-sync', '--disable-background-networking', '--remote-debugging-pipe',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + profiel, ...extra, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const klaar = new Promise(r => edge.once('close', r)), wacht = new Map();
    let volg = 0, rest = '';
    edge.stdio[3].on('error', () => {});
    edge.stdio[4].setEncoding('utf8').on('data', d => { const delen = (rest + d).split('\0'); rest = delen.pop(); for (const deel of delen) { const m = JSON.parse(deel); if (m.id) { wacht.get(m.id)(m); wacht.delete(m.id); } } });
    const cdp = (method, params = {}, sessionId) => new Promise((r, x) => { const id = ++volg; wacht.set(id, m => (m.error ? x(new Error(method + ' ' + m.error.message)) : r(m.result))); edge.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0'); });
    try {
        await werk(async vooraf => {
            const { browserContextId } = await cdp('Target.createBrowserContext'), { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId, width: 900, height: 700 });
            const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }), doe = (m, p) => cdp(m, p, sessionId);
            await doe('Page.enable'); await doe('DOM.enable');
            await cdp('Browser.grantPermissions', { permissions: ['videoCapture'], browserContextId });
            await doe('Page.addScriptToEvaluateOnNewDocument', { source: `delete Navigator.prototype.serviceWorker; window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); ${vooraf}` });
            const js = async expression => { const r = await doe('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
            await doe('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html` });
            await tot(() => js("document.readyState === 'complete' && typeof initApp === 'function'"), 'load');
            return { js, doe, dicht: () => cdp('Target.disposeBrowserContext', { browserContextId }) };
        });
    } finally { edge.kill(); await klaar; await slaap(200); fs.rmSync(profiel, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

async function main() {
    // The file is the published one, unchanged.
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(repo, 'lib', 'jsQR-1.4.0.js'), 'latin1').replace(/\r\n/g, '\n'), 'latin1').digest('hex'), SOM);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const map = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'qr-beeld-'));
    fs.mkdirSync(map, { recursive: true });
    const zonder = 'delete window.BarcodeDetector;';
    try {
        await browser([], async pagina => {
            // Pictures like a phone makes them of a screen.
            const p = await pagina(zonder), foto = async (naam, html, format = 'jpeg', width = 640, height = 480, schaal = 1) => {
                await p.js(`document.body.innerHTML = ${JSON.stringify(`<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;gap:40px;background:#cfd3da">${html}</div>`)}.replace(/QR\\((.*?)\\)/g, (_, t) => '<div style="background:#fff;padding:16px;line-height:0">' + pairingQrSvg(t) + '</div>')`);
                const { data } = await p.doe('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 70 } : {}), clip: { x: 0, y: 0, width, height, scale: schaal } });
                fs.writeFileSync(path.join(map, naam), Buffer.from(data, 'base64'));
            };
            await p.doe('Emulation.setDeviceMetricsOverride', { width: 640, height: 480, deviceScaleFactor: 1, mobile: false });
            const vak = (stijl, tekst = TEKST) => `<div style="${stijl}">QR(${tekst})</div>`;
            await foto('recht.png', vak('transform:scale(2)'), 'png');
            await foto('scheef.jpg', vak('transform:perspective(700px) rotateY(24deg) rotateX(12deg) rotate(17deg) scale(2.2);filter:brightness(.6) contrast(.8) blur(.5px)'));
            await foto('groot.jpg', vak('transform:rotate(180deg) scale(1.1)'), 'jpeg', 640, 480, 6);        // as large as a phone photo
            for (const draai of [0, 17, 45]) await foto(`hoek-${draai}.jpg`, vak(`transform:perspective(700px) rotateY(18deg) rotateX(9deg) rotate(${draai}deg) scale(2.4);filter:brightness(.6) contrast(.8) blur(.5px)`), 'jpeg', 640, 480, 2);
            await foto('twee.jpg', `${vak('transform:scale(1.4);margin:30px', LINK)}${vak('transform:scale(1.4);margin:30px')}`);
            await foto('link.jpg', vak('transform:scale(2)', LINK));
            await foto('leeg.jpg', '<b>geen code</b>');
        });
        fs.copyFileSync(path.join(map, 'scheef.jpg'), path.join(map, 'camera.mjpeg'));
        await browser(['--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + path.join(map, 'camera.mjpeg')], async pagina => {
            const gevonden = p => tot(() => p.js(`localStorage.getItem('lt_sync_client_config')?.includes('LT-PROEF1') && sessionStorage.getItem('lt_inlog_nieuw') === '${SLEUTEL}'`), 'code read').catch(async e => { throw new Error(e.message + ': ' + await p.js("document.getElementById('qr-scanner-msg').textContent")); });
            const kies = async (p, naam) => { const { root } = await p.doe('DOM.getDocument'), { nodeId } = await p.doe('DOM.querySelector', { nodeId: root.nodeId, selector: '#qr-file-input' }); await p.doe('DOM.setFileInputFiles', { nodeId, files: [path.join(map, naam)] }); };
            const melding = p => p.js("document.getElementById('qr-scanner-msg').textContent");
            const gekoppeld = `localStorage.setItem('lt_sync_client_config', JSON.stringify({ pairingKey: 'LT-PROEF1', binId: 'proef', provider: 'firebase', enabled: true }));`;
            const geenCamera = "MediaDevices.prototype.getUserMedia = () => Promise.reject(new Error('no'));";
            const proef = async (naam, vooraf, fn) => { gevraagd = []; const p = await pagina(vooraf); await fn(p); assert.deepEqual(await p.js('window.__csp'), [], naam); await p.dicht(); console.log('ok   ' + naam); };

            await proef('nothing extra is loaded until someone scans', zonder, async () => assert.ok(!gevraagd.some(f => /jsQR/.test(f))));
            await proef('camera', zonder, async p => { await p.js("document.getElementById('btn-open-qr-scanner').click()"); await gevonden(p); assert.ok(gevraagd.includes('jsQR-1.4.0.js')); });
            for (const naam of ['recht.png', 'scheef.jpg', 'groot.jpg', ...[0, 17, 45].map(d => `hoek-${d}.jpg`)]) await proef('photo ' + naam, zonder + geenCamera, async p => {
                await p.js("document.getElementById('btn-open-qr-scanner').click()"); await tot(() => p.js("document.getElementById('qr-file-fallback').style.display === 'block'"), 'photo button');
                await kies(p, naam); await gevonden(p);
            });
            // Both codes in one picture: the login code, or at least never a wrong result.
            await proef('photo with both codes', zonder + geenCamera + gekoppeld, async p => { await p.js('openQRScanner()'); await kies(p, 'twee.jpg'); console.log('     both: ' + await tot(async () => (await p.js("sessionStorage.getItem('lt_inlog_nieuw')")) ? 'login code' : /Scan the other|No QR/.test(await melding(p)) && await melding(p), 'result')); });
            await proef('photo without a code', zonder + geenCamera, async p => { await p.js('openQRScanner()'); await kies(p, 'leeg.jpg'); await tot(async () => /No QR code/.test(await melding(p)), 'message'); });
            // On a paired phone the first code of "Add a phone" is of no use: the scanner stays open.
            await proef('paired: the pairing code points to the other one', zonder + geenCamera + gekoppeld, async p => {
                await p.js('openQRScanner()'); await kies(p, 'link.jpg'); await tot(async () => await melding(p) === 'Scan the other code', 'message');
                assert.equal(await p.js("document.getElementById('qr-scanner-modal').style.display"), 'flex');
            });
            await proef('own reader of the browser goes first, and picks the login code', `window.BarcodeDetector = class { static getSupportedFormats() { return Promise.resolve(['qr_code']); } detect() { return Promise.resolve([{ rawValue: '${LINK}' }, { rawValue: '${TEKST}' }]); } };`, async p => {
                await p.js('openQRScanner()'); await gevonden(p); assert.ok(!gevraagd.some(f => /jsQR/.test(f)));
            });
            await proef('a browser with a reader that knows no QR codes', 'window.BarcodeDetector = class { static getSupportedFormats() { return Promise.resolve([]); } detect() { return Promise.reject(new Error("no")); } };', async p => { await p.js('openQRScanner()'); await gevonden(p); });
            // The camera comes only when the test allows it. Whatever way the window closes, no track may stay active.
            const traag = `{ const echt = MediaDevices.prototype.getUserMedia; window.__sporen = []; window.__vraag = []; window.__fout = false;
                MediaDevices.prototype.getUserMedia = function (w) { return new Promise((ok, nee) => window.__vraag.push(async () => { if (window.__fout) return nee(new Error('no')); const s = await echt.call(this, w); window.__sporen.push(...s.getTracks()); ok(s); await new Promise(r => setTimeout(r, 150)); })); }; }`;
            const lezer = uit => `window.BarcodeDetector = class { static getSupportedFormats() { return Promise.resolve(['qr_code']); } detect() { return Promise.resolve(${uit}); } };`;
            const actief = p => p.js("window.__sporen.map(t => t.readyState).filter(s => s === 'live').length"), sporen = p => p.js('window.__sporen.length'), venster = p => p.js("document.getElementById('qr-scanner-modal').style.display");
            const scan = p => p.js("document.getElementById('btn-open-qr-scanner').click()"), cancel = p => p.js("document.getElementById('btn-close-qr-scanner').click()"), geef = (p, n) => p.js(`window.__vraag[${n}]()`);
            const uit = async (p, n) => { assert.equal(await sporen(p), n, 'tracks given'); assert.equal(await actief(p), 0, 'active tracks'); assert.equal(await venster(p), 'none'); };
            const vooraf = traag + lezer('[]');
            await proef('late camera: Cancel', vooraf, async p => { await scan(p); await cancel(p); await geef(p, 0); await uit(p, 1); });
            await proef('late camera: opened twice', vooraf, async p => {
                await scan(p); await scan(p); await geef(p, 0); assert.equal(await actief(p), 0, 'first camera'); await geef(p, 1); assert.equal(await actief(p), 1); assert.equal(await venster(p), 'flex'); await cancel(p); await uit(p, 2);
            });
            await proef('late camera: opened twice, second one first', vooraf, async p => { await scan(p); await scan(p); await geef(p, 1); await geef(p, 0); assert.equal(await actief(p), 1); await cancel(p); await uit(p, 2); });
            await proef('late camera: opened again after Cancel', vooraf, async p => {
                await scan(p); await cancel(p); await scan(p); await geef(p, 0); assert.equal(await actief(p), 0, 'first camera'); assert.equal(await venster(p), 'flex'); await geef(p, 1); assert.equal(await actief(p), 1); await cancel(p); await uit(p, 2);
            });
            await proef('late refusal after Cancel changes nothing', vooraf, async p => { await scan(p); await cancel(p); await scan(p); await geef(p, 1); await p.js('window.__fout = true'); await geef(p, 0); assert.equal(await actief(p), 1); assert.equal(await p.js("document.getElementById('qr-file-fallback').style.display"), 'none'); await cancel(p); await uit(p, 1); });
            const verberg = "Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'))";
            for (const [naam, weg] of [['hiding the page', verberg], ['leaving the page', "window.dispatchEvent(new Event('pagehide'))"], ['back', "history.pushState(null, '', '#x'); history.back()"]]) {
                await proef(naam + ' stops the camera', vooraf, async p => { await scan(p); await geef(p, 0); assert.equal(await actief(p), 1); await p.js(weg); await slaap(100); await uit(p, 1); });
                await proef(naam + ' before the camera comes', vooraf, async p => { await scan(p); await p.js(weg); await slaap(100); await geef(p, 0); await uit(p, 1); });
            }
            await proef('a found code stops the camera', gekoppeld + traag + lezer(`[{ rawValue: '${TEKST}' }]`), async p => { await p.js('openQRScanner()'); await geef(p, 0); await gevonden(p); await uit(p, 1); });
            await proef('a reader that does not load stops the camera', zonder + traag, async p => { await p.js("{ const zet = document.head.appendChild; document.head.appendChild = function (el) { if (/jsQR/.test(el.src)) el.src = 'lib/jsQR-weg.js'; return zet.call(this, el); }; }"); await scan(p); await geef(p, 0); await tot(async () => await venster(p) === 'none', 'closed'); await uit(p, 1); });
            // Taking a photo opens the camera app and hides the page: the window has to stay for the result.
            await proef('photo: hiding the page keeps the window', zonder + geenCamera, async p => { await scan(p); await tot(() => p.js("document.getElementById('qr-file-fallback').style.display === 'block'"), 'photo button'); await p.js(verberg); assert.equal(await venster(p), 'flex'); await kies(p, 'recht.png'); await gevonden(p); });
        });
        console.log('qr: all checks passed');
    } finally { server.closeAllConnections(); server.close(); if (!process.argv[2]) fs.rmSync(map, { recursive: true, force: true }); }
}
const SOM = 'bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859';
main().catch(e => { console.error(e); process.exit(1); });
