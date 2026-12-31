/* ==========================================================================
   USAGE DASHBOARD - BACKGROUND SERVICE WORKER (Manifest V3)
   ========================================================================== */

// Firebase Realtime Database REST-endpoint
const FIREBASE_DB_URL = "https://usage-dashboard-98f1d-default-rtdb.europe-west1.firebasedatabase.app";

// ── Open-source configuratie ──────────────────────────────────────────────
// Pas deze twee regels aan als je een eigen fork host op een andere domein.
// PWA_INVITE_HOST: alleen de hostname (geen https://)
// PWA_INVITE_PATH: het pad naar de app op die host
const PWA_INVITE_HOST = "diederencustomsolutions.github.io";
const PWA_INVITE_PATH = "/usage-dashboard";

// Open the dashboard tab when the user clicks the extension action icon
chrome.action.onClicked.addListener(() => {
    chrome.tabs.create({ url: chrome.runtime.getURL("index.html") });
});

// Initialize storage settings on install
chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.get(["lt_users", "lt_current_user", "lt_profile_id"], (res) => {
        if (!res.lt_users) {
            chrome.storage.local.set({ lt_users: {} });
        }
        // Generate a unique profile ID for this Chrome profile if it does not already have one.
        // This ID is used to namespace data per profile in the shared cloud bin.
        if (!res.lt_profile_id) {
            const profileId = "pid-" + Date.now().toString(36) + "-" + Math.random().toString(36).substr(2, 6);
            chrome.storage.local.set({ lt_profile_id: profileId });
        }
    });
    ensureRemoteRefreshAlarm();
    ensureMetaWatcher();
    checkActiveTabForInvite();
});

// The dashboard's Update button writes the new release into the extension folder and reloads
// the extension. That reload closes the dashboard tab, so reopen it here (only right after such an update).
chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.get(["ud_self_update"], (res) => {
        const update = res.ud_self_update;
        if (!update) return;
        chrome.storage.local.remove("ud_self_update");
        if (!update.ts || Date.now() - update.ts > 3 * 60 * 1000) return;
        chrome.tabs.create({ url: chrome.runtime.getURL(`index.html?updated=${encodeURIComponent(update.to || "")}`) });
    });
});

// Ook bij browser-start opnieuw zetten (service workers worden gesuspend)
chrome.runtime.onStartup.addListener(() => {
    ensureRemoteRefreshAlarm();
    ensureMetaWatcher();
});

/* LIVE REFRESH (v0.28.0): an offscreen document keeps a live stream on the meta node open,
   so a refresh request from the phone arrives within a second instead of on the next
   30s alarm tick. The alarm poll below remains as a fallback. */
function ensureMetaWatcher() {
    if (!chrome.offscreen) return;
    chrome.storage.local.get(["lt_sync_config"], async (res) => {
        const config = res.lt_sync_config;
        if (!config || !config.enabled || !config.binId || !config.pairingKey || !cs2IsFirebase(config)) return;
        try {
            const has = chrome.offscreen.hasDocument ? await chrome.offscreen.hasDocument() : false;
            if (!has) {
                await chrome.offscreen.createDocument({
                    url: "offscreen.html",
                    reasons: ["WORKERS"],
                    justification: "Keep a live connection to the sync database so refresh requests from the phone arrive instantly."
                });
            }
            chrome.runtime.sendMessage({ type: "META_WATCH", url: cs2Url(config.binId, "meta") }).catch(() => {});
        } catch (e) {
            logSync(`[Live Refresh] Listener could not start: ${e.message || e}`);
        }
    });
}

function ensureRemoteRefreshAlarm() {
    if (!chrome.alarms) return;
    chrome.alarms.get("remoteRefreshPoll", (existing) => {
        if (!existing) {
            // Periodically poll for whether the phone requested a refresh.
            // Minimum periodInMinutes is 0.5 (30s) in MV3.
            chrome.alarms.create("remoteRefreshPoll", { periodInMinutes: 0.5, delayInMinutes: 0.1 });
        }
    });
}

if (chrome.alarms && chrome.alarms.onAlarm) {
    chrome.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name === "remoteRefreshPoll") {
            ensureMetaWatcher();
            checkForRemoteRefreshRequestBG();
        }
    });
}

if (chrome.tabs && chrome.tabs.onUpdated) {
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        const candidateUrl = changeInfo.url || tab?.url;
        if (candidateUrl) maybeHandleInviteUrl(tabId, candidateUrl);
    });
}

// Listen for messages from content scripts (scrapers) or the dashboard UI
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "META_CHANGED") {
        checkForRemoteRefreshRequestBG();
        return false;
    } else if (message.type === "SYNC_FROM_TAB") {
        const { provider, data } = message;
        handleTabSync(provider, data)
            .then(() => sendResponse({ status: "success" }))
            .catch(err => sendResponse({ status: "error", error: err.message }));
        return true; // Keep message channel open for async responses
    } else if (message.type === "AUTO_LOG_MESSAGE") {
        const { provider, log } = message;
        handleAutoLog(provider, log)
            .then(() => sendResponse({ status: "success" }))
            .catch(err => sendResponse({ status: "error", error: err.message }));
        return true; // Keep message channel open for async responses
    } else if (message.type === "FETCH_ZAI_USAGE") {
        fetchZaiUsage(message.token)
            .then(data => handleTabSync("zai", data).then(() => data))
            .then(data => sendResponse({ status: "success", data }))
            .catch(err => sendResponse({ status: "error", error: err.message }));
        return true;
    } else if (message.type === "ACCEPT_INVITE") {
        acceptInvite(message, sender)
            .then(() => sendResponse({ status: "success" }))
            .catch(err => sendResponse({ status: "error", error: err.message }));
        return true;
    }
    return false;
});

if (chrome.runtime.onMessageExternal) {
    chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
        const origin = sender && sender.origin ? sender.origin : "";
        if (origin !== "https://diederencustomsolutions.github.io") return false;

        if (message && message.type === "USAGE_DASHBOARD_PING") {
            sendResponse({
                status: "installed",
                version: chrome.runtime.getManifest().version
            });
            return false;
        }

        return false;
    });
}

function checkActiveTabForInvite() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs && tabs[0];
        if (tab && tab.id && tab.url) maybeHandleInviteUrl(tab.id, tab.url);
    });
}

function parseInviteUrl(rawUrl) {
    try {
        const url = new URL(rawUrl);
        if (url.hostname !== PWA_INVITE_HOST) return null;
        if (url.pathname !== PWA_INVITE_PATH && !url.pathname.startsWith(`${PWA_INVITE_PATH}/`)) return null;
        const join = url.searchParams.get("join");
        const key = url.searchParams.get("key");
        const bin = url.searchParams.get("bin");
        if (join !== "1" || !key || !bin) return null;
        return {
            key,
            bin,
            provider: url.searchParams.get("provider") || "npoint",
            from: url.searchParams.get("from") || "A dashboard admin"
        };
    } catch (e) {
        return null;
    }
}

function maybeHandleInviteUrl(tabId, rawUrl) {
    const invite = parseInviteUrl(rawUrl);
    if (!invite || !chrome.scripting || !chrome.scripting.executeScript) return;

    chrome.storage.local.get(["lt_sync_config"], (res) => {
        const existing = res.lt_sync_config;
        if (existing && existing.enabled && existing.binId === invite.bin && existing.pairingKey === invite.key) return;
        invite.replaces = !!(existing && existing.pairingKey);

        chrome.scripting.executeScript({
            target: { tabId },
            func: showInviteOverlay,
            args: [invite]
        }).catch(err => logSync(`[Invite] Overlay injectie mislukt: ${err.message || err}`));
    });
}

function showInviteOverlay(invite) {
    const existing = document.getElementById("usage-dashboard-invite-overlay");
    if (existing) existing.remove();

    const overlay = document.createElement("div");
    overlay.id = "usage-dashboard-invite-overlay";
    overlay.style.cssText = [
        "position:fixed",
        "inset:0",
        "z-index:2147483647",
        "display:flex",
        "align-items:center",
        "justify-content:center",
        "background:rgba(3,7,18,0.78)",
        "backdrop-filter:blur(10px)",
        "font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif"
    ].join(";");

    const card = document.createElement("div");
    card.style.cssText = [
        "width:min(420px,calc(100vw - 32px))",
        "box-sizing:border-box",
        "border-radius:14px",
        "padding:24px",
        "background:linear-gradient(145deg,rgba(10,16,30,.98),rgba(8,11,22,.96))",
        "border:1px solid rgba(34,211,238,.28)",
        "box-shadow:0 24px 80px rgba(0,0,0,.55),0 0 30px rgba(34,211,238,.15)",
        "color:#fff"
    ].join(";");

    const title = document.createElement("h2");
    title.textContent = "Join Usage Dashboard";
    title.style.cssText = "margin:0 0 10px;font-size:20px;line-height:1.2;color:#fff";

    const text = document.createElement("p");
    text.textContent = `${invite.from || "A dashboard admin"} invited you to share Usage Dashboard data. Your Claude and ChatGPT usage will be added to the combined dashboard.`;
    text.style.cssText = "margin:0 0 18px;color:rgba(226,232,240,.82);font-size:14px;line-height:1.55";

    const reloadHint = document.createElement("p");
    reloadHint.textContent = "If this profile still asks for a dashboard login after accepting, reload the Usage Dashboard extension in chrome://extensions and open this invite again.";
    reloadHint.style.cssText = "margin:0 0 18px;color:rgba(245,158,11,.9);font-size:12px;line-height:1.45";

    const label = document.createElement("label");
    label.textContent = "Your name for this profile";
    label.style.cssText = "display:block;margin:0 0 6px;color:rgba(226,232,240,.72);font-size:12px";

    const input = document.createElement("input");
    input.type = "text";
    input.value = "";
    input.placeholder = "e.g. Rob – Personal";
    input.style.cssText = [
        "width:100%",
        "box-sizing:border-box",
        "padding:11px 12px",
        "border-radius:8px",
        "border:1px solid rgba(255,255,255,.12)",
        "background:rgba(0,0,0,.28)",
        "color:#fff",
        "outline:none",
        "font-size:14px",
        "margin-bottom:16px"
    ].join(";");

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:10px;justify-content:flex-end";

    const decline = document.createElement("button");
    decline.type = "button";
    decline.textContent = "Decline";
    decline.style.cssText = "padding:10px 14px;border-radius:8px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.06);color:#e5e7eb;cursor:pointer";
    decline.addEventListener("click", () => overlay.remove());

    const accept = document.createElement("button");
    accept.type = "button";
    accept.textContent = "Accept";
    accept.style.cssText = "padding:10px 16px;border-radius:8px;border:0;background:linear-gradient(135deg,#06b6d4,#6366f1);color:#fff;font-weight:700;cursor:pointer";
    accept.addEventListener("click", () => {
        const labelVal = (input.value || "").trim();
        if (!labelVal) {
            input.style.borderColor = "rgba(239,68,68,.8)";
            input.placeholder = "Please enter your name first";
            input.focus();
            return;
        }
        input.style.borderColor = "";
        if (invite.replaces && !confirm("Replace the current pairing?")) return;
        accept.disabled = true;
        accept.textContent = "Connecting...";
        chrome.runtime.sendMessage({
            type: "ACCEPT_INVITE",
            key: invite.key,
            bin: invite.bin,
            provider: invite.provider || "npoint",
            label: labelVal,
            replace: invite.replaces
        }, (response) => {
            if (response && response.status === "success") {
                overlay.remove();
            } else {
                accept.disabled = false;
                accept.textContent = "Accept";
                alert("Could not join this dashboard. Please try again.");
            }
        });
    });

    actions.append(decline, accept);
    card.append(title, text, reloadHint, label, input, actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    input.focus();
    input.select();
}

function acceptInvite(message, sender) {
    return new Promise((resolve, reject) => {
        const key = message.key;
        const bin = message.bin;
        const provider = message.provider || "npoint";
        const label = (message.label || "").trim() || "Profile";
        if (!key || !bin) {
            reject(new Error("Invite mist key of bin."));
            return;
        }

        chrome.storage.local.get(["lt_profile_id", "lt_users", "lt_sync_config"], (res) => {
            const existing = res.lt_sync_config;
            if (existing && existing.pairingKey && !message.replace && (existing.pairingKey !== key || existing.binId !== bin)) {
                reject(new Error("Already paired."));
                return;
            }
            const profileId = res.lt_profile_id || "pid-" + Date.now().toString(36) + "-" + Math.random().toString(36).substr(2, 6);
            const config = { enabled: true, pairingKey: key, binId: bin, provider };
            const users = res.lt_users || {};
            if (!users[label]) {
                users[label] = createInviteUserProfile();
            }
            chrome.storage.local.set({
                lt_sync_config: config,
                lt_profile_label: label,
                lt_profile_id: profileId,
                lt_users: users,
                lt_current_user: label,
                lt_remembered_login: null
            }, () => {
                const messageText = "Connected! Open Claude.ai or ChatGPT to start syncing your data.";
                if (chrome.notifications && chrome.notifications.create) {
                    chrome.notifications.create({
                        type: "basic",
                        iconUrl: chrome.runtime.getURL("assets/usage-dashboard-logo.svg"),
                        title: "Usage Dashboard connected",
                        message: messageText
                    });
                }
                if (sender && sender.tab && sender.tab.id) {
                    chrome.tabs.update(sender.tab.id, { url: chrome.runtime.getURL("index.html") });
                }
                resolve();
            });
        });
    });
}

function createInviteUserProfile() {
    return {
        passHash: null,
        logs: [],
        threads: [],
        settings: {
            claude: { limitTokens: 200000, windowHours: 5 },
            chatgpt: { limitMessages: 120, windowHours: 3 },
            gemini: { limitMessages: 100, windowHours: 24 }
        },
        syncStatus: { claude: null, chatgpt: null }
    };
}

function findZaiFiveHourLimit(payload) {
    const stack = [payload];
    while (stack.length) {
        const item = stack.pop();
        if (!item || typeof item !== "object") continue;
        if (Array.isArray(item)) { item.forEach(v => stack.push(v)); continue; }
        const type = String(item.type || item.limitType || "").toUpperCase();
        const unit = Number(item.unit);
        const number = Number(item.number);
        if (type === "TOKENS_LIMIT" && unit === 3 && number === 5) return item;
        Object.values(item).forEach(v => { if (v && typeof v === "object") stack.push(v); });
    }
    return null;
}

function fetchZaiUsage(rawToken) {
    const token = String(rawToken || "").trim().replace(/^"|"$/g, "");
    if (!token) return Promise.reject(new Error("Z.Ai token not found in localStorage.token"));
    const authorization = /^Bearer\s+/i.test(token) ? token : "Bearer " + token;
    return fetch("https://chat.z.ai/api/v1/users/user/plan-usage", {
        method: "GET",
        cache: "no-store",
        headers: { "Accept": "application/json", "Authorization": authorization }
    }).then(async response => {
        const text = await response.text();
        let payload = null;
        try { payload = text ? JSON.parse(text) : null; } catch (e) {}
        if (!response.ok) throw new Error("Z.Ai usage API " + response.status + ": " + text.slice(0, 120));
        const fiveHour = findZaiFiveHourLimit(payload);
        if (!fiveHour) throw new Error("Z.Ai 5h TOKENS_LIMIT not found in usage response");
        const usedPercent = Number(fiveHour.usedPercent ?? fiveHour.used_percentage ?? fiveHour.percentUsed ?? fiveHour.usagePercent ?? 0);
        const pctRemaining5h = Math.max(0, Math.min(100, 100 - usedPercent));
        const reset5hAt = Number(fiveHour.resetAt || fiveHour.reset_at || 0) || null;
        return {
            pctRemaining5h,
            pctRemaining: pctRemaining5h,
            usedPercent5h: usedPercent,
            reset5hAt: reset5hAt || undefined,
            reset5h: reset5hAt ? new Date(reset5hAt).toISOString() : undefined,
            summary: "Z.Ai 5h token limit: " + pctRemaining5h + "% remaining" + (reset5hAt ? ", resets " + new Date(reset5hAt).toLocaleString() : "") + "."
        };
    });
}

async function fetchCodexModelUsage(checkedAt) {
    let account;
    try {
        const { ud_codexlog: config } = await chrome.storage.local.get("ud_codexlog");
        if (!config || typeof config.token !== "string" || !config.token.trim() ||
            typeof config.account !== "string" || !config.account.trim()) return {};
        account = config.account.trim();
        const van = new Date(checkedAt - 6 * 86400000).toISOString().slice(0, 10);
        const tot = new Date(checkedAt).toISOString().slice(0, 10);
        const response = await fetch(`http://127.0.0.1:8787/v1/verbruik?van=${van}&tot=${tot}&groep=dag,uur,account,model&bron=codex`, {
            headers: { Authorization: "Bearer " + config.token },
            credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(3000)
        });
        if (!response.ok) return { account };
        const { rijen } = await response.json();
        if (!Array.isArray(rijen)) return { account };
        const byDate = new Map();
        const byHour = new Map();
        const addOutput = (buckets, key, model, output) => {
            if (!buckets.has(key)) buckets.set(key, Object.create(null));
            const models = buckets.get(key);
            models[model] = (models[model] || 0) + output;
        };
        for (const row of rijen) {
            if (!row || row.account !== account || !/^\d{4}-\d{2}-\d{2}$/.test(row.dag) ||
                row.dag < van || row.dag > tot || !Number.isFinite(row.output) || row.output <= 0) continue;
            const model = typeof row.model === "string" && /^[a-z0-9][a-z0-9._:-]{0,79}$/i.test(row.model)
                ? row.model : "unknown";
            const validHour = typeof row.uur === "string" && row.uur.slice(0, 10) === row.dag &&
                /^T(?:[01]\d|2[0-3]):00:00Z$/.test(row.uur.slice(10));
            if (validHour && Date.parse(row.uur) > checkedAt) continue;
            addOutput(byDate, row.dag, model, row.output);
            if (validHour) addOutput(byHour, row.uur, model, row.output);
        }
        const days = [...byDate.keys()].sort().map(date => ({ date, models: byDate.get(date) }));
        const hours = [...byHour.keys()].sort().map(t => ({ t, models: byHour.get(t) }));
        return { account, log: { days, hours, units: "tokens", source: "codex-log", checkedAt,
            ...(/^account[1-9]\d*$/.test(account) ? { account } : {}) } };
    } catch {
        // The optional local service can be unavailable. Keep the ChatGPT measurement.
        return { account };
    }
}

function chatgptLimitRises(previous, current, measuredAt) {
    if (previous.account && current.account && previous.account !== current.account) return [];
    const cutoff = measuredAt - 7 * 86400000;
    const history = previous.modelUsageLimitRises;
    const rises = Array.isArray(history) ? history.filter(rise => rise?.to >= cutoff) : [];
    const from = previous.lastSynced;
    if (!(from >= cutoff && from < measuredAt)) return rises;

    const rise = { from, to: measuredAt };
    for (const [name, pct, reset] of [
        ["week", "pctRemainingWeekly", "resetWeeklyAbsoluteTs"],
        ["fiveHour", "pctRemaining5h", "reset5hAbsoluteTs"]
    ]) {
        if (![previous[pct], current[pct]].every(value => Number.isFinite(value) && value >= 0 && value <= 100)) continue;
        const oldReset = previous[reset], newReset = current[reset];
        if ((oldReset && oldReset <= measuredAt) || (newReset && newReset <= measuredAt) ||
            (oldReset && newReset && Math.abs(oldReset - newReset) > 1000)) continue;
        if (current[pct] < previous[pct]) rise[name] = previous[pct] - current[pct];
    }
    if (rise.week || rise.fiveHour) rises.push(rise);
    return rises.slice(-256);
}

// Handle data scraped from settings/analytics tabs
// Services are measured at the same time (v0.47.2), so results arrive together. Saving is a
// read-modify-write on lt_users: run those one after another, or a result can be lost.
let _tabSyncChain = Promise.resolve();

async function handleTabSync(provider, data) {
    // Registreer succesvolle sync zodat de scrape-fout-timer weet dat er data ontvangen is.
    const receivedAt = Date.now();
    chrome.storage.local.set({ [`lt_sync_done_${provider}`]: receivedAt });
    const codexModel = provider === "chatgpt" && !data.noSubscription ? await fetchCodexModelUsage(receivedAt) : null;
    const run = _tabSyncChain.then(() => saveTabSync(provider, data, receivedAt, codexModel));
    _tabSyncChain = run.catch(() => {});
    return run;
}

function saveTabSync(provider, data, receivedAt, codexModel) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(["lt_users", "lt_current_user"], (res) => {
            const currentUser = res.lt_current_user;
            const users = res.lt_users || {};
            
            if (!currentUser || !users[currentUser]) {
                resolve();
                return;
            }
            
            const user = users[currentUser];
            if (!user.syncStatus) user.syncStatus = {};

            // Subscription ended (ChatGPT 402 on every account): drop the figures so the tile
            // hides, and remember it so a later measurement can bring the tile back.
            if (data && data.noSubscription) {
                user.syncStatus.ended = { ...(user.syncStatus.ended || {}), [provider]: receivedAt };
                user.syncStatus[provider] = null;
                if (provider === "chatgpt") user.syncStatus.codex = null;
                chrome.storage.local.set({ lt_users: users }, () => {
                    broadcastStateUpdate();
                    pushUserDataToCloud(user);
                    resolve();
                });
                return;
            }
            if (user.syncStatus.ended && user.syncStatus.ended[provider]) {
                delete user.syncStatus.ended[provider];
                if (provider === "codex") delete user.syncStatus.ended.chatgpt;
            }

            // Save current timestamp and provider details
            const prevStatus = user.syncStatus[provider] || {};
            // An overlapping ChatGPT measurement may have completed its local fetch first.
            if (provider === "chatgpt" && prevStatus.lastSynced > receivedAt) {
                resolve();
                return;
            }
            user.syncStatus[provider] = {
                lastSynced: receivedAt,
                ...data
            };
            const accountChanged = provider === "chatgpt" && data.account && prevStatus.account && data.account !== prevStatus.account;
            if (provider === "chatgpt") {
                const configuredAccount = codexModel?.account;
                const sameLogAccount = configuredAccount && user.codexModelAccount === configuredAccount;
                const log = codexModel?.log || (sameLogAccount && !accountChanged ? prevStatus.modelUsageLog : null);
                if (log) user.syncStatus.chatgpt.modelUsageLog = log;
                if (configuredAccount) user.codexModelAccount = configuredAccount;
                else delete user.codexModelAccount;
                user.syncStatus.chatgpt.modelUsageLimitRises = chatgptLimitRises(prevStatus, data, receivedAt);
            }
            // De geïnjecteerde API-meting kent het accountlabel niet (die komt uit de DOM).
            // Zonder dit zou de kaart bij elke snelle refresh zijn naam kwijtraken.
            if (!user.syncStatus[provider].account && prevStatus.account) {
                user.syncStatus[provider].account = prevStatus.account;
            }
            // Idem voor de ChatGPT-resets: de terugval-scraper kent ze niet.
            if (!user.syncStatus[provider].resetCredits && prevStatus.resetCredits) {
                user.syncStatus[provider].resetCredits = prevStatus.resetCredits;
            }
            // Idem voor het abonnementstype (bv. Google AI Pro) als een fallback-scrape het niet kent.
            if (!user.syncStatus[provider].plan && prevStatus.plan) {
                user.syncStatus[provider].plan = prevStatus.plan;
            }
            // Same for the usage split (v0.30.0): a fallback scrape or a failed report keeps the last one.
            for (const field of ["modelUsage", "usageBreakdown", "scopedWeekly"]) {
                if (!accountChanged && !user.syncStatus[provider][field] && prevStatus[field]) {
                    user.syncStatus[provider][field] = prevStatus[field];
                }
            }

            // If we scraped actual counts (e.g. messages left or spent percentage), override calculations
            if (provider === "claude" && data.tokensUsed !== undefined) {
                alignRollingLogs(user, "claude", data.tokensUsed);
            } else if (provider === "chatgpt" && data.messagesUsed !== undefined) {
                alignRollingLogs(user, "chatgpt", data.messagesUsed);
            }

            // Same limit as the cloud archive (v0.47.2): unpruned, a measuring Chrome kept 10,000+
            // correction entries (1.6 MB), read and written in full for every measured service.
            user.logs = cs2PruneLogs(user.logs || []);
            chrome.storage.local.set({ lt_users: users }, () => {
                // Broadcast the state update to the dashboard tab
                broadcastStateUpdate();
                // Upload is batched: several services finishing together give one upload.
                pushUserDataToCloud(user);
                resolve();
            });
        });
    });
}

// Handle auto-tracked prompts sent in chat tabs
function handleAutoLog(provider, logData) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(["lt_users", "lt_current_user"], (res) => {
            const currentUser = res.lt_current_user;
            const users = res.lt_users || {};
            
            if (!currentUser || !users[currentUser]) {
                resolve();
                return;
            }
            
            const user = users[currentUser];
            if (!user.logs) user.logs = [];

            // Check if this message was already logged (prevent duplicate entries)
            const duplicate = user.logs.some(l => l.id === logData.id || (Math.abs(l.timestamp - logData.timestamp) < 2000 && l.model === logData.model));
            if (duplicate) {
                resolve();
                return;
            }

            // Log context accumulation for active threads if applicable
            if (logData.threadId && user.threads) {
                const thread = user.threads.find(t => t.id === logData.threadId);
                if (thread) {
                    logData.tokens = logData.tokens + (thread.tokensAccumulated || 0);
                    thread.tokensAccumulated = logData.tokens;
                    thread.messageCount = (thread.messageCount || 0) + 1;
                    thread.lastMessageAt = logData.timestamp;
                }
            }

            user.logs.push(logData);
            if (provider === "zai") {
                if (!user.syncStatus) user.syncStatus = {};
                user.syncStatus[provider] = {
                    ...(user.syncStatus[provider] || {}),
                    lastSynced: Date.now(),
                    summary: "Prompt activity tracked"
                };
            }
            chrome.storage.local.set({ lt_users: users }, () => {
                broadcastStateUpdate();
                // Automatically push data to the cloud in real-time
                pushUserDataToCloud(user)
                    .then(resolve)
                    .catch(reject);
            });
        });
    });
}

// Sync the local log history with scraped limits
function alignRollingLogs(user, model, rawUsed) {
    if (!user.logs) user.logs = [];
    const now = Date.now();
    
    if (model === "chatgpt") {
        const windowMs = (user.settings?.chatgpt?.windowHours || 3) * 60 * 60 * 1000;
        
        // Count how many we currently have logged in the last 3 hours
        const activeLogs = user.logs.filter(l => l.model === "chatgpt" && (now - l.timestamp) < windowMs);
        const diff = rawUsed - activeLogs.length;
        
        // If there's a discrepancy, generate proxy logs to align the numbers
        if (diff > 0) {
            for (let i = 0; i < diff; i++) {
                user.logs.push({
                    id: "sync_gpt_" + now + "_" + i,
                    timestamp: now - (i * 10 * 60 * 1000), // Space them out slightly in the past
                    model: "chatgpt",
                    size: "medium",
                    tokens: 0,
                    threadId: "",
                    note: "Synced status correction"
                });
            }
        }
    } else if (model === "claude") {
        const windowMs = (user.settings?.claude?.windowHours || 5) * 60 * 60 * 1000;
        const activeLogs = user.logs.filter(l => l.model === "claude" && (now - l.timestamp) < windowMs);
        const tokensUsed = activeLogs.reduce((sum, l) => sum + l.tokens, 0);
        
        const diffTokens = rawUsed - tokensUsed;
        if (diffTokens > 2000) {
            // Generate a correction log for tokens
            user.logs.push({
                id: "sync_claude_" + now,
                timestamp: now - 60000,
                model: "claude",
                size: "custom",
                tokens: diffTokens,
                threadId: "",
                note: "Synced status correction"
            });
        }
    }
}

// Helper to broadcast state changes to active extension tabs
function broadcastStateUpdate() {
    chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => {
            // sendMessage geeft een Promise terug in MV3 — .catch() is vereist,
            // try/catch vangt async fouten niet op.
            chrome.tabs.sendMessage(tab.id, { type: "STATE_UPDATED" })
            .catch(() => {}); // Ignore - the tab is not listening (no dashboard tab)
        });
    });
}

/* ==========================================================================
   ENCRYPTION & BACKGROUND CLOUD UPLOAD SERVICE
   ========================================================================== */
const CryptoSync = {
    encrypt(text, key) {
        const textToBytes = new TextEncoder().encode(text);
        const keyBytes = new TextEncoder().encode(key);
        let binaryStr = "";
        for (let i = 0; i < textToBytes.length; i++) {
            const encryptedByte = textToBytes[i] ^ keyBytes[i % keyBytes.length];
            binaryStr += String.fromCharCode(encryptedByte);
        }
        return btoa(binaryStr);
    },

    decrypt(base64Str, key) {
        const binaryStr = atob(base64Str);
        const keyBytes = new TextEncoder().encode(key);
        const decryptedBytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
            decryptedBytes[i] = binaryStr.charCodeAt(i) ^ keyBytes[i % keyBytes.length];
        }
        return new TextDecoder().decode(decryptedBytes);
    }
};

/* ==========================================================================
   SYNC PROVIDER ABSTRACTIE (spiegelt app.js)
   read(binId) -> doc|null, write(binId, doc). De provider wordt uit de
   sync-config gelezen (config.provider), met npoint als veilige standaard.
   ========================================================================== */
function relayAttempt(fn, attempts = 3, delayMs = 700) {
    return fn().catch(err => {
        if (attempts <= 1) throw err;
        return new Promise(r => setTimeout(r, delayMs)).then(() => relayAttempt(fn, attempts - 1, delayMs));
    });
}

const SYNC_PROVIDERS = {
    npoint: {
        id: "npoint",
        read(binId) {
            // 3 attempts; only return null if all fail.
            return relayAttempt(() => fetch(`https://api.npoint.io/${binId}?nocache=${Date.now()}`, {
                cache: "no-store",
                headers: {
                    "Cache-Control": "no-cache, no-store, must-revalidate",
                    "Pragma": "no-cache"
                }
            }).then(r => { if (!r.ok) throw new Error("relay " + r.status); return r.json(); }))
            .catch(() => null);
        },
        write(binId, doc) {
            return relayAttempt(() => fetch(`https://api.npoint.io/${binId}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(doc)
            }).then(res => { if (!res.ok) throw new Error(`HTTP Fout: ${res.status}`); return true; }));
        }
    },

    firebase: {
        id: "firebase",
        read(binId) {
            return fetch(`${FIREBASE_DB_URL}/profiles/${binId}.json?nocache=${Date.now()}`, {
                cache: "no-store"
            }).then(r => {
                if (!r.ok) throw new Error(`Firebase read fout: ${r.status}`);
                return r.json();
            }).catch(() => null);
        },
        write(binId, doc) {
            return fetch(`${FIREBASE_DB_URL}/profiles/${binId}.json`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(doc)
            }).then(res => {
                if (!res.ok) throw new Error(`Firebase write fout: ${res.status}`);
                return true;
            });
        }
    }
};
function syncRelay(config) {
    const id = (config && config.provider && SYNC_PROVIDERS[config.provider]) ? config.provider : "npoint";
    return SYNC_PROVIDERS[id];
}

/* ==========================================================================
   CLOUDSTORE V2 — gesplitst datamodel (Fase 3). Spiegelt app.js exact.
   Node-layout onder profiles/<binId>/:
     meta          -> enc({ dashboardConfig, refresh*, schema:2 })   [gedeeld, ETag-bewaakt]
     status/<pid>  -> enc({ label, syncStatus, lastSeen, pcOnline, lastError })  [per profiel, ETag-RMW]
     archive/<pid> -> enc({ logs, threads })                          [per profiel, plain PUT]
     data          -> LEGACY slim blob (overgang; geen logs/threads)  [oude clients]
   Alleen Firebase gebruikt de split; npoint blijft het oude enkel-blob model.
   ========================================================================== */
const CS2_SCHEMA = 2;
const CS2_LOG_RETENTION_DAYS = 90;
const CS2_LOG_MAX = 2000;          // harde bovengrens logs per profiel
const CS2_WRITE_LEGACY = true;     // schrijf ook de oude blob zolang niet alle clients v2 zijn

function cs2IsFirebase(config) { return !!(config && config.provider === "firebase"); }
function cs2Url(binId, sub) { return `${FIREBASE_DB_URL}/profiles/${binId}/${sub}.json`; }

// Houd alleen logs binnen het retentievenster + cap op de nieuwste CS2_LOG_MAX.
function cs2PruneLogs(logs) {
    if (!Array.isArray(logs)) return [];
    const cutoff = Date.now() - CS2_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    let out = logs.filter(l => l && typeof l.timestamp === "number" && l.timestamp >= cutoff);
    if (out.length > CS2_LOG_MAX) out = out.slice(out.length - CS2_LOG_MAX);
    return out;
}

// Lees één versleutelde node -> {obj, etag}. obj = {} als afwezig/onleesbaar.
function cs2ReadEnc(config, sub) {
    return fetch(cs2Url(config.binId, sub) + `?nocache=${Date.now()}`, {
        cache: "no-store",
        headers: { "X-Firebase-ETag": "true" }
    }).then(r => {
        const etag = r.headers.get("ETag");
        return r.json().then(raw => {
            let obj = {};
            if (raw && raw.data) { try { obj = JSON.parse(CryptoSync.decrypt(raw.data, config.pairingKey)); } catch (e) {} }
            return { obj, etag };
        }).catch(() => ({ obj: {}, etag }));
    });
}

// Schrijf versleutelde node. etag null -> onvoorwaardelijk. -> {ok}|{conflict}
function cs2WriteEnc(config, sub, obj, etag) {
    const headers = { "Content-Type": "application/json" };
    if (etag) headers["if-match"] = etag;
    const body = JSON.stringify({ data: CryptoSync.encrypt(JSON.stringify(obj), config.pairingKey) });
    return fetch(cs2Url(config.binId, sub), { method: "PUT", headers, body }).then(r => {
        if (r.status === 412) return { conflict: true };   // race → cs2UpdateEnc herleest + retry
        if (!r.ok) throw new Error("cs2 write " + r.status);
        return { ok: true };
    }).catch(err => {
        // Vangnet: faalt de conditionele write door een netwerk/CORS-fout (géén 412),
        // schrijf dan onvoorwaardelijk zodat data niet stil verloren gaat.
        if (!etag) throw err;
        return fetch(cs2Url(config.binId, sub), { method: "PUT", headers: { "Content-Type": "application/json" }, body })
            .then(r2 => { if (!r2.ok) throw new Error("cs2 write(uncond) " + r2.status); return { ok: true }; });
    });
}

// ETag read-modify-write op een versleutelde node, retry bij 412 (race).
// v0.33.2: never let an older measurement replace a newer one. Per provider the
// entry with the highest lastSynced wins (out-of-order reads/uploads).
function cs2NewerSyncStatus(oldS, newS) {
    const out = Object.assign({}, newS || {});
    for (const k of Object.keys(oldS || {})) {
        const o = oldS[k], n = out[k];
        // A newer "subscription ended" mark wins over older figures.
        const endedAt = (out.ended && out.ended[k]) || (k === "codex" && out.ended && out.ended.chatgpt) || 0;
        if (!n && endedAt > ((o && o.lastSynced) || 0)) continue;
        if (o && (!n || (o.lastSynced || 0) > (n.lastSynced || 0))) out[k] = o;
    }
    return out;
}

// A mutator may return CS2_SKIP: nothing to change, so no write.
const CS2_SKIP = Symbol("cs2-skip");
function cs2UpdateEnc(config, sub, mutator, attempts = 5, read = cs2ReadEnc(config, sub)) {
    return read.then(({ obj, etag }) => {
        const next = mutator(Object.assign({}, obj)) || obj;
        if (next === CS2_SKIP) return { ok: true, skipped: true };
        return cs2WriteEnc(config, sub, next, etag).then(res => {
            if (res && res.conflict && attempts > 1) return cs2UpdateEnc(config, sub, mutator, attempts - 1);
            return res;
        });
    });
}

// Plain overschrijf (volledige inhoud bekend, geen RMW nodig) — voor archive.
function cs2PutEnc(config, sub, obj) {
    return cs2WriteEnc(config, sub, obj, null).then(() => true);
}

// Lees de hele status-collectie -> {pid: statusObj}.
function cs2ReadStatusAll(config) {
    return fetch(cs2Url(config.binId, "status") + `?nocache=${Date.now()}`, { cache: "no-store" })
        .then(r => r.ok ? r.json() : null)
        .then(coll => {
            const profiles = {};
            if (coll) for (const pid of Object.keys(coll)) {
                const node = coll[pid];
                if (node && node.data) { try { profiles[pid] = JSON.parse(CryptoSync.decrypt(node.data, config.pairingKey)); } catch (e) {} }
            }
            return profiles;
        }).catch(() => ({}));
}

// Bouw de slim legacy-blob (zonder logs/threads) voor niet-geüpgradede clients.
function cs2LegacyBlobMutator(profileId, profileLabel, syncStatus) {
    return (doc) => {
        if (!doc.profiles) doc.profiles = {};
        doc.profiles[profileId] = { label: profileLabel, syncStatus: syncStatus || {}, lastSeen: Date.now() };
        doc.syncStatus = syncStatus || {};
        doc.refreshRequested = false;
        doc.refreshRequestedAt = null;
        // doc.dashboardConfig blijft staan (gedeeld); logs/threads bewust weggelaten.
        return doc;
    };
}

function logSync(message) {
    console.log("[USAGE DASHBOARD Background Sync Log]", message);
    chrome.storage.local.get(["lt_sync_logs"], (res) => {
        const logs = res.lt_sync_logs || [];
        const timeStr = new Date().toLocaleTimeString("en-GB");
        logs.unshift(`[${timeStr}] ${message}`);
        if (logs.length > 50) logs.pop();
        chrome.storage.local.set({ lt_sync_logs: logs });
    });
}

// =================================================================
// Remote refresh listener (draait in service worker, werkt ook als
// het dashboardtabblad niet open is).
// Throttle wordt opgeslagen in chrome.storage.local zodat het
// SW-restarts overleeft — voorkomt dubbele scrape-triggers.
// =================================================================
let _lastHandledReqMem = 0;

function checkForRemoteRefreshRequestBG() {
    chrome.storage.local.get(["lt_sync_config", "lt_last_bg_scrape", "lt_last_handled_refresh_at", "lt_profile_id", "lt_profile_label", "lt_users", "lt_current_user"], (res) => {
        const config = res.lt_sync_config;
        if (!config || !config.enabled || !config.binId || !config.pairingKey) return;

        const profileId    = res.lt_profile_id    || "default";
        const profileLabel = res.lt_profile_label || "Profile";

        // Heartbeat: schrijf lastSeen naar de bin elke ~5 minuten (onafhankelijk van scrape-throttle).
        maybeWriteHeartbeat(config, profileId, profileLabel);

        // Short guard against double triggers (survives SW restarts). Which request was
        // already answered is tracked per request below, so no long throttle is needed.
        const lastTrigger = res.lt_last_bg_scrape || 0;
        if (Date.now() - lastTrigger < 5000) return;
        const lastHandled = res.lt_last_handled_refresh_at || 0;

        // Lees de refresh-vlaggen: V2 uit de meta-node, legacy uit de root-blob.
        const readFlags = cs2IsFirebase(config)
            ? cs2ReadEnc(config, "meta").then(({ obj }) => obj)
            : syncRelay(config).read(config.binId).then(data => {
                if (!data || !data.data) return null;
                try { return JSON.parse(CryptoSync.decrypt(data.data, config.pairingKey)); }
                catch (e) { logSync(`[Remote Poll BG] decrypt mislukt: ${e.message || e}`); return null; }
              });

        readFlags.then(flags => {
            // A request is identified by its timestamp. The first profile to finish clears
            // refreshRequested but keeps refreshRequestedAt, so every other profile still
            // answers the same request once (v0.28.0: previously only one PC refreshed).
            const reqTime = (flags && flags.refreshRequestedAt) || 0;
            if (!reqTime || reqTime <= lastHandled || reqTime <= _lastHandledReqMem) return;
            // Ignore requests older than 2 minutes (old loops)
            if (Date.now() - reqTime >= 120000) {
                if (flags.refreshRequested === true) resetRemoteRefreshRequestFlagBG(config);
                return;
            }

            // Two change events often arrive together; both read storage before either wrote it,
            // so every request was measured twice. This in-memory check runs synchronously.
            _lastHandledReqMem = reqTime;
            // Remember trigger time and the answered request (survives SW suspend/restart)
            chrome.storage.local.set({ lt_last_bg_scrape: Date.now(), lt_last_handled_refresh_at: reqTime });

            // Claim het verzoek (V2: meta ETag-RMW maakt de claim atomair; legacy: root-blob).
            if (cs2IsFirebase(config)) {
                cs2UpdateEnc(config, "meta", (m) => {
                    m.refreshClaimedBy = profileId; m.refreshClaimedAt = Date.now(); return m;
                }).catch(() => {});
            } else {
                const claimDoc = Object.assign({}, flags, { refreshClaimedBy: profileId, refreshClaimedAt: Date.now() });
                const claimEnc = CryptoSync.encrypt(JSON.stringify(claimDoc), config.pairingKey);
                syncRelay(config).write(config.binId, { data: claimEnc }).catch(() => {});
            }

            // Only measure providers this profile has ever delivered data for; opening hidden
            // tabs for services this profile is not logged in to cost 16-20s and an error.
            const user = (res.lt_users || {})[res.lt_current_user] || {};
            // An empty entry (null) means this profile never got figures for that service (no
            // subscription, e.g. Kevin has no Claude): measuring it only opens heavy pages and logs errors.
            // Ended subscriptions stay on the list: a renewed plan then shows up again by itself.
            const ended = (user.syncStatus && user.syncStatus.ended) || {};
            const known = ["claude", "chatgpt", "zai", "gemini", "antigravity"].filter(p => (user.syncStatus || {})[p] || ended[p]);
            // Providers switched off in Settings (shared dashboardConfig) are never measured.
            const off = (flags && flags.dashboardConfig && flags.dashboardConfig.providersOff) || {};
            const providers = (known.length ? known : ["claude", "chatgpt", "zai", "gemini", "antigravity"]).filter(p => !off[p]);
            if (!providers.length) return;
            logSync(`[Cloud Remote BG] Phone requested a refresh ${Math.round((Date.now() - reqTime) / 1000)}s ago — measuring: ${providers.join(", ")}.`);
            // All at once (v0.47.2); saving is queued in handleTabSync.
            providers.forEach((p) => triggerScrapeFromBackground(p, config, profileId, profileLabel));
        })
        .catch(() => { /* stil */ });
    });
}

/* ==========================================================================
   CLAUDE VERVERSEN ZONDER TABBLAD-CIRCUS  (v0.27.1)
   Zelfde ladder als in app.js (bewust gedupliceerd, net als de cs2*-helpers, omdat
   service worker en dashboardpagina geen code delen):
     1. bericht aan het content script  2. injectie  3. usage-tab herladen
     4. pas als laatste een tijdelijk achtergrondtabblad
   In v0.27.0 sprong dit na een extensie-update meteen naar 4, omdat het content script
   in een reeds open tabblad dan ongeldig is en niet meer antwoordt.
   ========================================================================== */

// Draait IN het claude.ai-tabblad; mag niets buiten zichzelf gebruiken (executeScript
// serialiseert alleen deze functie). Levert het formaat op dat handleTabSync verwacht.
function claudeUsageInPageFetch() {
    const get = (p) => fetch(p, { credentials: "include", cache: "no-store" })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status + " op " + p))));
    const short = (ms) => {
        const v = Math.max(0, ms), h = Math.floor(v / 3600000), m = Math.floor((v % 3600000) / 60000);
        return h > 0 ? `${h} hr ${m} min` : `${m} min`;
    };
    return get("/api/organizations")
        .then((orgs) => {
            const list = Array.isArray(orgs) ? orgs : [];
            const org = list.find(o => Array.isArray(o.capabilities) && o.capabilities.includes("chat")) || list[0];
            if (!org || !org.uuid) throw new Error("geen bruikbare organisatie gevonden");
            return get("/api/organizations/" + org.uuid + "/usage");
        })
        .then((u) => {
            const fh = (u && u.five_hour) || {}, sd = (u && u.seven_day) || {};
            const pctSession = typeof fh.utilization === "number" ? Math.max(0, 100 - fh.utilization) : null;
            const pctWeekly  = typeof sd.utilization === "number" ? Math.max(0, 100 - sd.utilization) : null;
            if (pctSession === null && pctWeekly === null) throw new Error("geen utilization-velden");
            const sTs = fh.resets_at ? Date.parse(fh.resets_at) : NaN;
            const wTs = sd.resets_at ? Date.parse(sd.resets_at) : NaN;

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
            return { ok: true, data: {
                pctRemaining: pctSession !== null ? pctSession : 100,
                pctRemainingWeekly: pctWeekly,
                resetSessionAbsoluteTs: isNaN(sTs) ? undefined : sTs,
                resetWeeklyAbsoluteTs:  isNaN(wTs) ? undefined : wTs,
                resetSession: isNaN(sTs) ? "" : "Resets in " + short(sTs - Date.now()),
                resetWeekly:  isNaN(wTs) ? "" : "Resets " + new Date(wTs).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }),
                tokensUsed: pctSession !== null ? Math.round(((100 - pctSession) / 100) * 200000) : 0,
                usageBreakdown,
                scopedWeekly: scopedWeekly.length ? scopedWeekly : undefined,
                source: "api",
                summary: `Via API: Sessie=${pctSession}% over, Week=${pctWeekly}% over.`
            }};
        })
        .catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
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

function refreshViaOpenTabs(provider, tabs, hooks) {
    const h = hooks || {};
    const isUsageUrl = (url) => !!url && (url.includes("settings/usage") || /gemini\.google\.com\/(?:u\/\d+\/)?usage(?:\b|[/?#])/i.test(url));
    // Eerst de usage-pagina (mag desnoods herladen), dan het actieve tabblad, dan de rest.
    const ordered = (tabs || []).slice().sort((a, b) => {
        const score = (t) => (isUsageUrl(t.url) ? 2 : 0) + (t.active ? 1 : 0);
        return score(b) - score(a);
    });
    if (!ordered.length) { if (h.onNewTab) h.onNewTab(); return; }

    let settled = false;
    const finish = () => { if (settled) return true; settled = true; return false; };

    const lastResort = () => {
        if (settled) return;
        const usageTab = ordered.find(t => isUsageUrl(t.url));
        if (usageTab) {
            settled = true;
            // Herladen laat het tabblad staan waar het staat (incl. tabgroep).
            chrome.tabs.reload(usageTab.id, {}, () => { void chrome.runtime.lastError; });
        } else {
            settled = true;
            if (h.onNewTab) h.onNewTab();
        }
    };

    const inPageFn = provider === "chatgpt" ? chatgptUsageInPageFetch
        : provider === "gemini" ? geminiUsageInPageFetch
        : provider === "antigravity" ? antigravityUsageInPageFetch
        : claudeUsageInPageFetch;

    let injecting = false;
    const injectInto = (idx) => {
        if (settled) return;
        if (idx === 0) { if (injecting) return; injecting = true; }
        if (idx >= ordered.length || !chrome.scripting) { lastResort(); return; }
        chrome.scripting.executeScript(
            { target: { tabId: ordered[idx].id }, func: inPageFn },
            (results) => {
                if (chrome.runtime.lastError) { void chrome.runtime.lastError; injectInto(idx + 1); return; }
                const res = results && results[0] && results[0].result;
                if (!res || !res.ok || !(res.data || res.monthly || res.noSubscription)) { injectInto(idx + 1); return; }
                if (finish()) return;
                // Na elkaar: handleTabSync doet lezen-wijzigen-schrijven op dezelfde opslag.
                (res.noSubscription ? handleTabSync(provider, { noSubscription: true })
                    : res.data ? handleTabSync(provider, res.data) : Promise.resolve())
                    .then(() => (res.monthly ? handleTabSync("codex", res.monthly) : null))
                    .catch(() => {});
            }
        );
    };

    let pending = ordered.length;
    ordered.forEach((t) => {
        chrome.tabs.sendMessage(t.id, { type: "REFRESH_NOW", provider }, (resp) => {
            void chrome.runtime.lastError;   // ongeldig/ontbrekend content script: negeren
            pending--;
            if (resp && resp.ok) { finish(); return; }
            if (pending <= 0) injectInto(0);
        });
    });
    // Vangnet als een callback nooit terugkomt (bevroren/discarded tabblad).
    setTimeout(() => { if (!settled) injectInto(0); }, 1200);
}

function triggerScrapeFromBackground(provider, config, profileId, profileLabel) {
    const providerTargets = {
        claude: { queryPattern: "*://*.claude.ai/*", fallbackUrl: "https://claude.ai/settings/usage", matchPart: "settings/usage", name: "Claude.ai" },
        chatgpt: { queryPattern: "*://*.chatgpt.com/*", fallbackUrl: "https://chatgpt.com/settings/usage?tab=overview", matchPart: "settings/usage", name: "ChatGPT" },
        gemini: { queryPattern: "*://gemini.google.com/*", fallbackUrl: "https://gemini.google.com/usage", matchPart: "/usage", name: "Gemini" },
        antigravity: { queryPattern: "*://antigravity.google.com/*", fallbackUrl: "https://antigravity.google.com/robots.txt", matchPart: "antigravity.google.com", name: "Antigravity" },
        zai: { queryPattern: "*://z.ai/*", fallbackUrl: "https://z.ai/manage-apikey/coding-plan/personal/usage", matchPart: "coding-plan/personal/usage", name: "Z.Ai" }
    };
    const target = providerTargets[provider] || providerTargets.chatgpt;
    const { queryPattern, fallbackUrl, matchPart } = target;
    const scrapeStartKey = `lt_scrape_started_${provider}`;
    const scrapeDoneKey  = `lt_sync_done_${provider}`;

    // Traag pad: onzichtbaar tabblad openen, laten meten door het content script, sluiten.
    function openScrapeTab() {
        const startTs = Date.now();
        chrome.storage.local.set({ [scrapeStartKey]: startTs });

        chrome.tabs.create({ url: fallbackUrl, active: false }, (newTab) => {
            if (!newTab) return;
            // Achtergrondtabs worden door Chrome getroteld (throttled timers/rendering),
            // en claude.ai is sinds de UI-redesign een zware SPA. 8.5s was te kort en ving
            // vaak een stale/tussentijds getal — daarom nu ruim de tijd.
            setTimeout(() => {
                try { chrome.tabs.remove(newTab.id); } catch (e) { /* ignore */ }
            }, 16000);

            // Schrijf een fout naar de bin als er na 20s geen sync-bericht ontvangen is.
            setTimeout(() => {
                chrome.storage.local.get([scrapeStartKey, scrapeDoneKey], (r) => {
                    const started = r[scrapeStartKey] || 0;
                    const done    = r[scrapeDoneKey]  || 0;
                    // Alleen fout schrijven als dit nog steeds de recentste scrape-poging is
                    // en er géén sync ontvangen is ná het starten.
                    if (started === startTs && done < startTs && config && profileId) {
                        const provName = target.name;
                        writeLastError(config, profileId, profileLabel || "Profile", provider,
                            `No data received — check if logged in to ${provName} on this Chrome profile`);
                    }
                });
            }, 20000);
        });
    }

    chrome.tabs.query({ url: queryPattern }, (tabs) => {
        // Claude: altijd een tabblad gebruiken dat de gebruiker al open heeft staan —
        // messaging, dan injectie, dan herladen. Pas als er geen claude.ai-tab is,
        // openen we een tijdelijk achtergrondtabblad. Zie refreshViaOpenTabs.
        // ChatGPT gaat sinds 0.27.12 dezelfde weg (eigen usage-API).
        if ((provider === "claude" || provider === "chatgpt" || provider === "gemini" || provider === "antigravity") && tabs && tabs.length) {
            refreshViaOpenTabs(provider, tabs, { onNewTab: openScrapeTab });
            return;
        }

        const existingTab = (tabs || []).find(t => t.url && t.url.includes(matchPart));
        if (existingTab) {
            // Stille reload — gebruiker blijft op huidige tab
            chrome.tabs.reload(existingTab.id);
        } else {
            openScrapeTab();
        }
    });
}

function resetRemoteRefreshRequestFlagBG(config) {
    // V2 (Firebase): wis alleen de refresh-vlag in de gedeelde meta-node (+ legacy blob).
    if (cs2IsFirebase(config)) {
        cs2UpdateEnc(config, "meta", (m) => {
            m.refreshRequested = false; m.refreshRequestedAt = null;
            m.refreshClaimedBy = null; m.refreshClaimedAt = null;
            return m;
        }).catch(() => {});
        if (CS2_WRITE_LEGACY) {
            cs2UpdateEnc(config, "data", (doc) => {
                doc.refreshRequested = false; doc.refreshRequestedAt = null; return doc;
            }).catch(() => {});
        }
        return;
    }

    // Legacy (npoint): enkel-blob RMW met eigen profiel-slice.
    chrome.storage.local.get(["lt_users", "lt_current_user", "lt_profile_id", "lt_profile_label"], (res) => {
        const user = (res.lt_users || {})[res.lt_current_user];
        if (!user) return;

        const profileId    = res.lt_profile_id    || "default";
        const profileLabel = res.lt_profile_label || "Profile";

        syncRelay(config).read(config.binId)
        .then(existing => {
            let cloudDoc = {};
            if (existing && existing.data) {
                try { cloudDoc = JSON.parse(CryptoSync.decrypt(existing.data, config.pairingKey)); } catch (e) {}
            }
            if (!cloudDoc.profiles) cloudDoc.profiles = {};
            cloudDoc.profiles[profileId] = { label: profileLabel, syncStatus: user.syncStatus || {}, lastSeen: Date.now() };
            cloudDoc.logs = user.logs || [];
            cloudDoc.threads = user.threads || [];
            cloudDoc.settings = user.settings || {};
            cloudDoc.syncStatus = user.syncStatus || {};
            cloudDoc.refreshRequested = false;
            cloudDoc.refreshRequestedAt = null;
            const encryptedStr = CryptoSync.encrypt(JSON.stringify(cloudDoc), config.pairingKey);
            return syncRelay(config).write(config.binId, { data: encryptedStr });
        })
        .catch(() => {});
    });
}

// Schrijft een heartbeat (lastSeen) naar de bin, maximaal eens per 4 minuten.
// Zorgt dat de PWA weet of de PC actief is, ook als er niets gescraped wordt.
function maybeWriteHeartbeat(config, profileId, profileLabel) {
    chrome.storage.local.get(["lt_last_heartbeat"], (res) => {
        if (Date.now() - (res.lt_last_heartbeat || 0) < 4 * 60 * 1000) return;
        chrome.storage.local.set({ lt_last_heartbeat: Date.now() });

        // V2 (Firebase): alleen de eigen status-node bijwerken (geen gedeelde-node-contentie).
        if (cs2IsFirebase(config)) {
            cs2UpdateEnc(config, `status/${profileId}`, (s) => {
                s.lastSeen = Date.now(); s.label = profileLabel; s.pcOnline = true;
                s.appVersion = extensionVersion(); delete s.lastError; return s;
            }).catch(() => {});
            if (CS2_WRITE_LEGACY) {
                cs2UpdateEnc(config, "data", (doc) => {
                    if (!doc.profiles) doc.profiles = {};
                    if (!doc.profiles[profileId]) doc.profiles[profileId] = {};
                    doc.profiles[profileId].lastSeen = Date.now();
                    doc.profiles[profileId].label    = profileLabel;
                    doc.profiles[profileId].pcOnline = true;
                    delete doc.profiles[profileId].lastError;
                    return doc;
                }).catch(() => {});
            }
            return;
        }

        // Legacy (npoint): enkel-blob RMW.
        syncRelay(config).read(config.binId).then(existing => {
            let cloudDoc = {};
            if (existing && existing.data) {
                try { cloudDoc = JSON.parse(CryptoSync.decrypt(existing.data, config.pairingKey)); } catch (e) {}
            }
            if (!cloudDoc.profiles) cloudDoc.profiles = {};
            if (!cloudDoc.profiles[profileId]) cloudDoc.profiles[profileId] = {};
            cloudDoc.profiles[profileId].lastSeen   = Date.now();
            cloudDoc.profiles[profileId].label      = profileLabel;
            cloudDoc.profiles[profileId].pcOnline   = true;
            // Wis een eventuele vorige fout zodra de PC weer actief is.
            delete cloudDoc.profiles[profileId].lastError;
            const enc = CryptoSync.encrypt(JSON.stringify(cloudDoc), config.pairingKey);
            return syncRelay(config).write(config.binId, { data: enc });
        }).catch(() => {});
    });
}

// Writes a scrape error to the profile slice in the bin so the PWA can show it.
function writeLastError(config, profileId, profileLabel, provider, message) {
    const err = { provider, message, at: Date.now() };
    logSync(`[Scrape Error] ${provider}: ${message}`);

    // V2 (Firebase): eigen status-node + legacy blob.
    if (cs2IsFirebase(config)) {
        cs2UpdateEnc(config, `status/${profileId}`, (s) => {
            if (!s.label) s.label = profileLabel; s.lastError = err; return s;
        }).catch(() => {});
        if (CS2_WRITE_LEGACY) {
            cs2UpdateEnc(config, "data", (doc) => {
                if (!doc.profiles) doc.profiles = {};
                if (!doc.profiles[profileId]) doc.profiles[profileId] = { label: profileLabel };
                doc.profiles[profileId].lastError = err;
                return doc;
            }).catch(() => {});
        }
        return;
    }

    // Legacy (npoint).
    syncRelay(config).read(config.binId).then(existing => {
        let cloudDoc = {};
        if (existing && existing.data) {
            try { cloudDoc = JSON.parse(CryptoSync.decrypt(existing.data, config.pairingKey)); } catch (e) {}
        }
        if (!cloudDoc.profiles) cloudDoc.profiles = {};
        if (!cloudDoc.profiles[profileId]) cloudDoc.profiles[profileId] = { label: profileLabel };
        cloudDoc.profiles[profileId].lastError = err;
        const enc = CryptoSync.encrypt(JSON.stringify(cloudDoc), config.pairingKey);
        return syncRelay(config).write(config.binId, { data: enc });
    }).catch(() => {});
}

/* Versie van deze extensie, zoals elk apparaat hem in de cloud publiceert. Zo kan de
   instellingenpagina laten zien of PC en telefoon dezelfde versie draaien — versiedrift
   was tot nu toe onzichtbaar (telefoon zat op 0.26.3 terwijl de PC al 0.27.1 was). */
function extensionVersion() {
    try { return chrome.runtime.getManifest().version; } catch (e) { return "?"; }
}

/* One upload per burst (v0.47.2): every result used to upload status, the 400 KB archive,
   meta and the legacy blob again, 4x per refresh per PC. Results that arrive within
   300 ms now share one upload with the newest data. */
let _pushTimer = null, _pushUser = null, _pushWaiters = [], _pushChain = Promise.resolve(), _lastArchiveJson = null;
function pushUserDataToCloud(user) {
    _pushUser = user;
    return new Promise((resolve) => {
        _pushWaiters.push(resolve);
        clearTimeout(_pushTimer);
        _pushTimer = setTimeout(() => {
            const u = _pushUser, waiters = _pushWaiters;
            _pushTimer = null; _pushUser = null; _pushWaiters = [];
            // One upload at a time: overlapping uploads fought over the same nodes.
            _pushChain = _pushChain.then(() => pushUserDataToCloudNow(u)).then(() => waiters.forEach(w => w()));
        }, 300);
    });
}

function pushUserDataToCloudNow(user) {
    return new Promise((resolve) => {
        chrome.storage.local.get(["lt_sync_config", "lt_profile_id", "lt_profile_label"], (res) => {
            const config = res.lt_sync_config;
            if (!config || !config.enabled || !config.binId || !config.pairingKey) {
                logSync("[Cloud Sync] Overslaan: Geen actieve mobiele koppeling ingesteld.");
                resolve();
                return;
            }

            const profileId    = res.lt_profile_id    || "default";
            const profileLabel = res.lt_profile_label || "Profile";
            const syncStatus   = user.syncStatus || {};

            logSync(`[Cloud Sync] Upload started (profile: ${profileLabel}, bin: ${config.binId})...`);

            // ---- V2 (Firebase): gesplitste nodes — status + archive + meta(refresh clear) + legacy ----
            if (cs2IsFirebase(config)) {
                const writes = [
                    cs2UpdateEnc(config, `status/${profileId}`, (s) => {
                        s.label = profileLabel; s.syncStatus = cs2NewerSyncStatus(s.syncStatus, syncStatus); s.lastSeen = Date.now();
                        s.pcOnline = true; s.appVersion = extensionVersion();
                        delete s.lastError; return s;
                    }),
                    // Scrape = vervulling van een eventueel refresh-verzoek → vlag wissen.
                    cs2UpdateEnc(config, "meta", (m) => {
                        // Already cleared (by this or another PC): skip the write (v0.47.2).
                        if (m.refreshRequested !== true && m.schema === CS2_SCHEMA) return CS2_SKIP;
                        // refreshRequestedAt stays: other profiles use it to answer the same request.
                        m.schema = CS2_SCHEMA; m.refreshRequested = false; return m;
                    })
                ];
                // The archive (logs, ~400 KB) rarely changes during a refresh: send it only when it did.
                const archive = { logs: cs2PruneLogs(user.logs || []), threads: user.threads || [] };
                const archiveJson = JSON.stringify(archive);
                if (archiveJson !== _lastArchiveJson) {
                    writes.push(cs2PutEnc(config, `archive/${profileId}`, archive).then(() => { _lastArchiveJson = archiveJson; }));
                }
                if (CS2_WRITE_LEGACY) {
                    writes.push(cs2UpdateEnc(config, "data", cs2LegacyBlobMutator(profileId, profileLabel, syncStatus)));
                }
                Promise.all(writes)
                    .then(() => { logSync(`[Cloud Sync] V2 upload ok (profile: ${profileLabel}).`); resolve(); })
                    .catch(err => { logSync(`[Cloud Sync FOUT] V2 upload mislukt: ${err.message || err}`); resolve(); });
                return;
            }

            // ---- Legacy (npoint): enkel-blob read-modify-write, ongewijzigd ----
            syncRelay(config).read(config.binId)
            .then(existing => {
                let cloudDoc = {};
                if (existing && existing.data) {
                    try {
                        cloudDoc = JSON.parse(CryptoSync.decrypt(existing.data, config.pairingKey));
                    } catch (e) {
                        logSync(`[Cloud Sync] Warning: existing data could not be read (${e.message}). A new document was created.`);
                    }
                }
                if (!cloudDoc.profiles) cloudDoc.profiles = {};
                cloudDoc.profiles[profileId] = { label: profileLabel, syncStatus: syncStatus, lastSeen: Date.now() };
                cloudDoc.logs             = user.logs     || [];
                cloudDoc.threads          = user.threads  || [];
                cloudDoc.settings         = user.settings || {};
                cloudDoc.syncStatus       = syncStatus;
                cloudDoc.refreshRequested    = false;
                cloudDoc.refreshRequestedAt  = null;
                const encryptedStr = CryptoSync.encrypt(JSON.stringify(cloudDoc), config.pairingKey);
                return syncRelay(config).write(config.binId, { data: encryptedStr });
            })
            .then(() => {
                logSync(`[Cloud Sync] Successfully uploaded (profile: ${profileLabel})!`);
                resolve();
            })
            .catch(err => {
                logSync(`[Cloud Sync FOUT] Upload mislukt: ${err.message || err}`);
                resolve(); // Altijd resolve voor graceful degradation
            });
        });
    });
}
