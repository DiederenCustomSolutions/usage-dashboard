// Offline unit checks against the actual app.js functions; no DOM emulator or
// browser required. The headless integration check remains separate.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const data = JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures','usage-by-model.fixture.json'),'utf8'));
const storage = new Map();
const tileEvents = {}, documentEvents = {};
const classes = () => ({values:new Set(),toggle(name,on){if(on)this.values.add(name);else this.values.delete(name)}});
const fill = {style:{},classList:classes()}, label = {classList:classes()};
const at = Date.parse('2026-10-21T05:00:00Z');
const row = {dataset:{lastTurn:new Date(at).toISOString()},querySelector(selector){return selector==='.um-cst'?label:fill}};
const tile = {addEventListener(name,fn){tileEvents[name]=fn}};
let requests = [], renders = 0;
const context = vm.createContext({ kluisAlleen: () => false, inGroep: () => true,
    console, Date, Set, Map, AbortController,
    localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
    document:{visibilityState:'visible',getElementById:()=>tile,querySelectorAll:()=>[row],addEventListener(name,fn){documentEvents[name]=fn}},
    fetch:async (url,options)=>{requests.push({url,options});return {ok:true,json:async()=>data}},
    countRender:()=>renders++
});
const usageStart = source.indexOf('let usageByModelData = null;');
const usageEnd = source.indexOf('const TILE_ORDER_KEY');
const orderEnd = source.indexOf('function currentTileKeys');
vm.runInContext(source.slice(usageStart,usageEnd)+source.slice(usageEnd,orderEnd),context);
const run = code=>vm.runInContext(code,context);
let checks = 0;
function check(labelText,code) {assert.equal(run(code),true,labelText);checks++;}

function checkAccountsAndHealth() {
    const now = Date.parse('2026-11-18T12:00:00Z');
    const minute = 60000;
    const veld = () => ({style: {}, querySelector: veld, contains: () => false});
    const elements = Object.fromEntries([
        'accounts-body', 'accounts-ended', 'analyze-models', 'meters-list', 'settings-mobile-sync-panel',
        'settings-client-sync', 'sync-devices-box', 'local-data-actions', 'btn-unpair'
    ].map(id => [id, veld()]));
    elements['settings-client-sync'].appendChild = function (child) { child.parentElement = this; };
    const sandbox = vm.createContext({ kluisAlleen: () => false, inlogVerlopen: () => null, welkomInstellingen() {},
        Date: class extends Date { static now() { return now; } },
        setInterval() {}, // Do not start the dashboard's existing background work.
        document: {
            addEventListener() {}, querySelector: () => null, cookie: '',
            getElementById: id => elements[id]
        },
        localStorage: {getItem: () => null}
    });
    for (const f of ['groepen', 'analyze', 'settings']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lib', f + '.js'), 'utf8'), sandbox);
    vm.runInContext(source, sandbox);
    const state = vm.runInContext('state', sandbox);
    state.myProfileId = 'A';
    state.myProfileLabel = 'Office';
    state.selectedProfileId = 'A';
    state.syncStatus = {claude: {
        pctRemaining: 90, pctRemainingWeekly: 12, resetSessionAbsoluteTs: now + 130 * minute,
        resetWeeklyAbsoluteTs: now + 3 * 86400000, lastSynced: now - 31 * minute
    }};
    state.cloudProfiles = {
        A: {lastSeen: now - 9 * minute, lastError: {provider: 'claude', message: 'Check if logged in'}},
        B: {label: '<Laptop>', lastSeen: now - 10 * minute, appVersion: '0.9.0', syncStatus: {
            chatgpt: {pctRemainingWeekly: 60, lastSynced: now - 30 * minute}
        }},
        C: {label: 'Home', lastSeen: now - 60 * minute, syncStatus: {
            codex: {pctRemainingMonthly: 75, resetMonthlyAbsoluteTs: now + minute, lastSynced: now}
        }}
    };
    state.cloudClients = {old: {label: 'Old phone', appVersion: '0.39.1'}, current: {label: 'New phone', appVersion: sandbox.runningVersion()}};
    sandbox.renderAccounts();
    const rows = elements['accounts-body'].innerHTML.match(/<tr[\s\S]*?<\/tr>/g);
    assert.equal(rows.length, 3, 'Includes other profiles regardless of selection');
    assert.match(rows[0], /^<tr>[\s\S]*Home · ChatGPT.*Best.*Month used 25%[\s\S]*<td>1m<\/td>/);
    assert.match(rows[1], /^<tr>[\s\S]*&lt;Laptop&gt; · ChatGPT[\s\S]*<td>—<\/td><td><progress.*40%<\/td>/);
    assert.doesNotMatch(rows[1], /account-flag/);
    assert.match(rows[2], /^<tr class="onzeker">[\s\S]*Office · Claude Pro.*Logged out\?[\s\S]*~10%<\/td>.*~88%<\/td><td>2h 10m/);
    assert.match(rows[2], /<td>—<\/td>\s*<td><span class="account-flag">31m/, 'no pace from an old figure');
    checks += 6;

    sandbox.renderMeters();
    const meters = elements['meters-list'].innerHTML;
    assert.match(meters, /Office · Claude Pro<\/strong><span class="health-age offline">31m ago<\/span>[\s\S]*?Logged out\?/);
    assert.match(meters, /&lt;Laptop&gt; · ChatGPT<\/strong><span class="health-age recent">30m ago<\/span>/);
    assert.match(meters, /Home · ChatGPT<\/strong><span class="health-age recent">&lt;1m ago/);
    checks += 3;

    sandbox.localStorage.getItem = () => '{"enabled":true}';
    state.syncStatus = {zai: {pctRemaining5h: 100}}; // A viewer has aggregate data, too.
    sandbox.renderAccounts();
    assert.doesNotMatch(elements['accounts-body'].innerHTML, /Z\.Ai/);
    state.cloudProfiles = {};
    sandbox.renderAccounts();
    assert.match(elements['accounts-body'].innerHTML, /Measuring source · Z\.Ai/);
    state.syncStatus = {};
    sandbox.renderAccounts();
    assert.match(elements['accounts-body'].innerHTML, /No account measurements yet/);
    sandbox.applyMobileSyncUI();
    assert.equal(elements['settings-mobile-sync-panel'].style.display, 'none');
    assert.equal(elements['settings-client-sync'].hidden, false);
    assert.equal(elements['sync-devices-box'].parentElement, elements['settings-client-sync']);
    assert.equal(elements['local-data-actions'].hidden, true);
    assert.equal(elements['btn-unpair'].hidden, false);
    checks += 8;
}

async function checkMonthlyReset() {
    const previousTZ = process.env.TZ;
    const now = Date.parse('2026-10-25T00:00:00Z');
    // The second 02:30 in Amsterdam, after the clock has gone back.
    const resetAt = Date.parse('2026-10-25T01:30:00Z');
    const monthlyWindow = {used_percent: 10, limit_window_seconds: 30 * 86400, reset_at: resetAt / 1000};
    const resetContext = vm.createContext({ kluisAlleen: () => false, inGroep: () => true,
        now,
        fetch: async url => {
            assert.ok(['/api/auth/session', '/backend-api/wham/usage'].includes(url));
            return {ok: true, json: async () => url === '/api/auth/session'
                ? {accessToken: 'fixture'}
                : {rate_limit: {primary_window: monthlyWindow}}};
        }
    });
    const loadFunction = (script, name) => {
        const start = script.indexOf('function ' + name + '(');
        assert.notEqual(start, -1, name);
        vm.runInContext(script.slice(start, script.indexOf('\n}', start) + 2), resetContext);
    };
    for (const name of ['formatWeeklyTimeMs', 'chatgptMonthlyTime', 'parseDateResetTime', 'computeProviderPace', 'escapeHtmlSafe']) {
        loadFunction(source, name);
    }
    try {
        process.env.TZ = 'Europe/Amsterdam';
        assert.equal(new Date(now).getTimezoneOffset(), -120);
        assert.equal(new Date(resetAt).getTimezoneOffset(), -60);
        for (const file of ['content.js', 'background.js', 'app.js']) {
            loadFunction(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), 'chatgptUsageInPageFetch');
            const result = await vm.runInContext('chatgptUsageInPageFetch()', resetContext);
            assert.equal(result.ok, true, file);
            assert.equal(result.monthly.resetMonthlyAbsoluteTs, resetAt, file);
            assert.equal(result.monthly.resetMonthly, 'Reset 25 Oct 2026 02:30', file);
            resetContext.monthly = JSON.parse(JSON.stringify({codex: result.monthly})).codex;
            checks++;
        }

        for (const [zone, offset, legacyTimer] of [
            ['Europe/Amsterdam', -60, '30m'],
            ['America/New_York', 240, '6u 30m']
        ]) {
            process.env.TZ = zone;
            assert.equal(new Date(resetAt).getTimezoneOffset(), offset);
            const pace = vm.runInContext('computeProviderPace("chatgpt", {}, now, monthly)[0]', resetContext);
            assert.equal(pace.resetLabel, '<span class="font-mono">1u 30m</span>', zone);
            const remainingMs = (pace.timePct / 100) * (31 * 86400 * 1000);
            assert.equal(now + Math.round(remainingMs), resetAt, zone);
            const legacy = vm.runInContext('chatgptMonthlyTime({resetMonthly: monthly.resetMonthly}, now)', resetContext);
            assert.equal(legacy.timerText, legacyTimer, zone);
            checks++;
        }
    } finally {
        if (previousTZ === undefined) delete process.env.TZ;
        else process.env.TZ = previousTZ;
    }
}

async function checkDailyReport() {
    const report = {data: [{date: '2026-11-13', models: [
        {model: 'gpt-6.1-sol', credits: 24.17}, {model: 'gpt-6.1-sol', credits: 6.25},
        {model: 'gpt-6.2', credits: 0.004}, {model: 'gpt-6.2', credits: 0.004}, {credits: 0.0001}
    ]}]};
    for (const file of ['app.js', 'content.js', 'background.js']) {
        const script = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
        const start = script.indexOf('function chatgptUsageInPageFetch(');
        const fn = script.slice(start, script.indexOf('\n}', start) + 2);
        const fetch = async url => {
            let value;
            if (url === '/api/auth/session') value = {accessToken: 'fixture'};
            else if (url === '/backend-api/wham/usage') value = {rate_limit: {primary_window: {used_percent: 25, limit_window_seconds: 18000}}};
            else { assert.match(url, /daily-token-usage-breakdown/); value = report; }
            return {ok: true, json: async () => value};
        };
        const result = await vm.runInNewContext(fn + '; chatgptUsageInPageFetch()', {fetch});
        assert.equal(result.data.modelUsage.days[0].models['gpt-6.1-sol'], 30.42, file);
        assert.equal(result.data.modelUsage.days[0].models['gpt-6.2'], 0.008, file);
        assert.equal(result.data.modelUsage.days[0].models.unknown, 0.0001, file);
        checks++;
    }
}

async function checkCodexLogSync() {
    const script = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
    const start = script.indexOf('async function fetchCodexModelUsage(');
    const end = script.indexOf('// Handle auto-tracked prompts', start);
    assert.ok(start >= 0 && end > start);
    const checkedAt = Date.parse('2026-11-03T00:01:00Z');
    const report = {checkedAt, units: 'percent', days: []};
    const config = {account: 'account2', token: 'fixture-token'};
    const row = {dag: '2026-11-03', uur: '2026-11-03T00:00:00Z', model: 'gpt-6.2-sol', account: config.account, output: 6, input: 200, reasoning: 2};
    const payload = {rijen: [row, {...row, output: 4}, {...row, account: 'unrelated', output: 400},
        {...row, model: 'gpt-6.2-astra', output: 3},
        {...row, model: null, output: 1}, {...row, model: '', output: 2},
        {...row, uur: '2026-11-03T01:00:00Z', output: 900},
        {...row, dag: '2026-10-28', uur: '2026-10-28T05:00:00Z', output: 2},
        {...row, dag: '2026-10-28', uur: '2026-10-28T18:00:00Z', output: 7},
        {...row, dag: '2026-10-27', uur: '2026-10-27T23:00:00Z', output: 100},
        {...row, dag: '2026-10-26', uur: '2026-10-26T23:00:00Z'},
        {...row, dag: '2026-11-02', uur: '2026-11-02T09:00:00Z', output: 0},
        {...row, model: 'negative', output: -4}, {...row, model: 'zero', output: 0}]};
    const saved = {lt_current_user: 'tester', lt_users: {tester: {}}};
    const local = {
        get(key, done) {
            if (done) done(structuredClone(saved));
            else return Promise.resolve({[key]: saved[key]});
        },
        set(update, done) { Object.assign(saved, structuredClone(update)); done?.(); }
    };
    const calls = [], timeouts = [];
    let mode = 'ok', pushed, now = checkedAt;
    const sandbox = vm.createContext({ kluisAlleen: () => false, inGroep: () => true,
        Date: class extends Date { static now() { return now; } },
        chrome: {storage: {local}}, broadcastStateUpdate() {}, cs2PruneLogs: logs => logs,
        pushUserDataToCloud: async user => { pushed = JSON.parse(JSON.stringify(user)); },
        AbortSignal: {timeout(ms) {
            timeouts.push(ms);
            const controller = new AbortController();
            if (mode === 'timeout') queueMicrotask(() => controller.abort());
            return controller.signal;
        }},
        fetch: async (url, options) => {
            calls.push({url, options});
            if (mode === 'timeout') return new Promise((_, reject) =>
                options.signal.addEventListener('abort', () => reject(new Error('timeout')), {once: true}));
            if (mode === 'error') throw new Error('offline');
            return {ok: mode !== 'http-error', json: async () => payload};
        }
    });
    vm.runInContext(script.slice(start, end), sandbox);
    const sync = pctRemaining5h => sandbox.handleTabSync('chatgpt', {pctRemaining5h, modelUsage: report});
    await sync(80);
    assert.equal(calls.length, 0);
    assert.equal(pushed.syncStatus.chatgpt.pctRemaining5h, 80);
    assert.equal(pushed.syncStatus.chatgpt.modelUsageLog, undefined);
    checks++;

    saved.ud_codexlog = config;
    await sandbox.handleTabSync('codex', {pctRemainingMonthly: 75});
    assert.equal(calls.length, 0);
    await sync(70);
    const request = new URL(calls[0].url);
    assert.equal(request.origin + request.pathname, 'http://127.0.0.1:8787/v1/verbruik');
    assert.deepEqual(Object.fromEntries(request.searchParams), {
        van: '2026-10-28', tot: '2026-11-03', groep: 'dag,uur,account,model', bron: 'codex'
    });
    assert.equal(calls[0].options.headers.Authorization, 'Bearer ' + config.token);
    const expected = {days: [
        {date: '2026-10-28', models: {'gpt-6.2-sol': 9}},
        {date: '2026-11-03', models: {'gpt-6.2-sol': 10, 'gpt-6.2-astra': 3, unknown: 3}}
    ], hours: [
        {t: '2026-10-28T05:00:00Z', models: {'gpt-6.2-sol': 2}},
        {t: '2026-10-28T18:00:00Z', models: {'gpt-6.2-sol': 7}},
        {t: '2026-11-03T00:00:00Z', models: {'gpt-6.2-sol': 10, 'gpt-6.2-astra': 3, unknown: 3}}
    ], units: 'tokens', source: 'codex-log', checkedAt, account: 'account2'};
    assert.deepEqual(pushed.syncStatus.chatgpt.modelUsageLog, expected);
    assert.ok(!JSON.stringify(pushed).includes('fixture-'));
    checks++;

    for (mode of ['error', 'http-error', 'timeout']) {
        await sync(60);
        assert.equal(pushed.syncStatus.chatgpt.pctRemaining5h, 60, mode);
        assert.deepEqual(pushed.syncStatus.chatgpt.modelUsage, report, mode);
        assert.deepEqual(pushed.syncStatus.chatgpt.modelUsageLog, expected, mode);
        checks++;
    }
    assert.deepEqual(timeouts, [3000, 3000, 3000, 3000]);

    // A slow earlier request must not roll back a newer limit when it finally completes.
    const pending = Promise.withResolvers(), started = Promise.withResolvers();
    sandbox.fetch = () => { started.resolve(); return pending.promise; };
    const earlier = sync(50);
    await started.promise;
    now += 1;
    sandbox.fetch = async () => ({ok: true, json: async () => payload});
    await sync(40);
    pending.resolve({ok: true, json: async () => payload});
    await earlier;
    assert.equal(saved.lt_users.tester.syncStatus.chatgpt.pctRemaining5h, 40);
    assert.equal(pushed.syncStatus.chatgpt.pctRemaining5h, 40);
    saved.ud_codexlog = {...config, account: 'account3'};
    sandbox.fetch = async () => ({ok: false});
    await sync(35);
    assert.equal(pushed.syncStatus.chatgpt.modelUsageLog, undefined, 'A failed fetch for a changed binding cannot reuse the old log');
    checks++;

    const beforeNight = Date.parse('2026-11-18T16:00:00Z');
    const afterNight = Date.parse('2026-11-19T07:48:00Z');
    const resetWeeklyAbsoluteTs = Date.parse('2026-11-25T08:42:00Z');
    const reset5hAbsoluteTs = afterNight + 3600000;
    const limits = (pctRemainingWeekly, pctRemaining5h, resets = {}) => sandbox.handleTabSync('chatgpt', {
        pctRemainingWeekly, pctRemaining5h, resetWeeklyAbsoluteTs, reset5hAbsoluteTs, ...resets
    });
    now = beforeNight;
    await limits(99, null);
    now = afterNight;
    await limits(94, 70);
    assert.deepEqual(pushed.syncStatus.chatgpt.modelUsageLimitRises, [{from: beforeNight, to: afterNight, week: 5}]);
    now += 60000;
    await limits(94, 65);
    now += 60000;
    await limits(94, 64, {reset5hAbsoluteTs: reset5hAbsoluteTs + 5 * 3600000});
    assert.deepEqual(pushed.syncStatus.chatgpt.modelUsageLimitRises, [
        {from: beforeNight, to: afterNight, week: 5}, {from: afterNight, to: afterNight + 60000, fiveHour: 5}
    ], 'A new reset window must never be compared with the previous window');
    now += 8 * 86400000;
    await limits(99, null, {resetWeeklyAbsoluteTs: resetWeeklyAbsoluteTs + 7 * 86400000});
    assert.deepEqual(pushed.syncStatus.chatgpt.modelUsageLimitRises, []);
    checks += 3;
}

function checkCodexLogDashboard() {
    // Render the actual row and details so the source label, raw units and bar heights are checked together.
    function element() {
        const selectors = new Map();
        const attributes = new Map(), handlers = new Map();
        return {children: [], style: {}, querySelectorAll: () => [],
            addEventListener(name, handler) { handlers.set(name, handler); }, click() { handlers.get('click')(); },
            setAttribute(name, value) { attributes.set(name, value); }, getAttribute(name) { return attributes.get(name); },
            append(...items) { this.children.push(...items); }, appendChild(item) { this.append(item); },
            replaceChildren(...items) { this.children = items; this.textContent = ''; },
            querySelector(selector) {
                if (!selectors.has(selector)) selectors.set(selector, element());
                return selectors.get(selector);
            }};
    }
    const tile = element();
    const checkedAt = Date.parse('2026-11-18T12:00:00Z');
    const report = {units: 'percent', checkedAt, days: [
        {date: '2026-11-15', models: {'gpt-6.1-sol': 3, 'gpt-6.2-astra': 1}},
        {date: '2026-11-16', models: {'gpt-6.1-terra': 5}},
        {date: '2026-11-18', models: {'gpt-6.1-sol': 0}}
    ]};
    const chatgpt = {modelUsage: report};
    const ui = vm.createContext({ kluisAlleen: () => false, inGroep: () => true,
        state: {}, getAllProfilesForGrid: () => [{id: 'one', label: 'Test', syncStatus: {chatgpt}}],
        document: {getElementById: () => tile, createElement: element, querySelectorAll: () => []}
    });
    vm.runInContext(source.slice(usageStart, orderEnd) + ";expandedUsageRow = 'one|gpt'; usageModelState.period = 'day'", ui);
    const render = () => {
        ui.renderUsageByModel();
        return tile.querySelector('.um-rows').children.at(-1).children;
    };
    const legend = row => row.querySelector('.um-legend').children.map(el => el.textContent);
    let [button, panel] = render();
    assert.deepEqual(legend(button), ['OpenAI report only', 'No model data after 16 Nov']);
    assert.equal(panel.children[1].textContent, 'No hourly data');
    assert.equal(panel.children[3].textContent, '16 Nov UTC · OpenAI report only'); // The list follows the displayed day.
    assert.equal(panel.children[2].className, 'um-tip');
    checks++;

    chatgpt.modelUsageLog = {checkedAt, units: 'tokens', source: 'codex-log', days: [
        {date: '2026-11-11', models: {expired: 10}},
        {date: '2026-11-15', models: {'gpt-6.2-sol': 9000000}}, // Log wins over the report.
        {date: '2026-11-18', models: {'gpt-6.2-astra': 1200000}}
    ]};
    [button, panel] = render();
    const item = ui.usageRowsFromProfiles().rows[0];
    assert.deepEqual(Array.from(item.totals, s => [s.label, s.value]), [['Sol 6.2', 9000000], ['Astra 6.2', 1200000]]);
    assert.deepEqual(legend(button), ['Codex log · output tokens only']);
    assert.equal(ui.usageShare(9999, 10000), '>99.9%');
    assert.equal(ui.usageShare(1, 10000), '<0.1%');
    vm.runInContext("usageModelState.period = '7d'", ui);
    assert.equal(ui.usageRowsFromProfiles().rows[0].segments.length, 2, 'A report-only Terra day cannot affect the log share');
    vm.runInContext("usageModelState.period = 'day'", ui);
    const columns = panel.children[0].children;
    assert.equal(columns.length, 7);
    assert.equal(columns[3].children[0].title, '15 Nov UTC · Codex log · output tokens only · Sol 6.2 9M tok');
    assert.equal(columns[6].children.at(-1), '1.2M tok');
    assert.equal(columns[6].children[0].title, '18 Nov UTC · Codex log · output tokens only · Astra 6.2 1.2M tok');
    assert.equal(columns[6].children[0].children[0].getAttribute('data-tip'), '18 Nov · Astra 6.2 1.2M tok · 100%');
    assert.equal(panel.children[1].textContent, 'No hourly data'); // Older snapshot with days only.
    assert.equal(panel.children[3].textContent, '18 Nov UTC · Codex log · output tokens only');
    assert.equal(panel.children[4].children[0].children[0].children.at(-1).textContent, '100%');
    columns[6].children[0].click(); // Closing the day shows the week again.
    assert.equal(panel.children[3].textContent, '7 days · Codex log · output tokens only');
    assert.equal(panel.children[4].children[0].children[0].children.at(-1).textContent, '88.24%');
    columns[6].children[0].click();
    checks++;

    const utcHour = day => new Date(Date.UTC(2026, 10, day, 14)).toISOString();
    chatgpt.modelUsageLog.hours = [
        {t: utcHour(17), models: {'gpt-6.1-sol': 3}},
        {t: utcHour(18), models: {'gpt-6.2-astra': 1200000, 'gpt-6.1-sol': 300000}}
    ];
    [button, panel] = render();
    const dayButtons = panel.children[0].children.map(column => column.children[0]);
    const hourly = panel.children[1];
    assert.equal(dayButtons[6].getAttribute('aria-pressed'), 'true');
    const bars = hourly.children[0].children.map(column => column.children[0]);
    assert.equal(bars.length, 24);
    assert.equal(bars[14].title, '14:00 · Astra 6.2 1.2M tok, Sol 6.1 300K tok');
    assert.deepEqual(bars[14].children.map(span => span.style.height), ['80%', '20%']);
    assert.equal(hourly.children[0].children[14].className, 'um-hour-now'); // Last hour with data or measured.
    assert.equal(bars[15].title, '15:00 · Not measured yet');
    assert.equal(hourly.children[0].children[15].className, 'um-hour-later');
    assert.equal(hourly.children[0].children[13].className || '', '');
    dayButtons[5].click();
    assert.equal(dayButtons[6].getAttribute('aria-pressed'), 'false');
    assert.equal(dayButtons[5].getAttribute('aria-pressed'), 'true');
    assert.equal(hourly.children[0].children[14].children[0].title, '14:00 · Sol 6.1 3 tok');
    dayButtons[5].click();
    assert.equal(hourly.hidden, true);
    assert.equal(hourly.children.length, 0);
    button.nextElementSibling = panel;
    const container = {querySelector: () => button.getAttribute('aria-expanded') === 'true' ? button : null};
    ui.toggleUsageDetails(container, button, panel, item);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(panel.hidden, true);
    ui.toggleUsageDetails(container, button, panel, ui.usageRowsFromProfiles().rows[0]);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(panel.hidden, false);
    assert.equal(panel.children[0].children[6].children[0].getAttribute('aria-pressed'), 'true');
    checks++;

    const hours = [
        {t: '2026-10-24T21:00:00Z', models: {sol: 90}},
        {t: '2026-10-24T22:00:00Z', models: {sol: 1}},
        {t: '2026-10-25T00:00:00Z', models: {astra: 2}},
        {t: '2026-10-25T01:00:00Z', models: {astra: 3, sol: 4}},
        {t: '2026-10-25T22:00:00Z', models: {sol: 8}},
        {t: '2026-10-25T23:00:00Z', models: {sol: 16}}
    ];
    const autumn = ui.usageHoursForDate(hours, '2026-10-25', 'Europe/Amsterdam');
    assert.equal(autumn.length, 24);
    assert.deepEqual(Object.fromEntries(autumn[0]), {sol: 1});
    assert.deepEqual(Object.fromEntries(autumn[2]), {astra: 5, sol: 4});
    assert.deepEqual(Object.fromEntries(autumn[23]), {sol: 8});
    assert.equal(autumn.filter(bucket => bucket.size).length, 3);
    const west = ui.usageHoursForDate(hours, '2026-10-24', 'America/New_York');
    assert.deepEqual(Object.fromEntries(west[21]), {astra: 3, sol: 4});
    const spring = ui.usageHoursForDate([
        {t: '2026-03-29T00:00:00Z', models: {sol: 2}},
        {t: '2026-03-29T01:00:00Z', models: {sol: 3}}
    ], '2026-03-29', 'Europe/Amsterdam');
    assert.equal(spring.length, 24);
    assert.deepEqual([spring[1].get('sol'), spring[2].size, spring[3].get('sol')], [2, 0, 3]);
    checks++;

    const beforeGap = {...chatgpt};
    const from = Date.UTC(2026, 10, 18, 17);
    const to = Date.UTC(2026, 10, 19, 8, 48);
    const gap = {from, to, week: 5};
    Object.assign(chatgpt, {
        lastSynced: to, pctRemainingWeekly: 94, modelUsageLimitRises: [gap],
        modelUsageLog: {...chatgpt.modelUsageLog, checkedAt: to}
    });
    vm.runInContext("selectedUsageDate = undefined; usageModelState.period = 'day'", ui);
    [button, panel] = render();
    const gapDays = panel.children[0].children.map(column => column.children[0]);
    const gapBars = () => panel.children[1].children[0].children.map(column => column.children[0]);
    assert.equal(button.querySelector('.um-tot').textContent, '19 Nov UTC');
    assert.equal(button.querySelector('.um-stack').children[0].textContent, 'Limit rose during a possible data gap');
    assert.equal(gapDays[6].title, '19 Nov UTC · Limit rose during a possible data gap');
    assert.equal(panel.children[4].children[0].textContent, 'Limit rose during a possible data gap');
    assert.equal(gapBars()[2].title, '02:00 · Limit rose during a possible data gap');
    assert.equal(gapBars()[9].title, '09:00 · Not measured yet');
    gapDays[5].click();
    assert.match(gapDays[5].title, /Astra 6.2 1.2M tok · Limit rose during a possible data gap/);
    assert.equal(gapBars()[17].title, '17:00 · Limit rose during a possible data gap');
    assert.match(gapBars()[14].title, /Astra 6.2 1.2M tok/);
    checks++;

    const lateLog = {t: new Date(Date.UTC(2026, 10, 19, 2)).toISOString(), models: {'gpt-6.2-sol': 12}};
    chatgpt.modelUsageLog.hours = [...chatgpt.modelUsageLog.hours, lateLog];
    assert.equal(ui.usageModelGaps(chatgpt, chatgpt.modelUsageLog).length, 0, 'Late Codex data covers the measured interval');
    chatgpt.modelUsageLog.hours.pop();
    chatgpt.modelUsage = {...report, days: [...report.days, {date: '2026-11-19', models: {'gpt-6.2-sol': 12}}]};
    assert.equal(ui.usageModelGaps(chatgpt, chatgpt.modelUsageLog).length, 0, 'A populated OpenAI report covers the day');
    chatgpt.modelUsage = undefined;
    chatgpt.modelUsageLog = undefined;
    assert.equal(ui.usageModelGaps(chatgpt, chatgpt.modelUsageLog).length, 1, 'Stored rises work without a report or local API');
    chatgpt.modelUsageLimitRises = [];
    [button, panel] = render();
    assert.equal(button.querySelector('.um-stack').children[0].textContent, 'No model data');
    assert.equal(panel.children[4].children[0], 'No model data');
    checks += 4;

    for (const key of Object.keys(chatgpt)) delete chatgpt[key];
    Object.assign(chatgpt, beforeGap);
    vm.runInContext("selectedUsageDate = undefined", ui);
    vm.runInContext("usageModelState.period = 'day'", ui);
    assert.equal(ui.usageRowsFromProfiles().rows[0].period, '18 Nov UTC');
    assert.equal(ui.usageRowsFromProfiles().rows[0].segments[0].value, 1200000);
    report.days[0].stale = true;
    assert.equal(ui.usageRowsFromProfiles().rows[0].week[3].total, 9000000);
    delete chatgpt.modelUsage;
    assert.equal(ui.usageRowsFromProfiles().rows[0].week[3].fromLog, true);
    checks++;

    const midnight = Date.parse('2026-11-18T00:00:00Z');
    chatgpt.modelUsageLog = {checkedAt, account: 'account3', days: [{date: '2026-11-18', models: {'gpt-6.1-terra': 9999, unknown: 1}}]};
    vm.runInContext("state.label = 'Test'; getAllProfilesForGrid = () => [{id: 'one', label: state.label, syncStatus: {chatgpt: state.chatgpt}}]", ui);
    ui.state.chatgpt = chatgpt;
    chatgpt.lastSynced = checkedAt;
    chatgpt.modelUsageLimitRises = [{from: midnight + 3600000, to: midnight + 7200000, week: 2}];
    [button] = render();
    assert.equal(button.querySelector('.um-stack').children[0].textContent, 'Terra 6.1 >99.9%');
    const rendered = button.querySelector('.um-stack').children;
    assert.equal(rendered[1].getAttribute('aria-label'), 'Unknown model · <0.1%');
    assert.ok(legend(button).includes('Codex log · output tokens only'));
    ui.state.label = 'Kevin';
    [button] = render();
    assert.equal(button.querySelector('.um-stack').children[0].textContent, 'Limit rose during a possible data gap');
    assert.ok(legend(button).includes('Codex log is linked to a different account'));
    ui.state.label = 'Test';
    Object.assign(chatgpt, beforeGap);
    delete chatgpt.modelUsage;
    delete chatgpt.modelUsageLimitRises;
    checks += 2;

    chatgpt.modelUsageLog.checkedAt = Date.parse('2026-11-21T12:00:00Z');
    assert.equal(ui.usageRowsFromProfiles().rows[0].stale, 'No model data after 18 Nov');
    checks++;
}

async function checkSharedMetaConflict() {
    const start = source.indexOf('const CS2_SKIP');
    const update = source.slice(start, source.indexOf('\n}', start) + 2);
    let reads = 0;
    const writes = [];
    const shared = {obj:{setting:1}, etag:'first'};
    const sandbox = {
        shared,
        cs2ReadEnc:async () => { reads++; return {obj:{setting:2}, etag:'second'}; },
        cs2WriteEnc:async (_cfg,_sub,obj,etag) => {
            writes.push([obj.setting, obj.refreshRequested, etag]);
            return {conflict: writes.length === 1};
        }
    };
    await vm.runInNewContext(update + `;cs2UpdateEnc({}, 'meta', m => {
        m.refreshRequested = true; return m;
    }, 5, Promise.resolve(shared))`, sandbox);
    assert.equal(reads,1);
    assert.deepEqual(writes,[[1,true,'first'],[2,true,'second']]);
    assert.deepEqual(shared.obj,{setting:1});
    checks++;
}

async function main() {
    context.sample=data;
    check('Populated measurement validates','sample.SESSIES.length > 0 && validateUsageByModel(sample)');
    for (const mutation of ['d.generated="invalid"', 'd.SESSIES[0].lastTurn="invalid"', 'd.SESSIES=null']) check('Invalid schema rejected',`(()=>{const d=JSON.parse(JSON.stringify(sample));${mutation};return !validateUsageByModel(d)})()`);
    context.testAt=at;
    check('Full cache at last turn','updateUsageCache(testAt); true');
    assert.equal(fill.style.width,'100%'); assert.equal(label.textContent,'60 min'); checks++;
    run('updateUsageCache(testAt+51*60000)');
    assert.equal(label.textContent,'9 min'); assert.equal(fill.classList.values.has('um-low'),true); checks++;
    run('updateUsageCache(testAt+61*60000)');
    assert.equal(label.textContent,'cold'); assert.equal(fill.style.width,'0%');assert.equal(label.classList.values.has('um-cold'),true); checks++;
    run('saveTileOrder(["b","a"])');
    check('Saved order, then new tiles',`sortTilesBySavedOrder([{key:'a'},{key:'b'},{key:'c'}]).map(x=>x.key).join(',')==='b,a,c'`);
    storage.set('ud_tile_order','bad JSON');
    check('Invalid saved order is safe','loadTileOrder().length===0');
    // Exercise the actual initialization and input event handlers, replacing
    // only rendering (which requires a real browser) with a counting sink.
    run('renderUsageByModel = countRender');
    storage.set('ud_usage_model',JSON.stringify({period:'day'}));
    await run('initUsageByModel()');
    assert.equal(requests.length,1); assert.equal(requests[0].options.cache,'no-store'); checks++;
    check('Populated measurement loaded','usageByModelData === sample');
    check('Preferences restored',"usageModelState.period==='day'");
    tileEvents.click({target:{closest:()=>({dataset:{umPeriod:'day'}})}});
    tileEvents.click({target:{closest:()=>({dataset:{umPeriod:'7d'}})}});
    tileEvents.pointerenter(); tileEvents.focusin(); documentEvents.visibilitychange();
    assert.equal(requests.length,1); assert.equal(renders,3); checks++;
    check('Clicks update period',"usageModelState.period==='7d'");
    assert.equal(JSON.parse(storage.get('ud_usage_model')).period,'7d');checks++;
    // Per-person rows from the measured profiles (the online data path).
    for (const [model, label, colour] of [
        ['gpt-6.2', 'GPT 6.2', 'other'], ['gpt-6.2-astra', 'Astra 6.2', 'astra'],
        ['gpt-6.2-astra-mini', 'Astra 6.2 mini', 'astra'], ['gpt-6.2-sol', 'Sol 6.2', 'sol'],
        ['gpt-6.1-terra', 'Terra 6.1', 'terra'], ['codex-auto-review', 'Auto review', 'other'],
        ['gpt-9-future', 'gpt-9-future', 'other'], ['x', 'x', 'other'], ['unknown', 'Unknown model', 'other']
    ]) {
        const result = context.usageModelLabel(model);
        assert.deepEqual({...result}, {label, colour});
        checks++;
    }
    run(`state={selectedProfileId:null};
        const sampleStatus = {chatgpt:{modelUsage:{checkedAt:Date.parse('2026-10-22'),days:[{date:'2026-10-20',models:{'gpt-6-sol':2}},{date:'2026-10-21',models:{'gpt-6-luna':1}},{date:'2026-10-22',models:{}}]}},
            claude:{usageBreakdown:{rows:[{name:'Claude Code',pct:100},{name:'Chats',pct:0}]},scopedWeekly:[{name:'Fable',pctUsed:3}]}};
        getAllProfilesForGrid=()=>['Rob','Kevin','Kevin – LXDG-DCS','Unknown'].map((label,i)=>({id:String(i),label,syncStatus:sampleStatus}))`);
    const rows = run('usageRowsFromProfiles().rows');
    assert.deepEqual(Array.from(rows, r => [r.who, r.account]), [
        ['GPT Rob','account1'], ['Claude Rob',undefined], ['GPT KB PRO','account2'], ['Claude Kevin',undefined],
        ['GPT Kevin','account3'], ['Claude Kevin – LXDG-DCS',undefined], ['Unknown',undefined], ['Claude Unknown',undefined]
    ]); checks++;
    assert.deepEqual(Array.from(rows[0].week, d => d.total), [0,0,0,0,2,1,0]); checks++;
    assert.deepEqual(Array.from(rows[0].totals, s => [s.label,s.value]), [['Sol 6',2],['Luna 6',1]]); checks++;
    assert.equal(rows[1].surfaces.length, 2); assert.equal(rows[1].limits[0].pctUsed, 3); checks++;
    check('Last day uses the latest day with usage',"(()=>{usageModelState.period='day';const r=usageRowsFromProfiles();return r.rows[0].segments.length===1&&r.rows[0].segments[0].label==='Luna 6'})()");
    check('Frozen report is flagged',"(()=>{const g=sampleStatus.chatgpt.modelUsage;const old=g.checkedAt;g.checkedAt=Date.parse('2026-10-24T13:00:00Z');const s1=usageRowsFromProfiles().rows[0].stale;g.checkedAt=Date.parse('2026-10-22T20:00:00Z');const s2=usageRowsFromProfiles().rows[0].stale;g.checkedAt=old;return s1==='No model data after 21 Oct'&&s2===''})()");
    check('Selected profile filters rows',"(()=>{state.selectedProfileId='b';return usageRowsFromProfiles().rows.length===0})()");
    context.emptySample={...data,SESSIES:[]};
    context.fetch=async()=>({ok:true,json:async()=>context.emptySample});
    await run('initUsageByModel()');
    check('Empty measurement loaded','usageByModelData === emptySample && usageByModelData.SESSIES.length === 0');
    context.fetch=async()=>({ok:false});
    await run('initUsageByModel()');
    check('Missing JSON clears snapshot','usageByModelData===null');
    context.fetch=async()=>({ok:true,json:async()=>{throw new SyntaxError('Malformed')}});
    await run('initUsageByModel()');
    check('Malformed JSON clears snapshot','usageByModelData===null');
    await checkSharedMetaConflict();
    await checkDailyReport();
    await checkCodexLogSync();
    checkCodexLogDashboard();
    await checkMonthlyReset();
    checkAccountsAndHealth();
    console.log('Usage state: '+checks+' offline checks passed.');
}
main().catch(error=>{console.error(error);process.exitCode=1});
