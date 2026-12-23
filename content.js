/* ==========================================================================
   USAGE DASHBOARD - INJECTED CONTENT SCRIPT (Tab Sniffer & Scraper)
   ========================================================================== */

// Track interval IDs so they can be stopped if the extension context
// becomes invalid (after reloading the extension while the tab is still open).
const _intervals = [];

// Returns true as long as the extension context is still valid.
function isContextValid() {
    try { return !!(chrome && chrome.runtime && chrome.runtime.id); }
    catch (e) { return false; }
}

// Veilige wrapper voor chrome.runtime.sendMessage — slokt "Extension context
// invalidated"-fouten stil op en ruimt alle intervals op bij invalidatie.
function safeSendMessage(message) {
    if (!isContextValid()) { _stopAllIntervals(); return; }
    try {
        chrome.runtime.sendMessage(message).catch(() => {});
    } catch (e) {
        _stopAllIntervals();
    }
}

function _stopAllIntervals() {
    _intervals.forEach(id => clearInterval(id));
    _intervals.length = 0;
}

// Vervangt window.setInterval zodat alle interval-IDs automatisch worden
// bijgehouden voor schone opruiming.
const _origSetInterval = window.setInterval.bind(window);
function trackedInterval(fn, ms, ...args) {
    const id = _origSetInterval(() => {
        if (!isContextValid()) { _stopAllIntervals(); return; }
        fn(...args);
    }, ms);
    _intervals.push(id);
    return id;
}

console.log("USAGE DASHBOARD Content Script active on tab:", window.location.host);

// Run initialization
initContentScript();

function initContentScript() {
    // 1. Setup Auto-Logging (listening for chat submissions)
    setupChatListeners();

    // 2. Setup Active Page Scraping (listening for settings/usage views)
    setupSettingsScraper();
}

/* ==========================================================================
   1. AUTO-LOGGING LIFECYCLE (Chat Inputs)
   ========================================================================== */
function setupChatListeners() {
    // Run periodically to bind to textareas and buttons as pages load/unload
    trackedInterval(() => {
        const host = window.location.host;
        if (host.includes("chatgpt.com") || host.includes("openai.com")) {
            bindChatGPT();
        } else if (host.includes("claude.ai")) {
            bindClaude();
        } else if (host === "chat.z.ai" || host.endsWith(".z.ai")) {
            bindZai();
        }
    }, 2000);
}

// Bind to ChatGPT's prompt area
function bindChatGPT() {
    const textarea = document.getElementById("prompt-textarea");
    if (!textarea || textarea.dataset.ltBound) return;
    textarea.dataset.ltBound = "true";

    console.log("USAGE DASHBOARD bound to ChatGPT text input.");

    // Detect Enter press
    textarea.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            handleMessageSent("chatgpt", textarea.value);
        }
    });

    // Detect submit button click
    const form = textarea.closest("form");
    if (form) {
        const sendBtn = form.querySelector('button[data-testid="send-button"]');
        if (sendBtn) {
            sendBtn.addEventListener("click", () => {
                handleMessageSent("chatgpt", textarea.value);
            });
        }
    }
}

// Bind to Claude.ai's editor panel
function bindClaude() {
    // Claude uses a contenteditable div with class 'ProseMirror'
    const inputArea = document.querySelector(".ProseMirror");
    if (!inputArea || inputArea.dataset.ltBound) return;
    inputArea.dataset.ltBound = "true";

    console.log("USAGE DASHBOARD bound to Claude text input.");

    // Detect Enter key
    inputArea.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            handleMessageSent("claude", inputArea.innerText);
        }
    });

    // Detect submit button click (often the arrow button inside the input container)
    // We bind a general click handler to the parent form or submit wrapper
    const submitBtn = document.querySelector('button[aria-label="Send Message"], button[aria-label="Send prompt"]');
    if (submitBtn) {
        submitBtn.addEventListener("click", () => {
            handleMessageSent("claude", inputArea.innerText);
        });
    }
}

// Bind to Z.Ai chat prompt area using generic chat controls.
let zaiBound = false;
let lastZaiText = "";
let lastZaiLogTime = 0;

function bindZai() {
    if (zaiBound) return;
    zaiBound = true;
    console.log("USAGE DASHBOARD bound to Z.Ai via event delegation.");

    const INPUT_SELECTORS = [
        "textarea",
        '[contenteditable="true"][role="textbox"]',
        '[contenteditable="true"]',
        'div[role="textbox"]'
    ];

    function captureZaiText() {
        for (const sel of INPUT_SELECTORS) {
            const el = document.querySelector(sel);
            if (el) {
                const t = (el.value || el.innerText || el.textContent || "").trim();
                if (t) return t;
            }
        }
        return "";
    }

    trackedInterval(() => {
        const t = captureZaiText();
        if (t) lastZaiText = t;
    }, 200);

    function tryLogZai(source) {
        const text = lastZaiText || captureZaiText();
        if (!text) return;
        const now = Date.now();
        if (now - lastZaiLogTime < 2000) return;
        lastZaiLogTime = now;
        lastZaiText = "";
        console.log(`[USAGE DASHBOARD] Z.Ai send detected via ${source}`);
        handleMessageSent("zai", text);
    }

    document.body.addEventListener("keydown", (e) => {
        const target = e.target;
        const isPrompt = target && (target.isContentEditable || target.tagName === "TEXTAREA");
        if (e.key === "Enter" && !e.shiftKey && isPrompt) tryLogZai("keydown-Enter");
    }, true);

    document.body.addEventListener("mousedown", (e) => {
        const btn = e.target.closest(
            "button[type=submit], button[aria-label*=send i], button[aria-label*=submit i], " +
            "button[class*=send i], [data-testid*=send i], [data-test-id*=send i]"
        );
        if (btn) tryLogZai("mousedown-send");
    }, true);
}

// Calculate token weights and package log
function handleMessageSent(provider, textContent) {
    if (!textContent || textContent.trim().length === 0) return;

    const timestamp = Date.now();
    const charCount = textContent.length;
    
    // Estimate tokens (average 4 chars = 1 token heuristic)
    const tokenEstimate = Math.ceil(charCount / 4);
    
    // Estimate preset size category
    let size = "short";
    if (tokenEstimate > 20000) size = "huge";
    else if (tokenEstimate > 8000) size = "long";
    else if (tokenEstimate > 1500) size = "medium";

    console.log(`[USAGE DASHBOARD] Detected prompt sent to ${provider}: ~${tokenEstimate} tokens.`);

    // Send payload to background service worker
    safeSendMessage({
        type: "AUTO_LOG_MESSAGE",
        provider,
        log: {
            id: "auto_" + timestamp + "_" + Math.random().toString(36).substr(2, 5),
            timestamp,
            model: provider,
            size,
            tokens: tokenEstimate,
            threadId: "", // Automatically links to active thread in background logic if selected
            note: `Auto-log (${size})`
        }
    });
}

let personalTabClicked = false;

function setupSettingsScraper() {
    // Monitor URL shifts
    let lastUrl = window.location.href;
    trackedInterval(() => {
        if (window.location.href !== lastUrl) {
            lastUrl = window.location.href;
            personalTabClicked = false;
            
            triggerScrape();
        }

        // ChatGPT Settings → Usage: de limieten staan op het tabblad "Overview".
        if (window.location.href.includes("chatgpt.com") && window.location.href.includes("settings/usage")) {
            if (document.readyState === "complete") {
                autoSelectOverviewTab();
            }
        } else if (window.location.href.includes("chatgpt.com") && window.location.href.includes("analytics")) {
            // Auto-select Personal Tab if on (oude) ChatGPT Analytics page
            if (document.readyState === "complete") {
                autoSelectPersonalTab();
            }
        }
    }, 1000);

    // Initial trigger
    setTimeout(() => {
        if (document.readyState === "complete") {
            triggerScrape();
        } else {
            window.addEventListener("load", triggerScrape);
        }
    }, 3000);
}

function autoSelectPersonalTab() {
    if (personalTabClicked) return;
    
    logSync("[Scraper] Searching for the 'Personal use' tab...");
    // Find candidate clickable elements containing 'persoonlijk' or 'personal'
    const candidates = Array.from(document.querySelectorAll('button, a, [role="tab"], li, span, div'))
        .filter(el => {
            const text = el.innerText ? el.innerText.trim().toLowerCase() : "";
            // Ensure we target a tab label, not the entire page body
            return text.length > 0 && text.length < 40 && (
                text.includes("persoonlijk") || 
                text.includes("personal")
            );
        });
        
    // Sort candidates by text length ascending so we get the leaf node (tab label itself)
    candidates.sort((a, b) => (a.innerText || "").trim().length - (b.innerText || "").trim().length);
    
    if (candidates.length > 0) {
        const target = candidates[0];
        logSync("[Scraper] Gevonden tab: " + target.innerText + " (" + target.tagName + "). Proberen te klikken...");
        
        // Find closest button, anchor, role="tab", or role="button" to make sure the click registers
        const clickable = target.closest('button, a, [role="tab"], [role="button"]') || target;
        clickable.click();
        logSync("[Scraper] Tab geklikt!");
        personalTabClicked = true;
    } else {
        logSync("[Scraper] No 'Personal use' tab found in the DOM.");
    }
}

// Sinds okt. 2026 staan de ChatGPT-limieten op Settings → Usage, tabblad "Overview".
// Een tabblad dat op "Analytics" staat (oude bladwijzer, doorverwijzing) toont geen
// percentages, dus klikken we één keer per adres op "Overview".
let overviewTabClickedFor = null;
function autoSelectOverviewTab() {
    const url = window.location.href;
    if (url.includes("tab=overview") || overviewTabClickedFor === url) return;
    const tab = Array.from(document.querySelectorAll('button, a, [role="tab"]'))
        .find(el => (el.innerText || "").trim().toLowerCase() === "overview");
    if (!tab) return;
    overviewTabClickedFor = url;
    logSync("[Scraper] ChatGPT: tabblad 'Overview' openen (limieten staan daar).");
    tab.click();
}

function triggerScrape() {
    const url = window.location.href;
    logSync("[Scraper] URL gedetecteerd: " + url);
    
    if (url.includes("claude.ai")) {
        // Snelle pad: de JSON-API werkt op elke claude.ai-pagina, dus de usage-pagina
        // hoeft niet open te staan en er hoeft niets gerenderd te worden.
        fetchClaudeUsageViaApi().catch(err => {
            logSync(`[Scraper] Claude API-pad mislukt (${err.message || err}) — terugvallen op de pagina uitlezen.`);
            // Vangnet: alleen zinvol als we daadwerkelijk op de usage-pagina staan.
            if (url.includes("settings/usage")) {
                // Claude's SPA rendert soms eerst een cached/tussentijds percentage voordat de
                // echte data binnenkomt. Niet meteen bij de eerste treffer stoppen —
                // wachten tot de pagina een moment stabiel is, dan pas versturen.
                observeAndScrapeStable(scrapeClaudeUsage, { settleMs: 900, maxMs: 9000 });
            }
        });
    } else if (url.includes("chatgpt.com")) {
        // Snelle pad (v0.27.12): ChatGPT's eigen usage-API, werkt op elke chatgpt.com-pagina.
        // Op de usage-pagina zelf altijd vers meten — dat tabblad staat er juist voor open.
        const onUsagePage = url.includes("analytics") || url.includes("settings/usage");
        fetchChatGPTUsageViaApi(onUsagePage).catch(err => {
            logSync(`[Scraper] ChatGPT API-pad mislukt (${err.message || err}) — terugvallen op de pagina uitlezen.`);
            if (!onUsagePage) return;
            logSync("[Scraper] ChatGPT usage-pagina gedetecteerd. Start scan...");
            observeAndScrape(scrapeChatGPTUsage, false); // Do not disconnect so it scrapes after tab clicks!
            // Codex maandelijkse gebruikslimiet staat op dezelfde pagina (apart blok).
            observeAndScrape(scrapeCodexMonthly, false);
        });
    } else if (url.includes("gemini.google.com")) {
        const onUsagePage = /gemini\.google\.com\/(?:u\/\d+\/)?usage(?:\b|[/?#])/i.test(url);
        fetchGeminiUsageViaApi(onUsagePage).catch(err => {
            logSync(`[Scraper] Gemini API-pad mislukt (${err.message || err}) — terugvallen op de pagina uitlezen.`);
            if (onUsagePage) {
                observeAndScrapeStable(scrapeGeminiUsage, { settleMs: 900, maxMs: 9000 });
            }
        });
    } else if (url.includes("antigravity.google.com")) {
        fetchAntigravityUsageViaApi().catch(err => {
            logSync(`[Scraper] Antigravity API-pad mislukt (${err.message || err}).`);
        });
    } else if (url.includes("z.ai/manage-apikey/coding-plan/personal/usage")) {
        logSync("[Scraper] Z.Ai coding-plan usage page gedetecteerd. Start API sync...");
        scrapeZaiUsage();
    }
}

// Blijft de pagina volgen tot de DOM een moment stil is (settleMs) of een max. duur
// bereikt (maxMs), en verstuurt dan pas het laatst gemeten resultaat. Voorkomt dat een
// tussentijds/verouderd cijfer (bv. vóór een async API-fetch is teruggekomen) als
// definitieve waarde wordt vastgelegd.
function observeAndScrapeStable(scrapeFn, opts) {
    const settleMs = (opts && opts.settleMs) || 800;
    const maxMs = (opts && opts.maxMs) || 8000;
    const startTs = Date.now();
    let settleTimer = null;
    let finished = false;

    function finish() {
        if (finished) return;
        finished = true;
        if (settleTimer) clearTimeout(settleTimer);
        observer.disconnect();
        scrapeFn(true); // finale scan: verstuurt het laatst bekende resultaat
    }

    function attempt() {
        if (finished) return;
        scrapeFn(false); // compute-only: buffert het resultaat, verstuurt nog niet
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(finish, settleMs);
        if (Date.now() - startTs > maxMs) finish();
    }

    attempt();
    const observer = new MutationObserver(attempt);
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(finish, maxMs);
}

/* Verzoek vanuit de extensie om NU opnieuw te meten, zonder tabblad-reload.
   Hierdoor is een refresh op een open claude.ai-tab vrijwel instant en ziet de
   gebruiker niets gebeuren (geen herladende pagina, geen flitsend tabblad). */
try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg || msg.type !== "REFRESH_NOW") return;
        if (msg.provider === "claude" && window.location.href.includes("claude.ai")) {
            // force: een expliciete refresh moet altijd verse cijfers opleveren.
            fetchClaudeUsageViaApi(true)
                .then(() => sendResponse({ ok: true, via: "api" }))
                .catch(err => {
                    // Vangnet: pagina uitlezen als de API onverhoopt weigert.
                    if (window.location.href.includes("settings/usage")) {
                        observeAndScrapeStable(scrapeClaudeUsage, { settleMs: 900, maxMs: 9000 });
                        sendResponse({ ok: true, via: "dom" });
                    } else {
                        sendResponse({ ok: false, error: String(err && err.message || err) });
                    }
                });
            return true; // async antwoord
        }
        if (msg.provider === "chatgpt" && window.location.href.includes("chatgpt.com")) {
            // Mislukt de API, dan neemt de achtergrond het over (injectie, daarna de
            // usage-tab herladen, waar de pagina-scraper het vangnet is).
            fetchChatGPTUsageViaApi(true)
                .then(() => sendResponse({ ok: true, via: "api" }))
                .catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
            return true; // async antwoord
        }
        if (msg.provider === "gemini" && window.location.href.includes("gemini.google.com")) {
            fetchGeminiUsageViaApi(true)
                .then(() => sendResponse({ ok: true, via: "api" }))
                .catch(err => {
                    if (/gemini\.google\.com\/(?:u\/\d+\/)?usage(?:\b|[/?#])/i.test(window.location.href)) {
                        observeAndScrapeStable(scrapeGeminiUsage, { settleMs: 900, maxMs: 9000 });
                        sendResponse({ ok: true, via: "dom" });
                    } else {
                        sendResponse({ ok: false, error: String(err && err.message || err) });
                    }
                });
            return true; // async antwoord
        }
        if (msg.provider === "antigravity" && window.location.href.includes("antigravity.google.com")) {
            fetchAntigravityUsageViaApi(true)
                .then(() => sendResponse({ ok: true, via: "api" }))
                .catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
            return true; // async antwoord
        }
    });
} catch (e) { /* geen extensiecontext */ }

// Watch for DOM changes to scrape data dynamically once loaded
function observeAndScrape(scrapeFn, disconnectOnFound = true) {
    // Run immediately
    scrapeFn();

    // Observe body mutations for async loading contents
    const observer = new MutationObserver((mutations, obs) => {
        const found = scrapeFn();
        if (found && disconnectOnFound) {
            // Stop observing once successfully parsed to save CPU
            obs.disconnect();
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
}


function getZaiDashboardToken() {
    const keys = ["token", "access_token", "accessToken", "ZAI_CHAT_TOKEN"];
    for (const key of keys) {
        const value = localStorage.getItem(key);
        if (value) return value;
    }
    return "";
}

function scrapeZaiUsage() {
    const token = getZaiDashboardToken();
    if (!token) {
        logSync("[Z.Ai] Geen dashboard token gevonden in localStorage.token.");
        return false;
    }
    chrome.runtime.sendMessage({ type: "FETCH_ZAI_USAGE", token })
        .then(res => {
            if (res && res.status === "success") {
                logSync("[Z.Ai] Usage API gesynchroniseerd: " + (res.data && res.data.summary ? res.data.summary : "ok"));
            } else {
                logSync("[Z.Ai] Usage API fout: " + ((res && res.error) || "unknown error"));
            }
        })
        .catch(err => logSync("[Z.Ai] Usage API bericht mislukt: " + (err.message || err)));
    return true;
}

// Scrape Claude's usage limits
// Bewaart het laatst berekende Claude-resultaat tijdens de stabilisatiefase
// (zie observeAndScrapeStable) zodat alleen de finale, stabiele meting verstuurd wordt.
let _claudeStablePayload = null;

/* ==========================================================================
   Claude usage via de officiële JSON-API (snelle pad)
   --------------------------------------------------------------------------
   Claude.ai levert de cijfers zelf via GET /api/organizations/<uuid>/usage:
     { five_hour: { utilization, resets_at }, seven_day: { utilization, resets_at }, ... }
   Dat is onvergelijkbaar veel beter dan de pagina uitlezen:
     - snel        : één request (~0,2s) i.p.v. een zware SPA laten renderen (8-16s)
     - betrouwbaar : geen last van promobanners, DOM-wijzigingen of taalinstellingen
     - exact       : resets_at is een echte tijdstempel i.p.v. geparste tekst
   Werkt op ELKE claude.ai-pagina (same-origin, sessiecookies), dus de usage-pagina
   hoeft niet eens open te staan. DOM-scraping blijft als vangnet bestaan.
   ========================================================================== */
function claudeApi(path) {
    return fetch(path, { credentials: "include", cache: "no-store" })
        .then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status} op ${path}`)));
}

// Kies de abonnements-organisatie (capability "chat"), niet een losse API-org.
function pickClaudeSubscriptionOrg(orgs) {
    if (!Array.isArray(orgs) || !orgs.length) return null;
    const hasChat = orgs.find(o => Array.isArray(o.capabilities) && o.capabilities.includes("chat"));
    return hasChat || orgs[0];
}

/* Rem op automatische metingen. claude.ai is een SPA: bij het wisselen van chat verandert
   de URL, en de URL-watcher zou dan telkens opnieuw meten. Eén meting per minuut is ruim
   voldoende voor een verbruiksdashboard. Een expliciete refresh (force) omzeilt de rem. */
let _lastClaudeApiFetch = 0;
const CLAUDE_API_MIN_INTERVAL_MS = 60000;

function fetchClaudeUsageViaApi(force = false) {
    const now = Date.now();
    if (!force && now - _lastClaudeApiFetch < CLAUDE_API_MIN_INTERVAL_MS) {
        return Promise.resolve(false);   // recent genoeg gemeten
    }
    _lastClaudeApiFetch = now;

    return claudeApi("/api/organizations")
        .then(orgs => {
            const org = pickClaudeSubscriptionOrg(orgs);
            if (!org || !org.uuid) throw new Error("geen bruikbare organisatie gevonden");
            return claudeApi(`/api/organizations/${org.uuid}/usage`);
        })
        .then(u => {
            if (!u || typeof u !== "object") throw new Error("lege usage-respons");
            const fh = u.five_hour || {};
            const sd = u.seven_day || {};
            // utilization = percentage VERBRUIKT; het dashboard rekent in "over".
            const pctSession = typeof fh.utilization === "number" ? Math.max(0, 100 - fh.utilization) : null;
            const pctWeekly  = typeof sd.utilization === "number" ? Math.max(0, 100 - sd.utilization) : null;
            if (pctSession === null && pctWeekly === null) throw new Error("geen utilization-velden");

            const sessionTs = fh.resets_at ? Date.parse(fh.resets_at) : NaN;
            const weeklyTs  = sd.resets_at ? Date.parse(sd.resets_at) : NaN;

            // Usage split (v0.30.0): claude.ai has no per-model split, only shares per surface
            // for the current week and separate weekly limits for single models (e.g. Fable).
            const surfaceNames = { claude_code: "Claude Code", chat: "Chats", cowork: "Cowork", other: "Other" };
            const bd = u && u.seven_day_breakdown;
            const usageBreakdown = bd && Array.isArray(bd.rows) ? {
                rows: bd.rows.filter(r => r && typeof r.percent === "number").map(r => ({ name: surfaceNames[r.key] || r.display_name || r.key, pct: r.percent })),
                since: Date.parse(bd.window_started_at) || null, checkedAt: Date.now()
            } : undefined;
            const scopedWeekly = (Array.isArray(u && u.limits) ? u.limits : [])
                .filter(l => l && l.kind === "weekly_scoped" && l.scope && l.scope.model && typeof l.percent === "number")
                .map(l => ({ name: l.scope.model.display_name || "Model", pctUsed: l.percent, resetsAt: Date.parse(l.resets_at) || null }));

            safeSendMessage({
                type: "SYNC_FROM_TAB",
                provider: "claude",
                data: {
                    pctRemaining: pctSession !== null ? pctSession : 100,
                    pctRemainingWeekly: pctWeekly,
                    // Absolute tijdstempels zijn leidend; de tekstvelden blijven gevuld
                    // zodat oudere weergavecode niets mist.
                    resetSessionAbsoluteTs: isNaN(sessionTs) ? undefined : sessionTs,
                    resetWeeklyAbsoluteTs:  isNaN(weeklyTs)  ? undefined : weeklyTs,
                    resetSession: isNaN(sessionTs) ? "" : `Resets in ${formatMsAsShort(sessionTs - Date.now())}`,
                    resetWeekly:  isNaN(weeklyTs)  ? "" : `Resets ${new Date(weeklyTs).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`,
                    tokensUsed: pctSession !== null ? Math.round(((100 - pctSession) / 100) * 200000) : 0,
                    account: detectClaudeAccount() || undefined,
                    usageBreakdown,
                    scopedWeekly: scopedWeekly.length ? scopedWeekly : undefined,
                    source: "api",
                    summary: `Via API: Sessie=${pctSession}% over, Week=${pctWeekly}% over.`
                }
            });
            logSync(`[Scraper] Claude usage via API: sessie=${pctSession}% over, week=${pctWeekly}% over`);
            return true;
        });
}

/* Draait IN een chatgpt.com-tabblad (v0.27.12). executeScript serialiseert alléén deze
   functie, dus hij mag niets buiten zichzelf gebruiken (bewust gelijk in content.js,
   background.js en app.js). Dezelfde bron die de pagina Settings → Usage zelf gebruikt:
   /backend-api/wham/usage, met het toegangstoken uit de eigen sessie. Het token blijft in
   het tabblad en wordt nergens opgeslagen. */
function chatgptUsageInPageFetch() {
    const getJson = (p, headers) => fetch(p, { credentials: "include", cache: "no-store", headers: headers || {} })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status + " op " + p))));
    const two = (n) => String(n).padStart(2, "0");
    const clock = (ts) => { const d = new Date(ts); return two(d.getHours()) + ":" + two(d.getMinutes()); };
    const day = (ts) => { const d = new Date(ts); return d.getDate() + " " + d.toLocaleString("en-GB", { month: "short" }) + " " + d.getFullYear() + " " + clock(ts); };
    let headers = null;
    return getJson("/api/auth/session")
        .then((s) => {
            if (!s || !s.accessToken) throw new Error("niet ingelogd op chatgpt.com");
            headers = { Authorization: "Bearer " + s.accessToken };
            if (s.account && s.account.id) headers["ChatGPT-Account-Id"] = s.account.id;
            // A cancelled workspace keeps the session; measure an account that still has a subscription.
            return getJson("/backend-api/accounts/check/v4-2023-04-27", { Authorization: headers.Authorization })
                .then((chk) => {
                    const accs = Object.values((chk && chk.accounts) || {});
                    const isActive = (a) => !!(a && a.entitlement && a.entitlement.has_active_subscription);
                    const cur = accs.find(a => a && a.account && a.account.account_id === headers["ChatGPT-Account-Id"]);
                    const alt = accs.find(isActive);
                    if (alt && !isActive(cur) && alt.account && alt.account.account_id) headers["ChatGPT-Account-Id"] = alt.account.account_id;
                }, () => {})
                .then(() => fetch("/backend-api/wham/usage", { credentials: "include", cache: "no-store", headers }))
                .then((r) => {
                    // 402 = no paid plan on any account: the subscription has ended.
                    if (r.status === 402) return { __noSubscription: true };
                    return r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status + " op /backend-api/wham/usage"));
                });
        })
        .then((u) => {
            if (u && u.__noSubscription) return { ok: true, noSubscription: true };
            const rl = (u && u.rate_limit) || {};
            const wins = [rl.primary_window, rl.secondary_window].filter(w => w && typeof w.used_percent === "number");
            const secs = (w) => Number(w.limit_window_seconds) || 0;
            // used_percent = percentage VERBRUIKT; het dashboard rekent in "over".
            const left = (w) => Math.max(0, Math.min(100, Math.round(100 - w.used_percent)));
            const resetTs = (w) => (w.reset_at ? w.reset_at * 1000
                : (typeof w.reset_after_seconds === "number" ? Date.now() + w.reset_after_seconds * 1000 : NaN));
            const five  = wins.find(w => secs(w) > 0 && secs(w) <= 6 * 3600);
            const week  = wins.find(w => secs(w) > 6 * 3600 && secs(w) <= 8 * 86400);
            const month = wins.find(w => secs(w) > 8 * 86400);
            if (!five && !week && !month) throw new Error("geen bekende limietvensters in de respons");

            let data = null;
            if (five || week) {
                const pct5h = five ? left(five) : null;
                const pctWeekly = week ? left(week) : null;
                const ts5h = five ? resetTs(five) : NaN;
                const tsWeek = week ? resetTs(week) : NaN;
                data = {
                    pctRemaining5h: pct5h,
                    pctRemainingWeekly: pctWeekly,
                    // Exacte tijdstippen zijn leidend. De tekst ("Reset 15:23", "Reset 6 Oct 2026
                    // 14:31") is voor dashboards van vóór 0.27.12, die alleen die vorm lezen.
                    reset5hAbsoluteTs: isNaN(ts5h) ? undefined : ts5h,
                    resetWeeklyAbsoluteTs: isNaN(tsWeek) ? undefined : tsWeek,
                    reset5h: isNaN(ts5h) ? "" : "Reset " + clock(ts5h),
                    resetWeekly: isNaN(tsWeek) ? "" : "Reset " + day(tsWeek),
                    pctRemaining: pct5h !== null ? pct5h : pctWeekly,
                    messagesUsed: pct5h !== null ? Math.round(((100 - pct5h) / 100) * 120) : 0,
                    source: "api",
                    summary: `Via API: 5u=${pct5h}% over, week=${pctWeekly}% over.`
                };
            }
            let monthly = null;
            if (month) {
                const tsMonth = resetTs(month);
                monthly = {
                    pctRemainingMonthly: left(month),
                    pctRemaining: left(month),
                    resetMonthlyAbsoluteTs: isNaN(tsMonth) ? undefined : tsMonth,
                    resetMonthly: isNaN(tsMonth) ? "" : "Reset " + day(tsMonth),
                    source: "api",
                    summary: `Via API: ${left(month)}% maandlimiet over.`
                };
            }
            // Resets (v0.28.0): het aantal staat in wham/usage, de verloopdata in een aparte
            // lijst (dezelfde die de Codex-app toont). Alleen lezen; mislukt dit, dan blijft de
            // meting gewoon geldig.
            const rc = u && u.rate_limit_reset_credits;
            if (!data) return { ok: true, data, monthly };
            let extra = Promise.resolve();
            if (rc && typeof rc.available_count === "number") {
                const usableNow = typeof rc.applicable_available_count === "number" ? rc.applicable_available_count : null;
                if (rc.available_count === 0) data.resetCredits = { count: 0, usableNow, items: [], checkedAt: Date.now() };
                else extra = getJson("/backend-api/wham/rate-limit-reset-credits", headers)
                    .then((list) => {
                        const items = ((list && list.credits) || [])
                            .filter(c => c && c.status === "available")
                            .map(c => ({ title: c.title || "", expiresAt: c.expires_at ? Date.parse(c.expires_at) || null : null }))
                            .sort((a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity));
                        data.resetCredits = { count: rc.available_count, usableNow, items, checkedAt: Date.now() };
                    }, () => {
                        data.resetCredits = { count: rc.available_count, usableNow, items: null, checkedAt: Date.now() };
                    });
            }
            // Usage by model (v0.30.0): the same daily report the Codex app shows, per UTC day
            // for the last 7 days. Values are shares of the limit ("percent"). Read only; a
            // failure leaves the measurement valid.
            const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
            const today = Date.now();
            const reportUrl = "/backend-api/wham/usage/daily-token-usage-breakdown?start_date=" + utcDay(today - 6 * 86400000) + "&end_date=" + utcDay(today) + "&group_by=day";
            const breakdown = getJson(reportUrl, headers).then(report => {
                const days = ((report && report.data) || []).map(d => {
                    const totals = Object.create(null);
                    (d.models || []).forEach(m => {
                        if (Number.isFinite(m?.credits) && m.credits > 0) {
                            const model = typeof m.model === "string" && /^[a-z0-9][a-z0-9._:-]{0,79}$/i.test(m.model)
                                ? m.model : "unknown";
                            totals[model] = (totals[model] || 0) + m.credits;
                        }
                    });
                    return { date: d.date, models: totals };
                }).filter(d => typeof d.date === "string");
                data.modelUsage = { days, units: (report && report.units) || "", checkedAt: today };
            }).catch(() => {}); // Optional report; the limits remain usable if it is unavailable.
            return Promise.all([extra, breakdown]).then(() => ({ ok: true, data, monthly }));
        })
        .catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
}

/* ChatGPT-limieten via ChatGPT's eigen API (v0.27.12), net als Claude sinds 0.27.0.
   Werkt op élke chatgpt.com-pagina in ~1s, ongeacht hoe de usage-pagina eruitziet: in
   okt. 2026 verhuisden de limieten naar een ander tabblad en vond de scraper niets meer.
   De pagina uitlezen (scrapeChatGPTUsage) blijft het vangnet. */
const CHATGPT_API_MIN_INTERVAL_MS = 60 * 1000;
let _lastChatGPTApiFetch = 0;

function fetchChatGPTUsageViaApi(force = false) {
    const now = Date.now();
    if (!force && now - _lastChatGPTApiFetch < CHATGPT_API_MIN_INTERVAL_MS) {
        return Promise.resolve(false);   // recent genoeg gemeten
    }
    _lastChatGPTApiFetch = now;
    return chatgptUsageInPageFetch().then((res) => {
        if (!res.ok) throw new Error(res.error);
        if (res.noSubscription) {
            safeSendMessage({ type: "SYNC_FROM_TAB", provider: "chatgpt", data: { noSubscription: true } });
            logSync("[Scraper] ChatGPT: no active subscription");
            return true;
        }
        if (res.data) {
            const account = detectChatGPTAccount();
            safeSendMessage({
                type: "SYNC_FROM_TAB",
                provider: "chatgpt",
                data: Object.assign({}, res.data, { account: account || undefined })
            });
            logSync(`[Scraper] ChatGPT usage via API: 5u=${res.data.pctRemaining5h}% over, week=${res.data.pctRemainingWeekly}% over`);
        }
        if (res.monthly) {
            safeSendMessage({ type: "SYNC_FROM_TAB", provider: "codex", data: res.monthly });
            logSync(`[Scraper] Codex maandlimiet via API: ${res.monthly.pctRemainingMonthly}% over`);
        }
        return true;
    });
}

/* Draait IN een gemini.google.com-tabblad. executeScript serialiseert alléén deze
   functie, dus hij mag niets buiten zichzelf gebruiken (bewust gelijk in content.js,
   background.js en app.js). Leest Google's eigen /usage SSR-data (getUsageInfo)
   met de sessiecookies van de pagina; gebruikt geen DOMParser i.v.m. Trusted Types. */
function geminiUsageInPageFetch() {
    const two = (n) => String(n).padStart(2, "0");
    const clock = (ts) => { const d = new Date(ts); return two(d.getHours()) + ":" + two(d.getMinutes()); };
    const day = (ts) => { const d = new Date(ts); return d.getDate() + " " + d.toLocaleString("en-GB", { month: "short" }) + " " + d.getFullYear() + " " + clock(ts); };
    const TIERS = { TIER1: "Google AI Pro", TIER2: "Google AI Ultra" };
    const parseUsageHtml = (html) => {
        const re = /<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
        let m, viewer = null, usageInfo = null;
        while ((m = re.exec(html)) !== null) {
            const txt = m[1];
            if (!txt.includes("getUsageInfo") && !txt.includes("canSeeUsageLimits")) continue;
            let outer;
            try { outer = JSON.parse(txt); } catch (e) { continue; }
            const events = Array.isArray(outer && outer.events) ? outer.events : [];
            for (const ev of events) {
                if (!ev || typeof ev.chunk !== "string") continue;
                let c = ev.chunk.trim();
                if (c.startsWith(",")) c = c.slice(1);
                if (c.startsWith("[") && !c.endsWith("]")) c += "]";
                let parsed;
                try { parsed = JSON.parse(c); } catch (e) { continue; }
                const items = Array.isArray(parsed) ? parsed : [parsed];
                for (const it of items) {
                    const v = it && it.data && it.data.viewer;
                    if (v && v.status) viewer = v;
                    const ui = v && v.if_can_see_usage_limits && v.if_can_see_usage_limits.rpcs && v.if_can_see_usage_limits.rpcs.getUsageInfo;
                    if (ui && Array.isArray(ui.pools)) usageInfo = ui;
                }
            }
        }
        return { viewer, usageInfo };
    };
    return fetch("/usage", { credentials: "include", cache: "no-store" })
        .then((r) => {
            if (!r.ok) throw new Error("HTTP " + r.status + " op /usage");
            if (r.url && (!r.url.includes("gemini.google.com/") || !r.url.includes("/usage"))) {
                throw new Error("niet ingelogd op gemini.google.com");
            }
            return r.text();
        })
        .then((html) => {
            const { viewer, usageInfo } = parseUsageHtml(html);
            if (!viewer) throw new Error("niet ingelogd op gemini.google.com");
            const gates = (viewer.status && viewer.status.featureGates) || {};
            const attrs = (viewer.status && viewer.status.accountAttributes) || {};
            const hasPaidAttr = !!(attrs.isTier1ConsumerAccount || attrs.isTier2ConsumerAccount || attrs.isTierNeonConsumerAccount || attrs.isDasherAccount);
            if (!usageInfo || !Array.isArray(usageInfo.pools) || !usageInfo.pools.length) {
                if (gates.canSeeUsageLimits === false && !hasPaidAttr) return { ok: true, noSubscription: true };
                throw new Error("geen gebruikslimieten in Gemini-respons");
            }
            const pools = usageInfo.pools;
            const five = pools.find(p => p && p.poolType === "GXU_FIVE_HOURLY" && typeof p.percentageUsed === "number");
            const week = pools.find(p => p && p.poolType === "GXU_WEEKLY" && typeof p.percentageUsed === "number");
            if (!five && !week) {
                if (gates.canSeeUsageLimits === false && !hasPaidAttr) return { ok: true, noSubscription: true };
                throw new Error("geen bekende Gemini-limietvensters");
            }
            const left = (p) => Math.max(0, Math.min(100, 100 - Math.round(p.percentageUsed * 100)));
            const resetTs = (p) => {
                const iso = p && p.gxu && p.gxu.windowRefreshesAt;
                const ts = iso ? Date.parse(iso) : NaN;
                return Number.isFinite(ts) ? ts : NaN;
            };
            const pct5h = five ? left(five) : null;
            const pctWeekly = week ? left(week) : null;
            const ts5h = five ? resetTs(five) : NaN;
            const tsWeek = week ? resetTs(week) : NaN;
            const tier = usageInfo.subscriptionTier || "";
            const plan = TIERS[tier] || (tier ? tier : undefined);
            const limitReached = (pct5h === 0) || (pctWeekly === 0);
            return {
                ok: true,
                data: {
                    pctRemaining5h: pct5h,
                    pctRemainingWeekly: pctWeekly,
                    reset5hAbsoluteTs: Number.isFinite(ts5h) ? ts5h : undefined,
                    resetWeeklyAbsoluteTs: Number.isFinite(tsWeek) ? tsWeek : undefined,
                    reset5h: Number.isFinite(ts5h) ? "Reset " + clock(ts5h) : "",
                    resetWeekly: Number.isFinite(tsWeek) ? "Reset " + day(tsWeek) : "",
                    pctRemaining: pct5h !== null ? pct5h : pctWeekly,
                    limitReached,
                    plan,
                    source: "api",
                    summary: `Via API: 5u=${pct5h}% over, week=${pctWeekly}% over.`
                }
            };
        })
        .catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
}

const GEMINI_API_MIN_INTERVAL_MS = 60 * 1000;
let _lastGeminiApiFetch = 0;

function fetchGeminiUsageViaApi(force = false) {
    const now = Date.now();
    if (!force && now - _lastGeminiApiFetch < GEMINI_API_MIN_INTERVAL_MS) {
        return Promise.resolve(false);
    }
    _lastGeminiApiFetch = now;
    return geminiUsageInPageFetch().then((res) => {
        if (!res.ok) throw new Error(res.error);
        if (res.noSubscription) {
            safeSendMessage({ type: "SYNC_FROM_TAB", provider: "gemini", data: { noSubscription: true } });
            logSync("[Scraper] Gemini: no active subscription");
            return true;
        }
        if (res.data) {
            safeSendMessage({ type: "SYNC_FROM_TAB", provider: "gemini", data: res.data });
            logSync(`[Scraper] Gemini usage via API: 5u=${res.data.pctRemaining5h}% over, week=${res.data.pctRemainingWeekly}% over`);
        }
        return true;
    });
}

/* Draait IN een antigravity.google.com-tabblad. executeScript serialiseert alléén deze
   functie, dus hij mag niets buiten zichzelf gebruiken (bewust gelijk in content.js,
   background.js en app.js). Gebruikt SAPISIDHASH uit de eigen sessiecookies en haalt
   de publieke webclient-sleutel dynamisch uit de pagina (niets opgeslagen of gelogd). */
function antigravityUsageInPageFetch() {
    const two = (n) => String(n).padStart(2, "0");
    const clock = (ts) => { const d = new Date(ts); return two(d.getHours()) + ":" + two(d.getMinutes()); };
    const day = (ts) => { const d = new Date(ts); return d.getDate() + " " + d.toLocaleString("en-GB", { month: "short" }) + " " + d.getFullYear() + " " + clock(ts); };
    const getCookie = (name) => {
        const m = document.cookie.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
        return m ? m[1] : "";
    };
    const sapisid = getCookie("__Secure-3PAPISID") || getCookie("SAPISID");
    if (!sapisid) return Promise.resolve({ ok: false, error: "niet ingelogd op antigravity.google.com" });

    const ts = Math.floor(Date.now() / 1000);
    const enc = new TextEncoder().encode(ts + " " + sapisid + " " + location.origin);
    const authPromise = crypto.subtle.digest("SHA-1", enc).then((buf) => {
        const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
        return "SAPISIDHASH " + ts + "_" + hex;
    });

    const keyPromise = window.__udAgKey
        ? Promise.resolve(window.__udAgKey)
        : fetch("/", { credentials: "include", cache: "no-store" })
            .then((r) => (r.ok ? r.text() : Promise.reject(new Error("HTTP " + r.status + " op /"))))
            .then(async (html) => {
                const direct = html.match(/AIza[0-9A-Za-z_-]{35}/);
                if (direct) { window.__udAgKey = direct[0]; return direct[0]; }
                const urls = [...new Set(html.match(/https:\/\/www\.gstatic\.com\/_\/mss\/boq-jetski\/[^"'\s<>]+/g) || [])].reverse();
                for (const u of urls) {
                    try {
                        const js = await fetch(u, { cache: "force-cache" }).then(r => (r.ok ? r.text() : ""));
                        const m = js.match(/AIza[0-9A-Za-z_-]{35}/);
                        if (m) { window.__udAgKey = m[0]; return m[0]; }
                    } catch (e) {}
                }
                throw new Error("geen client-sleutel gevonden op antigravity.google.com");
            });

    return Promise.all([authPromise, keyPromise]).then(([auth, apiKey]) => {
        const headers = {
            "Content-Type": "application/json+protobuf",
            "X-User-Agent": "grpc-web-javascript/0.1",
            "X-Goog-AuthUser": "0",
            "X-Goog-Api-Key": apiKey,
            "Authorization": auth
        };
        const rpc = (method) => fetch("https://aicode.clients6.google.com/$rpc/google.gca.aicode.v1alpha.JetskiRemoteAgentProxyService/" + method, {
            method: "POST", credentials: "include", cache: "no-store", headers, body: "[]"
        }).then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status + " op " + method))));

        return Promise.all([
            rpc("GetUserQuotaSummary"),
            rpc("GetUserProfile").catch(() => null)
        ]).then(([quota, prof]) => {
            const root = quota && quota[0] && quota[0][0];
            const groups = root && Array.isArray(root[1]) ? root[1] : [];
            if (!groups.length) throw new Error("geen limietgroepen in Antigravity-respons");

            const allEntries = [];
            for (const g of groups) {
                if (Array.isArray(g) && Array.isArray(g[0])) {
                    for (const item of g[0]) {
                        if (Array.isArray(item) && typeof item[0] === "string") allEntries.push(item);
                    }
                }
            }
            const pick = (id) => allEntries.find(e => e[0] === id) || null;
            const pctOf = (e) => (e && typeof e[3] === "number" ? Math.max(0, Math.min(100, Math.round(e[3] * 100))) : null);
            const resetOf = (e) => {
                const raw = e && Array.isArray(e[5]) ? Number(e[5][0]) : NaN;
                return Number.isFinite(raw) && raw > 0 ? raw * 1000 : NaN;
            };

            const g5 = pick("gemini-5h"), gw = pick("gemini-weekly");
            const t5 = pick("3p-5h"), tw = pick("3p-weekly");
            const pct5h = pctOf(g5), pctWeekly = pctOf(gw);
            const ts5h = resetOf(g5), tsWeek = resetOf(gw);
            if (pct5h === null && pctWeekly === null) throw new Error("geen Gemini-limieten in Antigravity-respons");

            const tp5 = pctOf(t5), tpw = pctOf(tw);
            const tpTs5 = resetOf(t5), tpTsW = resetOf(tw);
            const thirdParty = (tp5 !== null || tpw !== null) ? {
                pctRemaining5h: tp5,
                pctRemainingWeekly: tpw,
                reset5hAbsoluteTs: Number.isFinite(tpTs5) ? tpTs5 : undefined,
                resetWeeklyAbsoluteTs: Number.isFinite(tpTsW) ? tpTsW : undefined
            } : undefined;

            const plan = (prof && Array.isArray(prof[1]) && typeof prof[1][1] === "string" && prof[1][1]) || undefined;
            return {
                ok: true,
                data: {
                    pctRemaining5h: pct5h,
                    pctRemainingWeekly: pctWeekly,
                    reset5hAbsoluteTs: Number.isFinite(ts5h) ? ts5h : undefined,
                    resetWeeklyAbsoluteTs: Number.isFinite(tsWeek) ? tsWeek : undefined,
                    reset5h: Number.isFinite(ts5h) ? "Reset " + clock(ts5h) : "",
                    resetWeekly: Number.isFinite(tsWeek) ? "Reset " + day(tsWeek) : "",
                    pctRemaining: pct5h !== null ? pct5h : pctWeekly,
                    thirdParty,
                    plan,
                    source: "api",
                    summary: `Via API: Gemini 5u=${pct5h}% over, week=${pctWeekly}% over` + (thirdParty ? `; 3P 5u=${tp5}%, week=${tpw}%` : "") + "."
                }
            };
        });
    }).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
}

const ANTIGRAVITY_API_MIN_INTERVAL_MS = 60 * 1000;
let _lastAntigravityApiFetch = 0;

function fetchAntigravityUsageViaApi(force = false) {
    const now = Date.now();
    if (!force && now - _lastAntigravityApiFetch < ANTIGRAVITY_API_MIN_INTERVAL_MS) {
        return Promise.resolve(false);
    }
    _lastAntigravityApiFetch = now;
    return antigravityUsageInPageFetch().then((res) => {
        if (!res.ok) throw new Error(res.error);
        if (res.data) {
            safeSendMessage({ type: "SYNC_FROM_TAB", provider: "antigravity", data: res.data });
            logSync(`[Scraper] Antigravity usage via API: Gemini 5u=${res.data.pctRemaining5h}% over, week=${res.data.pctRemainingWeekly}% over`);
        }
        return true;
    });
}

// Vangnet-scraper voor gemini.google.com/usage als het SSR JSON-pad onverhoopt verandert.
let _geminiStablePayload = null;
function scrapeGeminiUsage(commit = true) {
    const items = Array.from(document.querySelectorAll("li, section, div")).filter(el => {
        const txt = (el.innerText || "").trim();
        return txt.length > 8 && txt.length < 280 && /\d+\s*%/.test(txt);
    }).sort((a, b) => (a.innerText || "").length - (b.innerText || "").length);

    let pct5h = null, pctWeekly = null, reset5h = "", resetWeekly = "";
    const parseUsedToLeft = (txt) => {
        const m = extractUsagePercentMatch(txt);
        if (!m) return null;
        const val = parseInt(m[1], 10);
        const lower = txt.toLowerCase();
        const isRem = lower.includes("remaining") || lower.includes("left") || lower.includes("resterend") || lower.includes("over");
        return isRem ? Math.max(0, Math.min(100, val)) : Math.max(0, Math.min(100, 100 - val));
    };
    const extractReset = (txt) => {
        const m = txt.match(/(?:wordt\s+gereset|resets?|herstelt)\b[^\n\r]*/i);
        return m ? m[0].trim() : "";
    };

    for (const el of items) {
        const txt = el.innerText.trim();
        const lower = txt.toLowerCase();
        if (pct5h === null && (lower.includes("huidig gebruik") || lower.includes("current usage") || lower.includes("5-hour") || lower.includes("5 hour"))) {
            const left = parseUsedToLeft(txt);
            if (left !== null) { pct5h = left; reset5h = extractReset(txt); }
        } else if (pctWeekly === null && (lower.includes("wekelijkse limiet") || lower.includes("weekly limit"))) {
            const left = parseUsedToLeft(txt);
            if (left !== null) { pctWeekly = left; resetWeekly = extractReset(txt); }
        }
    }

    if (pct5h !== null || pctWeekly !== null) {
        _geminiStablePayload = {
            pctRemaining5h: pct5h,
            pctRemainingWeekly: pctWeekly,
            reset5h,
            resetWeekly,
            pctRemaining: pct5h !== null ? pct5h : pctWeekly,
            limitReached: (pct5h === 0) || (pctWeekly === 0),
            source: "dom",
            summary: `Gesynchroniseerd: 5u=${pct5h}% over, week=${pctWeekly}% over.`
        };
    }

    if (commit && _geminiStablePayload) {
        const payload = _geminiStablePayload;
        _geminiStablePayload = null;
        safeSendMessage({ type: "SYNC_FROM_TAB", provider: "gemini", data: payload });
        logSync(`[Scraper] Gemini usage uit pagina: 5u=${payload.pctRemaining5h}% over, week=${payload.pctRemainingWeekly}% over`);
        return true;
    }
    return !!_geminiStablePayload;
}

// Vangnet-scraper: "Resets in 2d 1h" / "Resets in 2h 45m" → absoluut tijdstip (ms), anders NaN.
function chatgptRelativeResetTs(text) {
    const m = (text || "").match(/\bin\s+(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i);
    if (!m || !(m[1] || m[2] || m[3])) return NaN;
    return Date.now() + ((parseInt(m[1] || 0) * 24 + parseInt(m[2] || 0)) * 60 + parseInt(m[3] || 0)) * 60000;
}

function formatMsAsShort(ms) {
    const v = Math.max(0, ms);
    const h = Math.floor(v / 3600000);
    const m = Math.floor((v % 3600000) / 60000);
    return h > 0 ? `${h} hr ${m} min` : `${m} min`;
}

// Claude toont soms promotietekst tussen de kop en de echte meter (bv. "temporarily
// boosted... 50% higher"). Zo'n percentage staat NOOIT direct naast "used"/"remaining" —
// geef die combinatie voorrang boven een kaal percentage, zodat promotaal nooit de echte
// meterwaarde overschrijft.
function extractUsagePercentMatch(text) {
    return text.match(/(\d+)\s*%\s*(?:used|verbruikt|remaining|resterend|over|left)/i)
        || text.match(/(\d+)%/);
}

function scrapeClaudeUsage(sendImmediately = true) {
    const pageText = document.body.innerText;
    logSync("[Scraper] Scrapen van Claude usage gestart...");
    
    let pctCurrentSession = null;
    let resetCurrentSessionText = "";
    let pctWeekly = null;
    let resetWeeklyText = "";
    
    const divs = Array.from(document.querySelectorAll('div'));
    
    // Sort candidate elements by length ascending to scan the smallest/most specific nodes first
    const currentSessionCards = divs.filter(el => {
        const txt = el.innerText ? el.innerText.trim() : "";
        const lower = txt.toLowerCase();
        return txt.length > 0 && txt.length < 250 && (
            lower.includes("current session") || lower.includes("lopende sessie")
        ) && !lower.includes("boosted") && !lower.includes("tijdelijk");
    }).sort((a, b) => (a.innerText || "").length - (b.innerText || "").length);

    logSync("[Scraper] Aantal Claude lopende-sessie kaarten: " + currentSessionCards.length);

    currentSessionCards.forEach((card, idx) => {
        const text = card.innerText;
        const lower = text.toLowerCase();
        const pctMatch = extractUsagePercentMatch(text);
        const resetMatch = text.match(/(?:resets?|herstelt)\s*in\s*([^\n\r]+)/i);
        
        if (pctMatch) {
            const val = parseInt(pctMatch[1]);
            const isRemaining = lower.includes("resterend") || lower.includes("remaining");
            pctCurrentSession = isRemaining ? val : Math.max(0, 100 - val);
            
            if (resetMatch) {
                // Remove trailing whitespace or unexpected chars
                resetCurrentSessionText = resetMatch[0].trim();
            }
            logSync(`[Scraper] Claude sessie parse resultaat: percentage=${pctCurrentSession}%, resetVal="${resetCurrentSessionText}"`);
        }
    });

    const weeklyCards = divs.filter(el => {
        const txt = el.innerText ? el.innerText.trim() : "";
        const lower = txt.toLowerCase();
        return txt.length > 0 && txt.length < 350 && (
            lower.includes("all models") || lower.includes("alle modellen") || lower.includes("weekly limits")
        ) && (lower.includes("weekly") || lower.includes("wekelijks") || lower.includes("reset") || lower.includes("used") || lower.includes("verbruikt"))
        // Sluit Claude's promo-banners uit (bv. "temporarily boosted... 50% higher"),
        // die anders per ongeluk als het echte wekelijkse percentage gelezen worden.
        && !lower.includes("boosted") && !lower.includes("tijdelijk") && !lower.includes("higher") && !lower.includes("hoger");
    }).sort((a, b) => (a.innerText || "").length - (b.innerText || "").length);

    logSync("[Scraper] Aantal Claude wekelijkse-limiet kaarten: " + weeklyCards.length);

    weeklyCards.forEach((card, idx) => {
        const text = card.innerText;
        const lower = text.toLowerCase();
        const pctMatch = extractUsagePercentMatch(text);
        const resetMatch = text.match(/resets\s*([\d\w\s.:,\/-]+)/i) || 
                           text.match(/reset\s*([\d\w\s.:,\/-]+)/i) ||
                           text.match(/herstelt\s*([\d\w\s.:,\/-]+)/i) ||
                           text.match(/resets\s+([a-zA-Z]+\s+\d+:\d+\s+[a-zA-Z]+)/i) ||
                           text.match(/resets\s+([a-zA-Z]+)/i) ||
                           text.match(/reset\s+([a-zA-Z]+)/i);
                           
        if (pctMatch) {
            const val = parseInt(pctMatch[1]);
            const isRemaining = lower.includes("resterend") || lower.includes("remaining");
            pctWeekly = isRemaining ? val : Math.max(0, 100 - val);
            
            if (resetMatch) {
                resetWeeklyText = resetMatch[0];
            }
            logSync(`[Scraper] Claude wekelijks parse resultaat: percentage=${pctWeekly}%, resetVal="${resetWeeklyText}"`);
        }
    });

    // Fallback if structured parsing yields nothing: contextual percentage from page text
    if (pctCurrentSession === null) {
        logSync("[Scraper] Geen gestructureerde sessiekaart gevonden. Start paginatekst fallback...");
        const pctMatches = Array.from(pageText.matchAll(/(\d+)%/g));
        if (pctMatches.length > 0) {
            const val = parseInt(pctMatches[0][1]);
            let percentRemaining = 100 - val;
            
            const matchIdx = pageText.indexOf(pctMatches[0][0]);
            const start = Math.max(0, matchIdx - 60);
            const end = Math.min(pageText.length, matchIdx + 60);
            const context = pageText.substring(start, end).toLowerCase();
            
            if (context.includes("resterend") || context.includes("remaining") || context.includes("over") || context.includes("left")) {
                percentRemaining = val;
            } else if (context.includes("used") || context.includes("verbruikt") || context.includes("consumed") || context.includes("of your")) {
                percentRemaining = Math.max(0, 100 - val);
            }
            pctCurrentSession = percentRemaining;
            logSync(`[Scraper] Fallback percentage gevonden: ${pctCurrentSession}%`);
        }
    }

    if (pctCurrentSession !== null || pctWeekly !== null) {
        const account = detectClaudeAccount();

        // Bereken de absolute reset-eindtijd zodat de timer op elk apparaat exact klopt,
        // ongeacht hoe lang geleden de data gescraped werd.
        let resetSessionAbsoluteTs = null;
        if (resetCurrentSessionText) {
            const rs = resetCurrentSessionText.replace(/^(?:resets?|herstelt)\s+in\s+/i, "").trim();
            const hMatch = rs.match(/(\d+)\s*(?:hr|h|uur|u)/i);
            const mMatch = rs.match(/(\d+)\s*(?:min|m)/i);
            let totalMs = 0;
            if (hMatch) totalMs += parseInt(hMatch[1]) * 3600000;
            if (mMatch) totalMs += parseInt(mMatch[1]) * 60000;
            if (totalMs > 0) resetSessionAbsoluteTs = Date.now() + totalMs;
        }

        logSync(`[Scraper] Claude data uitgelezen: Sessie=${pctCurrentSession}%, Week=${pctWeekly}%, ResetAbsoluteTs=${resetSessionAbsoluteTs}, Account="${account}"`);

        const payload = {
            type: "SYNC_FROM_TAB",
            provider: "claude",
            data: {
                pctRemaining: pctCurrentSession !== null ? pctCurrentSession : 100,
                pctRemainingWeekly: pctWeekly,
                resetSession: resetCurrentSessionText,
                resetSessionAbsoluteTs: resetSessionAbsoluteTs || undefined,
                resetWeekly: resetWeeklyText,
                tokensUsed: pctCurrentSession !== null ? Math.round(((100 - pctCurrentSession) / 100) * 200000) : 0,
                account: account || undefined,
                summary: `Gesynchroniseerd: Sessie=${pctCurrentSession}% over, Week=${pctWeekly}% over.`
            }
        };
        _claudeStablePayload = payload;
        if (sendImmediately) safeSendMessage(payload);
        return true;
    }

    // Progress bar fallback
    const progressBars = document.querySelectorAll('progress, [role="progressbar"]');
    if (progressBars.length > 0) {
        const bar = progressBars[0];
        const val = parseFloat(bar.getAttribute("value")) || 0;
        const max = parseFloat(bar.getAttribute("max")) || 100;
        const pctUsed = Math.round((val / max) * 100);
        logSync(`[Scraper] Progressbar fallback gevonden: pctUsed=${pctUsed}%`);

        const fallbackPayload = {
            type: "SYNC_FROM_TAB",
            provider: "claude",
            data: {
                pctRemaining: 100 - pctUsed,
                pctRemainingWeekly: null,
                tokensUsed: Math.round((pctUsed / 100) * 200000),
                summary: `Scraped van progressbar: ${100 - pctUsed}% over.`
            }
        };
        _claudeStablePayload = fallbackPayload;
        if (sendImmediately) safeSendMessage(fallbackPayload);
        return true;
    }

    // sendImmediately===true betekent hier: de finale scan (na settle) leverde geen
    // nieuwe treffer op — val terug op de laatst gebufferde (mogelijk oudere) meting.
    if (sendImmediately && _claudeStablePayload) {
        safeSendMessage(_claudeStablePayload);
        return true;
    }

    return false;
}

// Scrape ChatGPT's Business Analytics
function scrapeChatGPTUsage() {
    const pageText = document.body.innerText;
    logSync("[Scraper] Scrapen van ChatGPT analytics gestart...");
    
    // Look for percentage patterns on the page
    const pctMatches = Array.from(pageText.matchAll(/(\d+)%/g));
    logSync("[Scraper] Percentage-matches op pagina: " + pctMatches.length);
    
    if (pctMatches.length > 0) {
        let pct5h = null;
        let pctWeekly = null;
        let reset5hText = "";
        let resetWeeklyText = "";
        
        // Find individual card container blocks
        const divs = Array.from(document.querySelectorAll('div'));
        const limitCards = divs.filter(el => {
            const txt = el.innerText ? el.innerText.trim() : "";
            const lowerTxt = txt.toLowerCase();
            // De Overview-pagina heeft ook een historietabel "Weekly limits — % of limit
            // used" per periode (met decimalen als 39.5%); dat is geen actuele limiet.
            if (lowerTxt.includes("of limit used") || lowerTxt.includes("period")) return false;
            return txt.length > 0 && txt.length < 350 && (
                lowerTxt.includes("5 uur") ||
                lowerTxt.includes("5-hour") ||
                lowerTxt.includes("5 hour") ||
                lowerTxt.includes("5u") ||
                lowerTxt.includes("5h") ||
                lowerTxt.includes("wekelijks") || 
                lowerTxt.includes("wekelijkse") || 
                lowerTxt.includes("weekly") ||
                lowerTxt.includes("week")
            );
        });
        
        logSync("[Scraper] Aantal kandidaat-limietkaarten gevonden: " + limitCards.length);

        limitCards.forEach((card, idx) => {
            const text = card.innerText.trim().replace(/\n/g, " ");
            const lowerText = text.toLowerCase();
            logSync(`[Scraper] Kaart-kandidaat ${idx + 1} tekst: "${text}"`);
            
            const has5h = lowerText.includes("5 uur") || lowerText.includes("5-hour") || lowerText.includes("5 hour") || lowerText.includes("5u") || lowerText.includes("5h");
            const hasWeekly = lowerText.includes("week") || lowerText.includes("wekelijks") || lowerText.includes("wekelijkse") || lowerText.includes("weekly");
            
            if (has5h && hasWeekly) {
                // Combined card! Split and parse both parts
                const idx5h = Math.max(
                    lowerText.indexOf("5 uur"),
                    lowerText.indexOf("5-hour"),
                    lowerText.indexOf("5u"),
                    lowerText.indexOf("5h")
                );
                const idxW = Math.max(
                    lowerText.indexOf("wekelijks"),
                    lowerText.indexOf("wekelijkse"),
                    lowerText.indexOf("weekly"),
                    lowerText.indexOf("week ")
                );
                
                let part1 = "";
                let part2 = "";
                if (idx5h < idxW) {
                    part1 = text.substring(idx5h, idxW);
                    part2 = text.substring(idxW);
                } else {
                    part1 = text.substring(idxW, idx5h);
                    part2 = text.substring(idx5h);
                }
                
                logSync(`[Scraper] Gecombineerde kaart gesplitst in: Deel1="${part1}", Deel2="${part2}"`);
                
                const isPart1_5h = idx5h < idxW;
                
                // Part 1 Parse
                const pctMatch1 = part1.match(/(\d+)%/);
                const resetMatch1 = part1.match(/(?:reset|herstelt)\s*([\d\w\s.:,\/-]+)/i);
                if (pctMatch1) {
                    const val = parseInt(pctMatch1[1]);
                    const part1Lower = part1.toLowerCase();
                    let pctRemaining = val;
                    if ((part1Lower.includes("used") || part1Lower.includes("gebruikt") || part1Lower.includes("verbruikt")) && 
                        !(part1Lower.includes("resterend") || part1Lower.includes("remaining") || part1Lower.includes("over") || part1Lower.includes("left"))) {
                        pctRemaining = Math.max(0, 100 - val);
                    }
                    const resetVal = resetMatch1 ? resetMatch1[0].replace(/\s+\d+$/, "") : ""; // "Resets in 7d 0h 100% left" → zonder het percentage
                    if (isPart1_5h) {
                        pct5h = pctRemaining;
                        reset5hText = resetVal;
                    } else {
                        pctWeekly = pctRemaining;
                        resetWeeklyText = resetVal;
                    }
                }
                
                // Part 2 Parse
                const pctMatch2 = part2.match(/(\d+)%/);
                const resetMatch2 = part2.match(/(?:reset|herstelt)\s*([\d\w\s.:,\/-]+)/i);
                if (pctMatch2) {
                    const val = parseInt(pctMatch2[1]);
                    const part2Lower = part2.toLowerCase();
                    let pctRemaining = val;
                    if ((part2Lower.includes("used") || part2Lower.includes("gebruikt") || part2Lower.includes("verbruikt")) && 
                        !(part2Lower.includes("resterend") || part2Lower.includes("remaining") || part2Lower.includes("over") || part2Lower.includes("left"))) {
                        pctRemaining = Math.max(0, 100 - val);
                    }
                    const resetVal = resetMatch2 ? resetMatch2[0].replace(/\s+\d+$/, "") : ""; // "Resets in 7d 0h 100% left" → zonder het percentage
                    if (isPart1_5h) {
                        pctWeekly = pctRemaining;
                        resetWeeklyText = resetVal;
                    } else {
                        pct5h = pctRemaining;
                        reset5hText = resetVal;
                    }
                }
            } else {
                // Single limit card
                const pctMatch = text.match(/(\d+)%/);
                const resetMatch = text.match(/(?:reset|herstelt)\s*([\d\w\s.:,\/-]+)/i);
                
                if (pctMatch) {
                    const val = parseInt(pctMatch[1]);
                    let pctRemaining = val;
                    if ((lowerText.includes("used") || lowerText.includes("gebruikt") || lowerText.includes("verbruikt")) && 
                        !(lowerText.includes("resterend") || lowerText.includes("remaining") || lowerText.includes("over") || lowerText.includes("left"))) {
                        pctRemaining = Math.max(0, 100 - val);
                    }
                    const resetVal = resetMatch ? resetMatch[0].replace(/\s+\d+$/, "") : ""; // "Resets in 7d 0h 100% left" → zonder het percentage
                    logSync(`[Scraper] Enkelvoudige kaart parse resultaat: pctRemaining=${pctRemaining}%, resetVal="${resetVal}"`);
                    
                    if (has5h) {
                        pct5h = pctRemaining;
                        reset5hText = resetVal;
                    } else if (hasWeekly) {
                        pctWeekly = pctRemaining;
                        resetWeeklyText = resetVal;
                    }
                }
            }
        });

        if (pct5h !== null || pctWeekly !== null) {
            const account = detectChatGPTAccount();
            logSync(`[Scraper] ChatGPT data succesvol uitgelezen: 5h=${pct5h}%, Account="${account}"`);
            const ts5h = chatgptRelativeResetTs(reset5hText);
            const tsWeek = chatgptRelativeResetTs(resetWeeklyText);

            safeSendMessage({
                type: "SYNC_FROM_TAB",
                provider: "chatgpt",
                data: {
                    pctRemaining5h: pct5h,
                    pctRemainingWeekly: pctWeekly,
                    reset5h: reset5hText,
                    resetWeekly: resetWeeklyText,
                    reset5hAbsoluteTs: isNaN(ts5h) ? undefined : ts5h,
                    resetWeeklyAbsoluteTs: isNaN(tsWeek) ? undefined : tsWeek,
                    pctRemaining: pct5h !== null ? pct5h : pctWeekly,
                    messagesUsed: pct5h !== null ? Math.round(((100 - pct5h)/100) * 120) : 0,
                    account: account || undefined,
                    summary: `Gesynchroniseerd: 5u=${pct5h}% over. ${reset5hText || ""}`
                }
            });
            return true;
        } else {
            logSync("[Scraper] Geen specifieke 5h of Wekelijkse limietkaarten kunnen identificeren.");
        }
    }

    // Fallback: search for numbers of messages sent (original check)
    const msgMatch = pageText.match(/messages\s*sent\s*:\s*(\d+)/i) || 
                     pageText.match(/berichten\s*verzonden\s*:\s*(\d+)/i) ||
                     pageText.match(/total\s*messages\s*:\s*(\d+)/i);
                     
    if (msgMatch) {
        const messagesUsed = parseInt(msgMatch[1]);
        logSync("[Scraper] Fallback matched (berichten verzonden): " + messagesUsed);
        safeSendMessage({
            type: "SYNC_FROM_TAB",
            provider: "chatgpt",
            data: {
                messagesUsed,
                pctRemaining: Math.max(0, 100 - Math.round((messagesUsed / 120) * 100)),
                summary: `Gesynchroniseerd: ${messagesUsed} berichten gebruikt.`
            }
        });
        return true;
    }
    
    return false;
}

// Scrape de Codex maandelijkse gebruikslimiet (apart "Saldo"-blok op de analytics-pagina).
// Voorbeeldtekst: "Maandelijkse gebruikslimiet  95% resterend  Reset 1 jul 2026 23:24"
function scrapeCodexMonthly() {
    const divs = Array.from(document.querySelectorAll('div'));

    // Find the smallest card that shows a MONTHLY limit and also contains a percentage.
    const monthlyCards = divs.filter(el => {
        const txt = el.innerText ? el.innerText.trim() : "";
        const lower = txt.toLowerCase();
        return txt.length > 0 && txt.length < 300 &&
            (lower.includes("maandelijk") || lower.includes("monthly") || lower.includes("per maand") || lower.includes("per month")) &&
            /\d+\s*%/.test(txt);
    }).sort((a, b) => (a.innerText || "").length - (b.innerText || "").length);

    if (monthlyCards.length === 0) {
        return false;
    }

    const text = monthlyCards[0].innerText;
    const lower = text.toLowerCase();
    const pctMatch = text.match(/(\d+)\s*%/);
    if (!pctMatch) return false;

    const val = parseInt(pctMatch[1]);
    const isRemaining = lower.includes("resterend") || lower.includes("remaining") || lower.includes("left") || lower.includes("over");
    const pctRemainingMonthly = isRemaining ? val : Math.max(0, 100 - val);

    // Reset-tekst: "Reset 1 jul 2026 23:24" / "Resets ..." / "Herstelt ..."
    let resetMonthly = "";
    const resetMatch = text.match(/(?:reset|resets|herstelt)\b[^\n\r]*/i);
    if (resetMatch) resetMonthly = resetMatch[0].trim();

    logSync(`[Scraper] Codex maandlimiet uitgelezen: ${pctRemainingMonthly}% over, reset="${resetMonthly}"`);

    safeSendMessage({
        type: "SYNC_FROM_TAB",
        provider: "codex",
        data: {
            pctRemainingMonthly,
            resetMonthly,
            pctRemaining: pctRemainingMonthly,
            summary: `Codex: ${pctRemainingMonthly}% maandlimiet over. ${resetMonthly}`
        }
    });
    return true;
}

// Probeert het ingelogde account (e-mail of naam) te detecteren op claude.ai.
// Returns null if nothing is found - never throw an error.
function detectClaudeAccount() {
    try {
        // Meest specifieke selectors eerst; valt terug op e-mail-patroon in nav-tekst
        const selectors = [
            '[data-testid="user-menu-trigger"] span',
            'button[aria-label*="account"] span',
            'button[aria-label*="profiel"] span',
            'nav [class*="user"] span',
            'header [class*="email"]',
            '[class*="UserMenu"] span',
            '[class*="user-menu"] span',
            '[class*="account-menu"] span',
        ];
        for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (el) {
                const text = (el.innerText || el.textContent || "").trim();
                if (text && text.length < 80 && (text.includes("@") || text.length > 3)) return text;
            }
        }
        // E-mail-patroon scannen in header/nav-tekst
        const navEl = document.querySelector("nav, header");
        if (navEl) {
            const match = (navEl.innerText || "").match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
            if (match) return match[0];
        }
    } catch (e) { /* stil */ }
    return null;
}

// Probeert het ingelogde account (e-mail of naam) te detecteren op chatgpt.com.
function detectChatGPTAccount() {
    try {
        const selectors = [
            '[data-testid="profile-button"] span',
            '[aria-label*="account"] span',
            'nav [class*="username"]',
            'nav [class*="email"]',
            '[class*="UserMenu"] span',
            '[class*="account"] [class*="email"]',
            'a[href*="/profile"] span',
        ];
        for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (el) {
                const text = (el.innerText || el.textContent || "").trim();
                if (text && text.length < 80 && (text.includes("@") || text.length > 3)) return text;
            }
        }
        // Sidebar of nav e-mail-patroon
        const navEl = document.querySelector("nav, aside");
        if (navEl) {
            const match = (navEl.innerText || "").match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
            if (match) return match[0];
        }
    } catch (e) { /* stil */ }
    return null;
}

// Persist scraper events into storage logs
function logSync(message) {
    console.log("[USAGE DASHBOARD Scraper Log]", message);
    if (!isContextValid()) return;
    try {
        chrome.storage.local.get(["lt_sync_logs"], (res) => {
            if (!isContextValid()) return;
            const logs = res.lt_sync_logs || [];
            const timeStr = new Date().toLocaleTimeString("en-GB");
            logs.unshift(`[${timeStr}] ${message}`);
            if (logs.length > 50) logs.pop();
            chrome.storage.local.set({ lt_sync_logs: logs });
        });
    } catch (e) {
        // Context invalidated — stil negeren
    }
}
