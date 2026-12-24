const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(repo, 'app.js'), 'utf8');
assert.doesNotMatch(source, /qrserver\.com/i);

const html = fs.readFileSync(path.join(repo, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(([, src]) => src.replaceAll('&amp;', '&'));
const appScript = scripts.find(src => src.startsWith('app.js?'));
const qrScript = 'lib/qrcode.min.js';
assert.ok(appScript && scripts.indexOf(qrScript) >= 0 && scripts.indexOf(qrScript) < scripts.indexOf(appScript));
const worker = fs.readFileSync(path.join(repo, 'sw.js'), 'utf8');
assert.ok(worker.includes(`'./${qrScript}'`) && worker.includes(`'./${appScript}'`));

const elements = new Map();
const config = {
    lt_sync_config: { enabled: true, pairingKey: 'LT-TEST', binId: 'fixture', provider: 'firebase' },
    lt_pwa_host: 'https://example.invalid/dashboard/',
    lt_profile_label: 'Test & profiel'
};
const context = vm.createContext({
    URL,
    URLSearchParams,
    DB: { get: (_keys, callback) => callback(config) },
    document: {
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, {
                style: {}, events: {},
                addEventListener(name, fn) { this.events[name] = fn; },
                showModal() { this.open = true; },
                close() { this.open = false; this.events.close(); },
                replaceChildren() { this.innerHTML = ''; }
            });
            return elements.get(id);
        }
    },
    isSyncClient: () => false,
    state: {}
});
vm.runInContext(fs.readFileSync(path.join(repo, 'lib/qrcode.min.js'), 'utf8'), context);

function loadFunctions(start, end) {
    const from = source.indexOf(`function ${start}(`);
    const to = source.indexOf(`function ${end}(`, from);
    assert.ok(from >= 0 && to > from, `Find ${start} in app.js`);
    vm.runInContext(source.slice(from, to), context);
}
loadFunctions('pairingQrSvg', 'getAddProfileInviteLink');
loadFunctions('renderMobileSyncSettings', 'generateMobileSync');

function assertLocalSvg(svg) {
    assert.match(svg, /^<svg\b[^>]*width="120" height="120"[^>]*border-radius:4px;/);
    assert.match(svg, /<path d="M[\d,]+/);
    assert.doesNotMatch(svg, /\b(?:href|src)\s*=|<image\b/i);
}

const mobileLink = 'https://example.invalid/dashboard/index.html?key=LT-TEST&bin=fixture&provider=firebase';
const inviteLink = 'https://example.invalid/dashboard/index.html?key=LT-TEST&bin=fixture&join=1&from=Test+%26+profiel&provider=firebase';
const mobileSvg = context.pairingQrSvg(mobileLink);
const inviteSvg = context.pairingQrSvg(inviteLink);
assertLocalSvg(mobileSvg);
assertLocalSvg(inviteSvg);
assert.notEqual(mobileSvg, inviteSvg);

context.openAddProfilePanel();
assert.equal(elements.get('add-profile-url').textContent, inviteLink);
assert.equal(elements.get('add-profile-qr').innerHTML, inviteSvg);

context.renderMobileSyncSettings();
assert.equal(elements.get('sync-pwa-link').href, mobileLink);
assert.equal(elements.get('sync-qrcode').innerHTML, mobileSvg);

// PR #3: use the same local-only QR with the configured host, even for the large dialog.
assert.equal(typeof context.initPhoneInstall, 'function');
context.DB.isExtension = true;
context.document.body = { classList: { toggle() {} } };
let copied;
context.navigator = { clipboard: { writeText: async value => { copied = value; } } };
context.showToast = () => {};
context.initPhoneInstall();
const dialog = elements.get('phone-install-modal');
for (const id of ['btn-phone-install', 'btn-phone-install-sidebar', 'btn-phone-install-settings']) {
    assert.ok(html.includes('id="' + id + '"'));
    elements.get(id).events.click();
    assert.equal(dialog.open, true);
    assert.equal(elements.get('phone-install-qr').innerHTML, mobileSvg);
    elements.get('btn-phone-install-copy').events.click();
    assert.equal(copied, mobileLink);
    elements.get('btn-close-phone-install').events.click();
    assert.equal(elements.get('phone-install-qr').innerHTML, '');
}
const link = context.buildPhonePairingUrl({pairingKey: 'a+b&c', binId: 'd', provider: 'npoint'}, config.lt_pwa_host);
assert.equal(link, 'https://example.invalid/dashboard/index.html?key=a%2Bb%26c&bin=d');
config.lt_sync_config = null;
elements.get('btn-phone-install').events.click();
assert.equal(elements.get('phone-install-unpaired').style.display, 'block');
assert.equal(elements.get('phone-install-paired').style.display, 'none');
assert.equal(elements.get('phone-install-qr').innerHTML, '');
dialog.close();

const events = {};
context.DB.isExtension = false;
context.window = { navigator: context.navigator, matchMedia: () => ({ matches: true }),
    addEventListener: (key, fn) => { events[key] = fn; } };
context.localStorage = { getItem: () => null, setItem() {} };
context.navigator.userAgent = 'iPhone';
context.initPhoneInstall();
const banner = elements.get('pwa-install-banner');
assert.notEqual(banner.style.display, 'flex', 'Already installed');
context.window.matchMedia = () => ({ matches: false });
context.initPhoneInstall();
assert.equal(banner.style.display, 'flex');
assert.match(elements.get('pwa-install-instructions').innerHTML, /Share.*Add to Home Screen/);
context.navigator.userAgent = 'Android';
context.initPhoneInstall();
let prompts = 0;
const promptEvent = { preventDefault() {}, prompt() { prompts++; }, userChoice: Promise.resolve({ outcome: 'accepted' }) };
events.beforeinstallprompt(promptEvent);
elements.get('btn-pwa-install').onclick();
assert.equal(prompts, 1);
elements.get('btn-pwa-install-dismiss').events.click();
events.beforeinstallprompt(promptEvent);
assert.equal(banner.style.display, 'none', 'Late native prompt respects dismissal');

context.openAddProfilePanel();
assert.equal(elements.get('add-profile-qr').innerHTML, '');

console.log('Pairing QR: local SVGs, phone dialog and mobile installation help.');
