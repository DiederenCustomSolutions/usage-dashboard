/* ==========================================================================
   USAGE DASHBOARD - CLIENT CONTROLLER & DATABASE LAYER
   ========================================================================== */

const APP_VERSION = "0.50.0";

// Firebase Realtime Database REST-endpoint (geen SDK nodig — werkt in MV3 en PWA).
const FIREBASE_DB_URL = "https://usage-dashboard-98f1d-default-rtdb.europe-west1.firebasedatabase.app";

// Standaard publieke PWA-host (GitHub Pages). Werkt op elke telefoon zonder Tailscale.
// De gebruiker kan dit overschrijven in Instellingen → Mobiele Synchronisatie
// (bv. een eigen Tailscale-host voor volledig privé verkeer). Opgeslagen onder lt_pwa_host.
const DEFAULT_PWA_HOST = "https://diederencustomsolutions.github.io/usage-dashboard";
const DEPLOY_VERSION_CHECK_URL = `${DEFAULT_PWA_HOST}/app.js`;
const EXTENSION_ID = "dclbninbcejifmbadajdolibjcifmloc";

// ChatGPT toont de plan-limieten (5-uur/wekelijks) sinds okt. 2026 op het tabblad
// "Overview" van Settings → Usage; het oude analytics-adres stuurt door naar het
// tabblad "Analytics", waar alleen grafieken staan.
const CHATGPT_USAGE_URL = "https://chatgpt.com/settings/usage?tab=overview";
function isChatGPTUsageUrl(url) {
    return !!url && (url.includes("settings/usage") || url.includes("analytics"));
}

// Build info strip: toont versie, SW-cache, omgeving en (laatste 6 chars van) binId
// zodat de gebruiker visueel kan verifiëren of PC en telefoon dezelfde bin gebruiken.
function renderBuildInfoStrip() {
    // Schrijft naar het #build-info-slot element binnen het Settings-tabblad.
    // Geen floating overlay meer — alleen zichtbaar bij Settings.
    const slot = document.getElementById("build-info-slot");
    if (!slot) return; // Settings-tab nog niet gerenderd; volgende call lost het op

    try {
        const env = (typeof chrome !== "undefined" && chrome.storage) ? "EXT" : "PWA";
        let binTail = "—";
        try {
            const cfg = env === "EXT"
                ? null
                : JSON.parse(localStorage.getItem("lt_sync_client_config") || "null");
            if (cfg && cfg.binId) binTail = cfg.binId.slice(-6);
        } catch (e) {}

        const render = (swVersion, pcBinTail) => {
            const tail = pcBinTail || binTail;
            slot.textContent = `v${APP_VERSION} · ${env} · SW:${swVersion} · bin:…${tail}`;
        };

        if (env === "PWA" && navigator.serviceWorker && navigator.serviceWorker.controller) {
            try {
                const channel = new MessageChannel();
                let answered = false;
                channel.port1.onmessage = (event) => {
                    answered = true;
                    const swCache = (event.data && event.data.cacheName) || "?";
                    render(swCache.replace("usagedashboard-cache-", ""));
                };
                navigator.serviceWorker.controller.postMessage({ type: "GET_SW_VERSION" }, [channel.port2]);
                setTimeout(() => { if (!answered) render("no-answer"); }, 1500);
            } catch (e) {
                render("err");
            }
        } else if (env === "PWA") {
            render("no-controller");
        } else {
            try {
                chrome.storage.local.get(["lt_sync_config"], (res) => {
                    const cfg = res.lt_sync_config;
                    const tail = cfg && cfg.binId ? cfg.binId.slice(-6) : "—";
                    render("n/a", tail);
                });
            } catch (e) {
                render("n/a");
            }
        }
    } catch (outerErr) {
        slot.textContent = "Build information unavailable.";
    }
}

/* ==========================================================================
   VERSIES & APPARATEN  (Instellingen → Mobile Sync)
   Toont elk apparaat dat op deze koppeling zit, met zijn versie en wanneer het voor het
   laatst iets van zich liet horen. Aanleiding: de telefoon draaide v0.26.3 terwijl de PC
   al op v0.27.1 zat, en dat was nergens te zien — je zag alleen dat "de sync niet werkt".
   PC's melden zich via hun status-node, kijk-apparaten via meta.clients.
   ========================================================================== */
function getActiveSyncConfig() {
    const client = (typeof isSyncClient === "function") ? isSyncClient() : null;
    if (client) return Promise.resolve(client);
    if (!(typeof chrome !== "undefined" && chrome.storage && chrome.storage.local)) return Promise.resolve(null);
    return new Promise((resolve) => {
        chrome.storage.local.get(["lt_sync_config"], (res) => resolve(res.lt_sync_config || null));
    });
}

/* Ontsnappingsluik als een apparaat op een oude versie blijft hangen. De service worker
   serveert de app uit zijn eigen cache; zit die vast, dan helpt "opnieuw laden" niet, want
   de reload komt uit diezelfde cache. Deze knop gooit de service worker én alle caches
   weg en haalt daarna alles vers op. Werkt lokaal — er verandert niets in de cloud. */
function forceAppUpdate() {
    // Extensie: gewoon de extensie zelf herstarten (dat leest alle bestanden opnieuw in).
    if (DB.isExtension) {
        showToast(`<i class="fa-solid fa-arrows-rotate fa-spin"></i> Reloading the extension...`);
        try { chrome.runtime.reload(); }
        catch (e) { showToast(`<i class="fa-solid fa-circle-exclamation"></i> Reload it manually on chrome://extensions.`); }
        return;
    }

    showToast(`<i class="fa-solid fa-download fa-fade"></i> Fetching the newest version...`);
    const cleanup = [];
    if ("serviceWorker" in navigator) {
        cleanup.push(
            navigator.serviceWorker.getRegistrations()
                .then(regs => Promise.all(regs.map(r => r.unregister())))
                .catch(() => {})
        );
    }
    if (window.caches) {
        cleanup.push(
            caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k)))).catch(() => {})
        );
    }
    Promise.all(cleanup).then(() => {
        // Cache-buster in de URL: anders kan de HTTP-cache van de browser alsnog de oude
        // index.html teruggeven, en dan waren we niets opgeschoten.
        const base = window.location.origin + window.location.pathname;
        window.location.replace(`${base}?fresh=${Date.now()}`);
    });
}

function renderSyncDevices() {
    const slot = document.getElementById("sync-devices-list");
    if (!slot) return;   // Settings-tab nog niet gerenderd

    const btn = document.getElementById("btn-refresh-devices");
    if (btn && !btn.dataset.wired) {
        btn.dataset.wired = "1";
        btn.addEventListener("click", () => { publishPwaPresence(true); renderBuildInfoStrip(); renderSyncDevices(); });
    }
    const btnForce = document.getElementById("btn-force-update");
    if (btnForce && !btnForce.dataset.wired) {
        btnForce.dataset.wired = "1";
        btnForce.addEventListener("click", forceAppUpdate);
    }
    renderSelfUpdateButton();

    const row = (name, version, when, latest) => {
        const outdated = deviceVersionBehind(version, latest);
        const versionColor = outdated ? "var(--accent-yellow)" : "var(--accent-green)";
        return `<div style="display:flex; justify-content:space-between; gap:8px; padding:3px 0; border-bottom:1px solid rgba(var(--fg-rgb), 0.05);">
            <span style="color:var(--text-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${name}</span>
            <span style="white-space:nowrap;">
                <strong style="color:${versionColor}; font-family:monospace;">v${escapeHtmlSafe(version || "?")}</strong>
                <span style="color:var(--text-muted); margin-left:6px;">${when}</span>
                ${outdated ? ` <i class="fa-solid fa-triangle-exclamation" style="color:var(--accent-yellow);" title="Latest known version: v${escapeHtmlSafe(latest)}"></i>` : ""}
            </span>
        </div>`;
    };

    const thisDevice = latest => row(
        `<i class="fa-solid fa-${DB.isExtension || !/^Phone/.test(pwaDeviceLabel()) ? "desktop" : "mobile-screen-button"}"></i> This device`,
        runningVersion(), "now", latest
    );

    getActiveSyncConfig().then((cfg) => {
        if (!cfg || !cfg.binId) { slot.innerHTML = thisDevice(newestKnownVersion([])) + `<p class="desc" style="margin-top:6px;">No paired devices.</p>`; return; }

        cs2ReadState(cfg).then((doc) => {
            const profiles = (doc && doc.profiles) || {};
            const clients = (doc && doc.clients) || {};
            const devices = [...Object.values(profiles), ...Object.values(clients)];
            const latest = newestKnownVersion(devices);
            const rows = [thisDevice(latest)];
            Object.keys(profiles).forEach((pid) => {
                const p = profiles[pid] || {};
                rows.push(row(`<i class="fa-solid fa-desktop"></i> ${escapeHtmlSafe(p.label || pid)}`, p.appVersion, p.lastSeen ? formatTimeAgo(p.lastSeen) : "—", latest));
            });
            if (doc && document.getElementById("tab-settings").classList.contains("active")) {
                renderHealth(profiles, clients);
            }
            Object.keys(clients).forEach((cid) => {
                if (cid === pwaDeviceId()) return;   // dat is dit toestel zelf
                const c = clients[cid] || {};
                const name = `<i class="fa-solid fa-${/^Phone/.test(c.label || "") ? "mobile-screen-button" : "desktop"}"></i> ${escapeHtmlSafe(c.name || c.label || cid)}`
                    + (deviceVersionBehind(c.appVersion, latest)
                        ? ` <button type="button" class="device-act" data-act="remove" data-cid="${escapeHtmlSafe(cid)}" title="Remove"><i class="fa-solid fa-xmark"></i></button>`
                        : "");
                rows.push(row(name, c.appVersion, c.lastSeen ? formatTimeAgo(c.lastSeen) : "—", latest));
            });
            if (!DB.isExtension && pwaDeviceName()) rows[0] = rows[0].replace("This device", () => `This device · ${escapeHtmlSafe(pwaDeviceName())}`);

            const anyOutdated = devices.some(d => deviceVersionBehind(d?.appVersion, latest));
            if (anyOutdated) {
                rows.push(`<p class="desc" style="margin-top:8px; color:var(--accent-yellow);">
                    <i class="fa-solid fa-circle-info"></i> Reopen outdated phones. Update outdated PCs.</p>`);
            }
            slot.innerHTML = rows.join("");
            wireDeviceActions(slot, cfg, clients);
        }).catch(() => { slot.innerHTML = thisDevice(newestKnownVersion([])) + `<p class="desc" style="margin-top:6px;">Could not read the other devices.</p>`; });
    });
}

// Remove an outdated paired phone/browser in meta.clients (read-modify-write).
function wireDeviceActions(slot, cfg, clients) {
    slot.querySelectorAll(".device-act").forEach((b) => b.addEventListener("click", () => {
        const cid = b.dataset.cid;
        const c = clients[cid] || {};
        if (b.dataset.act !== "remove" || !confirm(`Remove ${c.name || c.label || cid}?`)) return;
        (cfg.kluis ? kluisStuur({ weg: cid }) : cs2UpdateEnc(cfg, "meta", (m) => {
            if (m.clients) delete m.clients[cid];
            return m;
        })).then(() => renderSyncDevices())
          .catch(() => showToast(`<i class="fa-solid fa-circle-exclamation"></i> Could not save.`));
    }));
}

// 1. DUAL STORAGE INTERFACE (Adapts automatically to Chrome Extension or Standard Browser environments)
const DB = {
    isExtension: typeof chrome !== "undefined" && chrome.storage && chrome.storage.local,
    memory: {},

    parseStoredValue(key, fallback = null) {
        try {
            const val = localStorage.getItem(key);
            return val ? JSON.parse(val) : fallback;
        } catch (err) {
            console.warn(`[USAGE DASHBOARD] Ongeldige lokale opslag voor ${key}. Waarde wordt genegeerd.`, err);
            try {
                localStorage.removeItem(key);
            } catch (removeErr) {
                console.warn(`[USAGE DASHBOARD] Lokale opslag kon ${key} niet wissen.`, removeErr);
            }
            return fallback;
        }
    },

    get(keys, callback) {
        if (this.isExtension) {
            chrome.storage.local.get(keys, (res) => {
                callback(res);
            });
        } else {
            const result = {};
            if (Array.isArray(keys)) {
                keys.forEach(k => {
                    result[k] = this.parseStoredValue(k, this.memory[k] || null);
                });
            } else if (typeof keys === "string") {
                result[keys] = this.parseStoredValue(keys, this.memory[keys] || null);
            } else {
                // Object fallbacks (default keys)
                Object.keys(keys).forEach(k => {
                    result[k] = this.parseStoredValue(k, keys[k]);
                });
            }
            callback(result);
        }
    },

    set(data, callback) {
        if (this.isExtension) {
            chrome.storage.local.set(data, callback);
        } else {
            Object.keys(data).forEach(k => {
                this.memory[k] = data[k];
                try {
                    if (data[k] === null || data[k] === undefined) {
                        localStorage.removeItem(k);
                    } else {
                        localStorage.setItem(k, JSON.stringify(data[k]));
                    }
                } catch (err) {
                    console.warn(`[USAGE DASHBOARD] Lokale opslag kon ${k} niet bewaren. Tijdelijke sessie-opslag wordt gebruikt.`, err);
                }
            });
            if (callback) callback();
        }
    }
};

// Global App State
let state = {
    currentUser: null,
    userLogs: [],
    userThreads: [],
    userSettings: {
        claude: { limitTokens: 200000, windowHours: 5 },
        chatgpt: { limitMessages: 120, windowHours: 3 },
        gemini: { limitMessages: 100, windowHours: 24 },
        zai: { limitMessages: 100, windowHours: 24 },
        // Globale zichtbaarheid per blok (geldt voor het hele dashboard).
        // Per-profiel overrides worden apart opgeslagen in de cloud-doc.
        visibleBlocks: { claude: true, chatgpt: true, codex: true, antigravity: true, gemini: true, zai: true }
    },
    syncStatus: {
        claude: null,
        chatgpt: null,
        zai: null
    },
    // Multi-profile: slaat alle profielen op uit de cloud bin
    // { "pid-abc1": { label, syncStatus, lastSeen }, ... }
    cloudProfiles: {},
    cloudClients: {},
    // Login links (v0.34.0): meta.loginRequests / meta.loginLinks, keyed by profile id.
    loginRequests: {},
    loginLinks: {},
    // Add measuring profile (v0.35.0): meta.addRequests / meta.addResults, keyed by request id.
    addRequests: {},
    chromeInlog: false,     // the server handles these two (chrome_inlog); otherwise their buttons are hidden
    addResults: {},
    // Currently selected profile tab (null = all profiles)
    selectedProfileId: null,
    // GEDEELDE dashboard-configuratie (gesynct via de cloud-bin, niet per apparaat):
    //   providersOff: { gemini: true }              → globale harde uit (Settings)
    //   blocks: { "<pid>|<provider>": "hidden"|"added" } → per (profiel×provider) override
    dashboardConfig: { providersOff: {}, blocks: {} }
};

// Pricing presets for prompt estimation
const SIZE_PRESETS = {
    short: 500,
    medium: 3000,
    long: 12000,
    huge: 40000
};

// Chart Instance
let usageChartInstance = null;

/* Light / dark theme: per device in localStorage; nothing stored = follow the system. */
const THEME_KEY = "ud_theme";
function storedTheme() {
    try { const t = localStorage.getItem(THEME_KEY); return t === "light" || t === "dark" ? t : null; } catch (_) { return null; }
}
function isLightTheme() {
    const t = document.documentElement.dataset.theme;
    if (t) return t === "light";
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
}
function themeVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
}
function applyTheme() {
    const html = typeof document !== "undefined" && document.documentElement;
    if (!html || !html.dataset) return;
    const t = storedTheme();
    if (t) html.dataset.theme = t;
    else delete html.dataset.theme;
    const meta = document.querySelector && document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", isLightTheme() ? "#f3f5fa" : "#0a0e17");
}
function initThemeToggle() {
    const rerender = () => { applyTheme(); if (usageChartInstance) renderAnalyticsChart(); };
    const btn = document.getElementById("btn-theme-toggle");
    if (btn) btn.addEventListener("click", () => {
        try { localStorage.setItem(THEME_KEY, isLightTheme() ? "dark" : "light"); } catch (_) {}
        rerender();
    });
    const mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)");
    if (mq && mq.addEventListener) mq.addEventListener("change", () => { if (!storedTheme()) rerender(); });
}
applyTheme();

/* ==========================================================================
   INITIALIZATION & AUTHENTICATION
   ========================================================================== */
document.addEventListener("DOMContentLoaded", () => {
    initThemeToggle();
    setupEventListeners();
    initUsageByModel();
    initApp();
    initQRScanner();
    initGettingStartedBanner();
    renderEnvironmentIndicator();
    initOnboardingWizard();
    // Newest version on GitHub first, then which PCs are behind it.
    setTimeout(() => checkDeploySyncStatus().then(refreshVersionPeers), 1200);
    renderVersionBadge();
    announceSelfUpdateResult();
    // Opening the dashboard on a PC measures, just like the refresh button (the PWA waits for its first cloud read).
    if (DB.isExtension) setTimeout(refreshOnOpen, 1500);
    // A dashboard tab often stays open for days: recheck the versions when it comes back into view.
    // Deliberately no timer (Rob: work only starts on a trigger).
    let lastVersionCheck = Date.now();
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible" || Date.now() - lastVersionCheck < 5 * 60 * 1000) return;
        lastVersionCheck = Date.now();
        checkDeploySyncStatus().then(refreshVersionPeers);
    });
    // Build info wordt nu gerenderd zodra de Settings-tab geopend wordt
    // (zie nav-tab click handler in setupEventListeners). Doe één rendering
    // bij start zodat het slot meteen gevuld is als gebruiker daar al staat.
    setTimeout(renderBuildInfoStrip, 500);
    setTimeout(renderSyncDevices, 800);
    // Meld dit kijk-apparaat (telefoon/browser) aan in de gedeelde meta-node, zodat op de
    // PC zichtbaar is welke versie de telefoon draait.
    setTimeout(() => publishPwaPresence(true), 3000);

    // Register Service Worker for PWA compliance (standalone web mode only)
    if (!DB.isExtension && "serviceWorker" in navigator) {
        navigator.serviceWorker.register("./sw.js")
            .then(reg => {
                console.log("[USAGE DASHBOARD] Service Worker registered:", reg.scope);

                // Forceer onmiddellijk een update-check zodat de browser niet
                // wacht op zijn eigen interne timer (kan tot 24u duren).
                try { reg.update(); } catch (e) { /* ignore */ }
                // En blijf checken iedere 5 minuten zolang de PWA open is.
                setInterval(() => { try { reg.update(); } catch (e) {} }, 5 * 60 * 1000);

                /* Cruciaal op de telefoon: een geïnstalleerde PWA wordt niet herladen
                   maar hervat. Er is dan géén navigatie, en de interval hierboven staat
                   bevroren zolang de app op de achtergrond staat. Wie de app steeds maar
                   kort opent, checkt dus nóóit op een update en blijft eeuwig op een oude
                   versie hangen (Robs telefoon zat zo vast op v0.26.3 terwijl v0.27.1 al
                   live stond). Daarom: bij elke keer dat de app in beeld komt opnieuw
                   checken. Levert de nieuwe SW → skipWaiting → controllerchange → reload. */
                document.addEventListener("visibilitychange", () => {
                    if (document.visibilityState === "visible") {
                        try { reg.update(); } catch (e) { /* ignore */ }
                    }
                });

                if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
                reg.addEventListener("updatefound", () => {
                    const newSW = reg.installing;
                    if (!newSW) return;
                    newSW.addEventListener("statechange", () => {
                        if (newSW.state === "installed" && navigator.serviceWorker.controller) {
                            console.log("[USAGE DASHBOARD] Nieuwe SW geinstalleerd, skipWaiting...");
                            newSW.postMessage({ type: "SKIP_WAITING" });
                        }
                    });
                });
            })
            .catch(err => console.error("[USAGE DASHBOARD] SW registration failed:", err));

        // Auto-reload zodra een nieuwe SW de controle overneemt, zodat de
        // pagina meteen de nieuwste app.js draait i.p.v. de in-memory oude.
        let reloadedOnce = false;
        navigator.serviceWorker.addEventListener("controllerchange", () => {
            if (reloadedOnce) return;
            reloadedOnce = true;
            console.log("[USAGE DASHBOARD] Nieuwe SW actief — pagina herladen voor verse code.");
            window.location.reload();
        });
    }
});

function renderEnvironmentIndicator() {
    const indicator = document.getElementById("environment-indicator");
    if (!indicator) return;

    const label = indicator.querySelector(".environment-label");
    const isExtension = !!DB.isExtension;
    indicator.dataset.env = isExtension ? "extension" : "pwa";
    indicator.title = isExtension
        ? "You are using the Chrome extension dashboard. This browser profile can scrape and contribute usage data."
        : "You are using the PWA/mobile dashboard. This view can read synced data, but cannot scrape browser usage without the Chrome extension.";
    indicator.setAttribute("aria-label", indicator.title);
    if (label) label.textContent = isExtension ? "Extension" : "PWA";
}

async function checkDeploySyncStatus() {
    const indicator = document.getElementById("deploy-sync-indicator");
    if (!indicator) return;

    setDeploySyncIndicator("checking", "PWA Check", "Checking whether the mobile/PWA version on GitHub Pages is running this dashboard version...");

    try {
        const response = await fetch(`${DEPLOY_VERSION_CHECK_URL}?deployCheck=${Date.now()}`, {
            cache: "no-store",
            credentials: "omit"
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const remoteCode = await response.text();
        const match = remoteCode.match(/const\s+APP_VERSION\s*=\s*["']([^"']+)["']/);
        const deployedVersion = match ? match[1] : "";
        if (!deployedVersion) throw new Error("Version not found");
        latestPublishedVersion = deployedVersion;
        renderVersionBadge();

        if (deployedVersion === APP_VERSION) {
            setDeploySyncIndicator("ok", "PWA Synced", `Mobile/PWA version is synced with this dashboard: v${deployedVersion}`);
        } else if (compareVersions(deployedVersion, APP_VERSION) > 0) {
            setDeploySyncIndicator(
                "warning",
                "Update available",
                `v${deployedVersion} is on GitHub; this dashboard still runs v${APP_VERSION}. Click the version label at the top to update.`
            );
        } else {
            setDeploySyncIndicator(
                "warning",
                "PWA Behind",
                `This dashboard is v${APP_VERSION}, but the mobile/PWA version is still v${deployedVersion}. Push main, wait for the GitHub Pages workflow to finish, then refresh.`
            );
        }
    } catch (err) {
        setDeploySyncIndicator(
            "unknown",
            "PWA Unknown",
            `Could not check the mobile/PWA version. Check GitHub Actions, network access, or verify that main has been pushed.`
        );
    }
}

function setDeploySyncIndicator(status, label, detail) {
    const indicator = document.getElementById("deploy-sync-indicator");
    if (!indicator) return;
    const text = indicator.querySelector(".deploy-sync-label");
    indicator.dataset.status = status;
    indicator.title = detail;
    indicator.setAttribute("aria-label", detail);
    if (text) text.textContent = label;
}

/* ==========================================================================
   VERSION LABEL + SELF-UPDATE FROM GITHUB (extension only)
   An unpacked extension is never updated by Chrome, and it cannot replace its own
   files. So every PC stayed on whatever its folder held until someone updated that
   folder by hand. The version label in the header shows the running version; on a
   PC with a newer release on GitHub it turns into an update button that writes the
   release into the extension folder (File System Access; the folder is chosen once)
   and reloads the extension.
   ========================================================================== */
const UPDATE_REPO = "DiederenCustomSolutions/usage-dashboard";
const UPDATE_HANDLE_DB = "ud-self-update";
// Repo paths that are not part of the extension itself (docs, tooling, archive).
const UPDATE_SKIP = [/^old\//, /^agent-api\//, /^\.github\//, /^\.claude\//, /^\.gitignore$/, /\.md$/i, /\.ps1$/i];
// A PC that has not been seen for this long no longer counts as "behind".
const VERSION_BEHIND_MAX_AGE_MS = 3 * 24 * 3600 * 1000;

let latestPublishedVersion = null;   // newest version on GitHub Pages (= main), from checkDeploySyncStatus
let versionPeerState = null;         // { behind: [{label, version}] } from the shared status nodes
let selfUpdateBusy = false;
let selfUpdateDoneAt = 0;            // set after a successful update: the label says so for a while

function compareVersions(a, b) {
    const pa = String(a || "0").split(".").map(n => parseInt(n, 10) || 0);
    const pb = String(b || "0").split(".").map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
        if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
    }
    return 0;
}

function runningVersion() {
    try { if (DB.isExtension) return chrome.runtime.getManifest().version; } catch (e) {}
    return APP_VERSION;
}

function newestKnownVersion(devices) {
    const versions = [runningVersion(), latestPublishedVersion, ...devices.map(d => d?.appVersion)];
    return versions.reduce((a, b) => compareVersions(a, b) >= 0 ? a : b);
}

function deviceVersionBehind(version, latest) {
    return version && version !== "?" && compareVersions(version, latest) < 0;
}

function selfUpdateAvailable() {
    return !!(DB.isExtension && latestPublishedVersion && compareVersions(latestPublishedVersion, runningVersion()) > 0);
}

function renderVersionBadge(busyText) {
    const badge = document.getElementById("version-badge");
    if (!badge) return;
    if (!badge.dataset.wired) {
        badge.dataset.wired = "1";
        badge.addEventListener("click", () => {
            if (selfUpdateBusy) return;
            if (selfUpdateAvailable()) runSelfUpdate();
            else openVersionsAndUpdateBlock();
        });
    }
    const running = runningVersion();
    // The logo opens versions and devices (the chip itself only shows when something is off).
    const logo = document.querySelector(".app-header .logo-icon-wrapper");
    if (logo) {
        logo.title = `v${running}`;
        if (!logo.dataset.wired) {
            logo.dataset.wired = "1";
            logo.style.cursor = "pointer";
            logo.addEventListener("click", () => openVersionsAndUpdateBlock());
        }
    }
    const behind = (versionPeerState && versionPeerState.behind) || [];
    let state = "ok", text = `v${running}`, title = `This dashboard runs v${running}. Click for versions & devices.`;
    if (busyText) {
        state = "busy"; text = busyText; title = busyText;
    } else if (selfUpdateAvailable()) {
        state = "update"; text = `v${running} → Update to v${latestPublishedVersion}`;
        title = `v${latestPublishedVersion} is available on GitHub. Click to update this PC.`;
    } else if (behind.length) {
        state = "behind"; text = `${behind.length} PC${behind.length > 1 ? "s" : ""} behind`;
        title = "Runs an older version: " + behind.map(b => `${b.label} (v${b.version})`).join(", ") + ". Click for versions & devices.";
    } else if (Date.now() - selfUpdateDoneAt < 20000) {
        state = "updated"; text = `v${running} ✓ Updated`;
    }
    badge.dataset.state = state;
    badge.textContent = text;
    badge.title = title;
    badge.setAttribute("aria-label", title);
    renderSelfUpdateButton();
}

// Reads the shared status nodes and remembers which PCs run an older version than the newest one known.
function refreshVersionPeers() {
    getActiveSyncConfig().then((cfg) => {
        if (!cfg || !cfg.binId) return;
        return cs2ReadState(cfg).then((doc) => {
            const newest = [APP_VERSION, latestPublishedVersion].reduce((a, b) => (b && compareVersions(b, a) > 0 ? b : a));
            const now = Date.now();
            const behind = [];
            Object.keys((doc && doc.profiles) || {}).forEach((pid) => {
                const p = doc.profiles[pid] || {};
                if (!p.appVersion || p.appVersion === "?") return;
                if (p.lastSeen && now - p.lastSeen > VERSION_BEHIND_MAX_AGE_MS) return;
                if (compareVersions(newest, p.appVersion) > 0) behind.push({ label: p.label || pid, version: p.appVersion });
            });
            versionPeerState = { behind };
            renderVersionBadge();
        });
    }).catch(() => {});
}

// Extra button next to "Force update" in Settings → Versions & devices (extension only).
function renderSelfUpdateButton() {
    const btn = document.getElementById("btn-github-update");
    if (!btn) return;
    if (!DB.isExtension) { btn.style.display = "none"; return; }
    btn.style.display = "";
    if (!btn.dataset.wired) {
        btn.dataset.wired = "1";
        btn.addEventListener("click", () => { if (!selfUpdateBusy) runSelfUpdate(); });
    }
    btn.title = selfUpdateAvailable()
        ? `Write v${latestPublishedVersion} from GitHub into this extension's folder and reload it`
        : "Check GitHub for a newer version and install it into this extension's folder";
}

// ---- Folder handle (kept in IndexedDB so the folder only has to be chosen once) ----
function selfUpdateDb(mode, value) {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open(UPDATE_HANDLE_DB, 1);
        open.onupgradeneeded = () => open.result.createObjectStore("kv");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction("kv", mode === "put" || mode === "delete" ? "readwrite" : "readonly");
            const store = tx.objectStore("kv");
            const req = mode === "put" ? store.put(value, "extensionDir") : mode === "delete" ? store.delete("extensionDir") : store.get("extensionDir");
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        };
    });
}

// Small modal in the dashboard style. Resolves with the id of the pressed button (null = closed).
function selfUpdateDialog(title, html, buttons) {
    return new Promise((resolve) => {
        document.getElementById("self-update-dialog")?.remove();
        const overlay = document.createElement("div");
        overlay.id = "self-update-dialog";
        overlay.className = "self-update-overlay";
        overlay.innerHTML = `<div class="self-update-box" role="dialog" aria-modal="true">
            <h3>${title}</h3><div class="self-update-body">${html}</div>
            <div class="self-update-actions">${buttons.map(b => `<button type="button" class="btn-small${b.primary ? " primary" : ""}" data-id="${b.id}">${b.label}</button>`).join("")}</div>
        </div>`;
        const close = (id) => { overlay.remove(); resolve(id); };
        overlay.addEventListener("click", (e) => {
            const id = e.target.closest("button[data-id]")?.dataset.id;
            if (id) close(id);
            else if (e.target === overlay) close(null);
        });
        document.body.appendChild(overlay);
    });
}

const SELF_UPDATE_FOLDER_HELP = `<ol>
    <li>Open <code>chrome://extensions</code> and click <b>Details</b> under <i>Usage Dashboard</i>.</li>
    <li>Under <b>Source</b> / <b>Loaded from</b> you see the folder this extension runs from.</li>
    <li>Click <b>Choose folder</b> below, select exactly that folder and allow Chrome to edit files there.</li>
</ol>
<p class="desc">You only do this once per PC. Folders under AppData or Program Files cannot be chosen (Chrome blocks system folders).</p>`;

// Returns a folder handle with write permission, or null when the user cancelled.
// Must run directly from a click: Chrome only shows the picker/permission prompt for a user gesture.
async function getExtensionDirHandle(forceChoose) {
    let dir = null;
    if (!forceChoose) { try { dir = await selfUpdateDb("get"); } catch (e) {} }
    if (dir) {
        let perm = await dir.queryPermission({ mode: "readwrite" });
        if (perm !== "granted") perm = await dir.requestPermission({ mode: "readwrite" });
        if (perm === "granted") return dir;
        // Denied: offer to pick again (the folder may have moved).
    }
    const choice = await selfUpdateDialog(
        `<i class="fa-solid fa-folder-open"></i> Which folder holds this extension?`,
        SELF_UPDATE_FOLDER_HELP,
        [{ id: "cancel", label: "Cancel" }, { id: "choose", label: "Choose folder", primary: true }]
    );
    if (choice !== "choose") return null;
    try {
        dir = await window.showDirectoryPicker({ id: "usage-dashboard-extension", mode: "readwrite" });
    } catch (e) {
        if (e && e.name === "AbortError") return null;
        throw e;
    }
    try { await selfUpdateDb("put", dir); } catch (e) {}
    return dir;
}

// ---- Git blob hashing (GitHub's tree lists the git blob SHA-1 of every file) ----
async function gitBlobSha(bytes) {
    const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
    const all = new Uint8Array(header.length + bytes.length);
    all.set(header, 0);
    all.set(bytes, header.length);
    const digest = await crypto.subtle.digest("SHA-1", all);
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function stripCarriageReturns(bytes) {
    if (!bytes.includes(13)) return null;
    const out = new Uint8Array(bytes.length);
    let n = 0;
    for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === 13 && bytes[i + 1] === 10) continue;
        out[n++] = bytes[i];
    }
    return out.slice(0, n);
}

// Both hashes of a local file: as stored, and with Windows line endings (CRLF) turned into LF
// (a Windows git checkout or zip has CRLF; the repository itself has LF).
async function localFileShas(bytes) {
    const shas = [await gitBlobSha(bytes)];
    const lf = stripCarriageReturns(bytes);
    if (lf) shas.push(await gitBlobSha(lf));
    return shas;
}

async function readLocalFile(dir, path) {
    const parts = path.split("/");
    let d = dir;
    try {
        for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
        const file = await (await d.getFileHandle(parts[parts.length - 1])).getFile();
        return new Uint8Array(await file.arrayBuffer());
    } catch (e) {
        if (e && e.name === "NotFoundError") return null;
        throw e;
    }
}

async function writeLocalFile(dir, path, bytes) {
    const parts = path.split("/");
    let d = dir;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const writable = await (await d.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
    await writable.write(bytes);
    await writable.close();
}

// Runtime files of a release: path → blob SHA (from GitHub's tree of the tag).
async function fetchReleaseTree(version) {
    const res = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/git/trees/v${version}?recursive=1`, { cache: "no-store", credentials: "omit" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(res.status === 403 ? "GitHub is limiting requests right now (try again in an hour)" : `GitHub answered HTTP ${res.status}`);
    const json = await res.json();
    if (json.truncated) throw new Error("GitHub returned an incomplete file list");
    const files = {};
    (json.tree || []).forEach((entry) => {
        if (entry.type !== "blob") return;
        if (UPDATE_SKIP.some(rx => rx.test(entry.path))) return;
        files[entry.path] = entry.sha;
    });
    return files;
}

function selfUpdateFail(message) {
    renderVersionBadge();
    return selfUpdateDialog(`<i class="fa-solid fa-circle-exclamation"></i> Update not done`, message, [{ id: "ok", label: "OK", primary: true }]);
}

async function runSelfUpdate() {
    if (!DB.isExtension || selfUpdateBusy) return;
    selfUpdateBusy = true;
    const running = runningVersion();
    try {
        // 1. The folder (first: no awaits on the network before this, the picker needs the click).
        const dir = await getExtensionDirHandle(false);
        if (!dir) { renderVersionBadge(); return; }
        renderVersionBadge("Checking folder…");

        // 2. Is it really this extension's folder?
        const manifestBytes = await readLocalFile(dir, "manifest.json");
        let diskManifest = null;
        try { diskManifest = manifestBytes ? JSON.parse(new TextDecoder().decode(manifestBytes)) : null; } catch (e) {}
        const me = chrome.runtime.getManifest();
        const sameExtension = diskManifest && (me.key ? diskManifest.key === me.key : diskManifest.name === me.name);
        if (!sameExtension) {
            try { await selfUpdateDb("delete"); } catch (e) {}
            await selfUpdateFail(`<p>The folder <b>${escapeHtmlSafe(dir.name)}</b> is not the folder of this extension (its <code>manifest.json</code> is missing or belongs to something else). Nothing was changed.</p>${SELF_UPDATE_FOLDER_HELP}`);
            return;
        }

        // 3. Newer files already on disk (git pull, Google Drive sync)? Then only a reload is needed.
        if (compareVersions(diskManifest.version, running) > 0) {
            await finishSelfUpdate(running, diskManifest.version);
            return;
        }

        // 4. A git checkout is a developer folder: never write into it, git owns those files.
        let isGitCheckout = false;
        try { await dir.getDirectoryHandle(".git"); isGitCheckout = true; } catch (e) {}
        if (isGitCheckout) {
            await selfUpdateFail(`<p>This extension runs from a <b>git checkout</b> (<b>${escapeHtmlSafe(dir.name)}</b>). Get the new version there with <code>git pull</code> (or wait until Google Drive has synced it), then press the button again — it will then only reload the extension.</p>`);
            return;
        }

        // 5. What is the newest version?
        renderVersionBadge("Checking GitHub…");
        if (!latestPublishedVersion || compareVersions(latestPublishedVersion, running) <= 0) await checkDeploySyncStatus();
        const target = latestPublishedVersion;
        if (!target || compareVersions(target, running) <= 0) {
            renderVersionBadge();
            showToast(`<i class="fa-solid fa-circle-check"></i> v${running} is the newest version.`);
            return;
        }

        // 6. File lists of the running and the new release.
        const [targetTree, currentTree] = await Promise.all([fetchReleaseTree(target), fetchReleaseTree(running)]);
        if (!targetTree) { await selfUpdateFail(`<p>v${escapeHtmlSafe(target)} is on GitHub Pages, but its release tag is not there yet. Try again in a few minutes.</p>`); return; }
        if (!currentTree) { await selfUpdateFail(`<p>Cannot find the release of the version that runs now (v${running}) on GitHub, so local changes cannot be checked. Nothing was changed.</p>`); return; }

        // 7. Plan: which files change, and has anyone edited a file by hand? Then stop, write nothing.
        renderVersionBadge("Comparing files…");
        const toWrite = [];
        const edited = [];
        for (const path of Object.keys(targetTree)) {
            const local = await readLocalFile(dir, path);
            if (!local) { toWrite.push(path); continue; }
            const shas = await localFileShas(local);
            if (shas.includes(targetTree[path])) continue;                       // already the new content
            if (currentTree[path] && shas.includes(currentTree[path])) toWrite.push(path);
            else edited.push(path);
        }
        if (edited.length) {
            await selfUpdateFail(`<p>These files in <b>${escapeHtmlSafe(dir.name)}</b> were changed by hand, so the update would overwrite someone's work:</p><ul>${edited.map(p => `<li><code>${escapeHtmlSafe(p)}</code></li>`).join("")}</ul><p>Nothing was changed.</p>`);
            return;
        }

        // 8. Download everything and check every file against GitHub's hash before writing anything.
        const downloads = {};
        let done = 0;
        for (const path of toWrite) {
            renderVersionBadge(`Downloading ${++done}/${toWrite.length}…`);
            const res = await fetch(`https://raw.githubusercontent.com/${UPDATE_REPO}/v${target}/${path.split("/").map(encodeURIComponent).join("/")}`, { cache: "no-store", credentials: "omit" });
            if (!res.ok) throw new Error(`Download of ${path} failed (HTTP ${res.status})`);
            const bytes = new Uint8Array(await res.arrayBuffer());
            if (await gitBlobSha(bytes) !== targetTree[path]) throw new Error(`${path} did not arrive intact`);
            downloads[path] = bytes;
        }

        // 9. Write; manifest.json last, so an interrupted update still shows the old version and can simply be retried.
        renderVersionBadge("Installing…");
        const order = toWrite.filter(p => p !== "manifest.json").concat(toWrite.includes("manifest.json") ? ["manifest.json"] : []);
        for (const path of order) await writeLocalFile(dir, path, downloads[path]);

        await finishSelfUpdate(running, target);
    } catch (err) {
        console.error("[Self-update]", err);
        await selfUpdateFail(`<p>${escapeHtmlSafe((err && err.message) || err)}</p><p>The extension keeps running v${running}.</p>`);
    } finally {
        selfUpdateBusy = false;
    }
}

// Reload the extension; background.js reopens the dashboard afterwards (the reload closes this tab).
async function finishSelfUpdate(from, to) {
    renderVersionBadge(`Restarting as v${to}…`);
    await new Promise(resolve => chrome.storage.local.set({ ud_self_update: { from, to, ts: Date.now() } }, resolve));
    setTimeout(() => chrome.runtime.reload(), 300);
}

// After the reload: tell the user it worked (or that Chrome still runs the old version).
function announceSelfUpdateResult() {
    const params = new URLSearchParams(window.location.search);
    const to = params.get("updated");
    if (!to) return;
    params.delete("updated");
    const query = params.toString();
    history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : "") + window.location.hash);
    const running = runningVersion();
    if (compareVersions(running, to) >= 0) {
        selfUpdateDoneAt = Date.now();
        renderVersionBadge();
        setTimeout(() => renderVersionBadge(), 20500);
        showToast(`<i class="fa-solid fa-circle-check"></i> Updated to v${running}.`);
    } else {
        showToast(`<i class="fa-solid fa-triangle-exclamation"></i> Still running v${running} — reload the extension on chrome://extensions.`);
    }
}

// Intercept background messages if running in Chrome Extension mode
if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message) => {
        if (message.type === "STATE_UPDATED") {
            console.log("[USAGE DASHBOARD] State updated in background. Syncing UI...");
            // background.js heeft de cloud al gepusht voordat 'ie deze broadcast
            // verstuurde — alleen UI verversen, geen tweede push doen.
            loadUserData();
        }
    });
}

// Cookie-gebaseerde back-up opslag om iOS Safari localStorage purges tegen te gaan
const CookieStorage = {
    set(name, value, days = 365) {
        const expires = new Date();
        expires.setTime(expires.getTime() + (days * 24 * 60 * 60 * 1000));
        document.cookie = `${name}=${encodeURIComponent(JSON.stringify(value))};expires=${expires.toUTCString()};path=/;SameSite=Strict;Secure`;
    },
    get(name) {
        const nameEQ = name + "=";
        const ca = document.cookie.split(';');
        for (let i = 0; i < ca.length; i++) {
            let c = ca[i];
            while (c.charAt(0) === ' ') c = c.substring(1, c.length);
            if (c.indexOf(nameEQ) === 0) {
                try {
                    return JSON.parse(decodeURIComponent(c.substring(nameEQ.length, c.length)));
                } catch(e) {
                    return null;
                }
            }
        }
        return null;
    },
    remove(name) {
        document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;SameSite=Strict;Secure`;
    }
};

// Sync client state check
function isSyncClient() {
    if (kluisAlleen()) return KLUIS_CONFIG;       // never the old pairing, also not from the cookie
    try {
        let config = localStorage.getItem("lt_sync_client_config");
        if (config) return JSON.parse(config);
        
        // Fallback naar cookie storage als localStorage is gewist
        config = CookieStorage.get("lt_sync_client_config");
        if (config) {
            console.log("[USAGE DASHBOARD] LocalStorage config was missing. Restored from cookie backup.");
            localStorage.setItem("lt_sync_client_config", JSON.stringify(config));
            return config;
        }
        return null;
    } catch (e) {
        return null;
    }
}

const samePairing = (a, b) => a.pairingKey === b.pairingKey && a.binId === b.binId && (a.provider || "npoint") === (b.provider || "npoint");

// Every link or QR code that sets a pairing goes through here: another pairing is only replaced after a yes.
function mayReplacePairing(current, next, question = "Replace the current pairing?") {
    return !current || !current.pairingKey || samePairing(current, next) || confirm(question);
}

const otherPairing = (current, next) => !!(current && current.pairingKey && !samePairing(current, next));

function initApp() {
    // 1. Check for sync parameters in URL (for mobile pairing link)
    const urlParams = new URLSearchParams(window.location.search);
    const urlKey = urlParams.get("key");
    const urlBin = urlParams.get("bin");
    const urlProvider = urlParams.get("provider") || "npoint";
    const isInviteJoin = urlParams.get("join") === "1";
    const inviteUrl = window.location.href;
    const current = isSyncClient();
    const kluisMerk = kluisAlleen();           // an old link only leaves the address bar
    const config = urlKey && urlBin && !kluisMerk ? { pairingKey: urlKey, binId: urlBin, provider: urlProvider, enabled: true } : null;

    if (config || (kluisMerk && (urlKey || urlBin))) {
        // The key leaves the address bar, whatever the answer below is.
        const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname;
        window.history.replaceState({ path: cleanUrl }, "", cleanUrl);
    }
    // An invite is for the extension: here it only ends the pairing.
    const isInvite = isInviteJoin && !DB.isExtension;
    const accepted = config && mayReplacePairing(current, config, isInvite ? "Remove the current pairing?" : undefined);

    if (accepted && isInvite && !(current && samePairing(current, config))) {
        rememberPendingInviteInstallUrl(inviteUrl);
        clearMobileSyncClientConfig();
        showExtensionInviteInstallMessage(inviteUrl);
        return;
    }
    if (accepted || !config) inlogNeemSleutel("", accepted && otherPairing(current, config), false, accepted);

    const pendingInviteInstallUrl = getPendingInviteInstallUrl();
    if (pendingInviteInstallUrl && !DB.isExtension && !current && !accepted) {
        showExtensionInviteInstallMessage(pendingInviteInstallUrl);
        return;
    }

    if (accepted) {
        clearPendingInviteInstallUrl();
        localStorage.setItem("lt_sync_client_config", JSON.stringify(config));
        CookieStorage.set("lt_sync_client_config", config);
    }

    // 2. Check if we are running as a synced mobile client
    const syncClient = isSyncClient();
    if (syncClient && syncClient.enabled) {
        state.currentUser = "Gekoppelde Mobiel";
        showView("dashboard");

        // Hide elements that are read-only / not applicable on mobile PWA
        applyMobileSyncUI();
        if (syncClient.kluis) kluisBegin();
        if (syncClient.kluis && !inlogSleutel()) return;      // asks for the login link; nothing to read until then

        // Toon "Loading..." op de kaarten zodat gebruiker weet dat data onderweg is
        ["sync-time-claude", "sync-time-chatgpt"].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = `<i class="fa-solid fa-spinner fa-spin" style="font-size:0.75rem;opacity:0.6;"></i> Loading…`;
        });

        // Load cloud sync data — eerste poging direct, retry na 2s voor trage verbindingen
        loadCloudUserData();
        setTimeout(() => { if (!state.syncStatus?.claude) loadCloudUserData(); }, 2000);
        renderProfileBar();

        // Streaming (Firebase) of polling (npoint) voor automatische cloud-updates.
        // Voor Firebase: SSE-stream geeft pushberichten bij elke wijziging (<1s);
        // npoint heeft geen streaming-support en blijft pollen elke 25s.
        const _sseInitCfg = isSyncClient();
        if (_sseInitCfg) {
            // V2-stream: bij elke meta/status-wijziging gewoon opnieuw inlezen (goedkoop).
            _firebaseStreamPWA = startFirebaseStreaming(_sseInitCfg, () => loadCloudUserData(false));
        }
        if (!_firebaseStreamPWA) {
            // npoint of streaming mislukt → behoud 25s poll
            setInterval(() => { loadCloudUserData(); }, 25000);
        } else {
            // Firebase streaming actief; trage backup-poll elke 5 minuten
            setInterval(() => { loadCloudUserData(); }, 5 * 60 * 1000);
        }

        return;
    }

    // Extensie-modus: login-scherm is zinloos — Chrome-profielbeveiliging IS
    // de toegangscontrole. Auto-login met profiellabel als gebruikersnaam.
    // Zo werkt elke Chrome-profiel meteen zonder credentials te hoeven kennen.
    if (DB.isExtension) {
        DB.get(["lt_current_user", "lt_profile_label", "lt_users"], (res) => {
            const users = res.lt_users || {};

            // Al ingelogd en gebruiker bestaat nog → gewoon doorgaan
            if (res.lt_current_user && users[res.lt_current_user]) {
                state.currentUser = res.lt_current_user;
                showView("dashboard");
                loadUserData();
                // Direct cloud-profielen laden zodat de profiel-balk meteen alle profielen toont
                loadCloudProfilesForDesktop();
                return;
            }

            // Nog niet ingelogd (of gebruiker bestaat niet meer) →
            // maak automatisch een gebruiker aan op basis van profiellabel.
            const autoName = (res.lt_profile_label || "").trim() || "Dashboard User";
            if (!users[autoName]) {
                users[autoName] = createDefaultUserProfile(null);
            }
            DB.set({ lt_users: users, lt_current_user: autoName }, () => {
                state.currentUser = autoName;
                showView("dashboard");
                loadUserData();
                renderGettingStartedBanner();
            });
        });
        return;
    }

    // PWA-modus: login-scherm tonen (meerdere gebruikers op zelfde apparaat mogelijk)
    DB.get(["lt_current_user", "lt_remembered_login"], (res) => {
        if (res.lt_current_user) {
            state.currentUser = res.lt_current_user;
            showView("dashboard");
            loadUserData();
        } else if (res.lt_remembered_login) {
            const { username, passHash } = res.lt_remembered_login;
            DB.get(["lt_users"], (r2) => {
                const users = r2.lt_users || {};
                if (users[username] && users[username].passHash === passHash) {
                    state.currentUser = username;
                    DB.set({ lt_current_user: username }, () => {
                        showView("dashboard");
                        loadUserData();
                    });
                } else {
                    showView("login");
                }
            });
        } else {
            showView("login");
        }
    });
}

function rememberPendingInviteInstallUrl(inviteUrl) {
    try {
        sessionStorage.setItem("lt_pending_invite_install_url", inviteUrl);
    } catch (e) {}
}

function getPendingInviteInstallUrl() {
    try {
        return sessionStorage.getItem("lt_pending_invite_install_url") || "";
    } catch (e) {
        return "";
    }
}

function clearPendingInviteInstallUrl() {
    try {
        sessionStorage.removeItem("lt_pending_invite_install_url");
    } catch (e) {}
}

function clearMobileSyncClientConfig() {
    try {
        localStorage.removeItem("lt_sync_client_config");
    } catch (e) {}
    CookieStorage.remove("lt_sync_client_config");
    inlogVergeet();
}

function showExtensionInviteInstallMessage(inviteUrl) {
    showView("login");
    const authMsg = document.getElementById("auth-message");
    if (authMsg) {
        authMsg.className = "auth-message invite-install-message";
        authMsg.style.display = "block";
        authMsg.innerHTML = `
            <strong>Usage Dashboard extension required</strong>
            <p>To contribute your data, you need the Usage Dashboard Chrome extension. Ask your dashboard admin to share the extension files, or visit: <a href="https://github.com/DiederenCustomSolutions/usage-dashboard" target="_blank" rel="noopener noreferrer">github.com/DiederenCustomSolutions/usage-dashboard</a></p>
            <div class="invite-install-options">
                <div id="invite-extension-detected" class="invite-install-option invite-extension-detected" style="display:none;">
                    <strong>Extension detected in this Chrome profile</strong>
                    <span id="invite-extension-detected-text">Reload the Usage Dashboard extension in chrome://extensions, then open this invite again.</span>
                    <button type="button" id="btn-copy-detected-extensions-url" class="btn-secondary">Copy chrome://extensions</button>
                </div>
                <div class="invite-install-option">
                    <strong>Already installed in another Chrome profile?</strong>
                    <span>Open this Chrome profile's extensions page, enable Developer mode, choose Load unpacked, and select the same Usage Dashboard folder. If it is already loaded, click Reload first so this profile runs the latest invite flow.</span>
                    <button type="button" id="btn-copy-chrome-extensions-url" class="btn-secondary">Copy chrome://extensions</button>
                </div>
                <div class="invite-install-option">
                    <strong>New user?</strong>
                    <span>Download the project, unzip it, then load the folder as an unpacked Chrome extension.</span>
                    <button type="button" id="btn-download-extension-zip" class="btn-secondary">Download from GitHub</button>
                </div>
            </div>
            <button type="button" id="btn-copy-invite-after-install" class="btn-primary w-100">Copy invite link for after install</button>
        `;
        setupInviteInstallActions(inviteUrl);
        updateInviteInstallDetectedExtension();
    }
    showToast(`<i class="fa-solid fa-circle-info" style="color:var(--color-gemini)"></i> Usage Dashboard extension required to contribute data.`);
}

function setupInviteInstallActions(inviteUrl) {
    const copyExtensionsUrlBtn = document.getElementById("btn-copy-chrome-extensions-url");
    if (copyExtensionsUrlBtn) {
        copyExtensionsUrlBtn.addEventListener("click", () => {
            copyChromeExtensionsUrl();
        });
    }

    const copyDetectedExtensionsUrlBtn = document.getElementById("btn-copy-detected-extensions-url");
    if (copyDetectedExtensionsUrlBtn) {
        copyDetectedExtensionsUrlBtn.addEventListener("click", copyChromeExtensionsUrl);
    }

    const downloadBtn = document.getElementById("btn-download-extension-zip");
    if (downloadBtn) {
        downloadBtn.addEventListener("click", () => {
            window.open("https://github.com/DiederenCustomSolutions/usage-dashboard/archive/refs/heads/main.zip", "_blank", "noopener,noreferrer");
        });
    }

    const copyInviteBtn = document.getElementById("btn-copy-invite-after-install");
    if (copyInviteBtn) {
        copyInviteBtn.addEventListener("click", () => {
            navigator.clipboard.writeText(inviteUrl || window.location.href)
                .then(() => showToast(`<i class="fa-solid fa-copy"></i> Invite link copied. Open it again after loading the extension.`))
                .catch(() => showToast(`<i class="fa-solid fa-circle-exclamation"></i> Could not copy invite link.`));
        });
    }

    const authForm = document.getElementById("auth-form");
    if (authForm) authForm.style.display = "none";

    const mobilePairing = document.getElementById("mobile-pairing-section");
    if (mobilePairing) mobilePairing.style.display = "none";
}

function copyChromeExtensionsUrl() {
    navigator.clipboard.writeText("chrome://extensions")
        .then(() => showToast(`<i class="fa-solid fa-copy"></i> chrome://extensions copied. Reload Usage Dashboard in this Chrome profile.`))
        .catch(() => showToast(`<i class="fa-solid fa-circle-exclamation"></i> Could not copy chrome://extensions.`));
}

function updateInviteInstallDetectedExtension() {
    detectInstalledExtension()
        .then((info) => {
            if (!info || info.status !== "installed") return;

            const detected = document.getElementById("invite-extension-detected");
            const text = document.getElementById("invite-extension-detected-text");
            if (detected) detected.style.display = "grid";
            if (text) {
                text.textContent = `Usage Dashboard extension is installed in this Chrome profile${info.version ? ` (v${info.version})` : ""}. Reload it in chrome://extensions, then open this invite again.`;
            }
        })
        .catch(() => {});
}

function detectInstalledExtension() {
    return new Promise((resolve) => {
        try {
            if (!window.chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
                resolve(null);
                return;
            }

            let settled = false;
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    resolve(null);
                }
            }, 900);

            chrome.runtime.sendMessage(EXTENSION_ID, { type: "USAGE_DASHBOARD_PING" }, (response) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (chrome.runtime.lastError || !response) {
                    resolve(null);
                    return;
                }
                resolve(response);
            });
        } catch (e) {
            resolve(null);
        }
    });
}

// Simple hash for password profiles
function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = (hash << 5) - hash + str.charCodeAt(i);
        hash |= 0;
    }
    return "h" + Math.abs(hash);
}

function showView(view) {
    const loginBox = document.getElementById("login-container");
    const dashBox = document.getElementById("dashboard-container");
    document.body.classList.toggle("auth-view", view === "login");
    document.body.classList.toggle("dashboard-view", view !== "login");
    
    if (view === "login") {
        loginBox.style.display = "block";
        dashBox.style.display = "none";
        loginBox.removeAttribute("aria-hidden");
        dashBox.setAttribute("aria-hidden", "true");
    } else {
        loginBox.style.display = "none";
        dashBox.style.display = "block";
        loginBox.setAttribute("aria-hidden", "true");
        dashBox.removeAttribute("aria-hidden");
    }
}

/* ==========================================================================
   SETTINGS NORMALISATIE & BLOK-ZICHTBAARHEID
   ========================================================================== */
// Zorgt dat oudere opgeslagen settings altijd de nieuwe velden krijgen
// (zoals visibleBlocks), zodat we nergens op undefined hoeven te checken.
function normalizeUserSettings(s) {
    s = s || {};
    if (!s.claude)  s.claude  = { limitTokens: 200000, windowHours: 5 };
    if (!s.chatgpt) s.chatgpt = { limitMessages: 120, windowHours: 3 };
    if (!s.gemini)  s.gemini  = { limitMessages: 100, windowHours: 24 };
    if (!s.zai)     s.zai     = { limitMessages: 100, windowHours: 24 };
    const vb = s.visibleBlocks || {};
    s.visibleBlocks = {
        claude:  vb.claude  !== false,
        chatgpt: vb.chatgpt !== false,
        codex:   vb.codex   !== false,
        antigravity: vb.antigravity !== false,
        gemini:  vb.gemini  !== false,
        zai:     vb.zai     !== false
    };
    return s;
}

// Globale schakelaar (Settings → Visible Blocks). Harde uit-zetter voor het hele dashboard.
// Leest nu uit de GEDEELDE dashboardConfig (providersOff) zodat het over profielen synct.
function isBlockVisible(provider) {
    return !isProviderOff(provider);
}

// Heeft dit profiel daadwerkelijk data voor deze provider? (= ingelogd / pagina geopend)
// Bepaalt of een blok standaard verschijnt — geen data → niet tonen.
function hasProviderData(provider, syncStatus, logs) {
    syncStatus = syncStatus || {};
    logs = logs || [];
    // Subscription ended: hide the tile, also when old logs remain.
    if (syncStatus.ended && syncStatus.ended[provider] && !syncStatus[provider]) return false;
    if (provider === "claude")  return !!syncStatus.claude  || logs.some(l => l.model === "claude");
    // ChatGPT omvat ook de maandelijkse limiet (intern: syncStatus.codex) voor gratis/personal accounts
    if (provider === "chatgpt") return !!syncStatus.chatgpt || !!syncStatus.codex || logs.some(l => l.model === "chatgpt");
    if (provider === "antigravity") return !!syncStatus.antigravity;
    if (provider === "gemini")  return !!syncStatus.gemini;
    if (provider === "zai")     return !!syncStatus.zai     || logs.some(l => l.model === "zai");
    return false;
}

// Welke profielcontext toont de enkel-profiel (statische) weergave nu?
function getCurrentProfileContext() {
    const pid = state.selectedProfileId;
    if (pid && state.cloudProfiles && state.cloudProfiles[pid]) {
        return { profileId: pid, syncStatus: state.cloudProfiles[pid].syncStatus || {}, logs: [], isMe: false };
    }
    return { profileId: state.myProfileId || "me", syncStatus: withMeter(state.myProfileId, state.syncStatus || {}), logs: state.userLogs || [], isMe: true };
}

// Past zichtbaarheid toe op de statische cards:
//  - automatisch verbergen als er geen data is (alleen tonen waar je op ingelogd bent)
//  - respecteert de globale Settings-toggle én de per-profiel handmatige verberging
function applyBlockVisibility() {
    const ctx = getCurrentProfileContext();
    const map = { claude: "card-claude", chatgpt: "card-chatgpt", antigravity: "card-antigravity", gemini: "card-gemini", zai: "card-zai" };
    const hiddenWithData = [];
    Object.keys(map).forEach(provider => {
        const el = document.getElementById(map[provider]);
        if (!el) return;
        const dataPresent = hasProviderData(provider, ctx.syncStatus, ctx.logs);
        const shown       = isBlockAdded(ctx.profileId, provider);     // expliciet toegevoegd
        const globalOff   = !isBlockVisible(provider);
        const localHidden = isBlockHidden(ctx.profileId, provider);
        el.style.display = ((dataPresent || shown) && !globalOff && !localHidden) ? "" : "none";
        // Werk de pid bij op de (geïnjecteerde) verberg-knop van deze card
        const hb = el.querySelector(".block-hide-btn");
        if (hb) hb.setAttribute("data-pid", ctx.profileId);
        // Verborgen maar wél data of expliciet toegevoegd → aanbieden om te herstellen
        if ((dataPresent || shown) && !globalOff && localHidden) hiddenWithData.push(provider);
    });
    renderStaticRestoreBar(ctx.profileId, hiddenWithData);
}

// Voegt één keer een verberg-knop (oogje) toe aan elke statische card.
function addStaticHideButtons() {
    const map = { claude: "card-claude", chatgpt: "card-chatgpt", antigravity: "card-antigravity", gemini: "card-gemini", zai: "card-zai" };
    Object.keys(map).forEach(provider => {
        const card = document.getElementById(map[provider]);
        if (!card) return;
        const header = card.querySelector(".provider-header");
        if (!header || header.querySelector(".block-hide-btn")) return;
        const btn = document.createElement("button");
        btn.className = "block-hide-btn";
        btn.title = "Remove this block from your dashboard";
        btn.innerHTML = '<i class="fa-solid fa-xmark"></i>';
        btn.addEventListener("click", () => {
            const pid = btn.getAttribute("data-pid") || (state.myProfileId || "me");
            removeBlockFromView(pid, provider);
            applyBlockVisibility();
            renderMultiProfileCards();
        });
        // Groepeer de bestaande badge + de knop rechts in de header
        const badge = header.querySelector(".badge");
        const actions = document.createElement("div");
        actions.className = "provider-header-actions";
        actions.style.cssText = "display:flex;align-items:center;gap:8px;flex-shrink:0;";
        if (badge) actions.appendChild(badge);
        actions.appendChild(btn);
        header.appendChild(actions);
    });
}

// "Blok toevoegen": opent de inlog/usage-pagina van een provider zodat het blok verschijnt.
function getProviderLoginUrl(provider) {
    if (provider === "claude")  return "https://claude.ai/settings/usage";
    if (provider === "chatgpt") return CHATGPT_USAGE_URL;
    if (provider === "antigravity") return "https://antigravity.google.com";
    if (provider === "gemini")  return "https://gemini.google.com/usage";
    if (provider === "zai")     return "https://z.ai/manage-apikey/coding-plan/personal/usage";
    return null;
}

function openProviderLogin(provider) {
    const ctx = getCurrentProfileContext();
    // Expliciet tonen (ook providers zonder usage-pagina zoals Gemini) — gedeeld via de cloud.
    addBlockToView(ctx.profileId, provider);
    if (isProviderOff(provider)) setProviderOff(provider, false);  // globale uit opheffen
    const url = getProviderLoginUrl(provider);
    if (url) {
        if (typeof chrome !== "undefined" && chrome.tabs) {
            chrome.tabs.create({ url, active: true }, () => { void chrome.runtime.lastError; });
        } else {
            window.open(url, "_blank");
        }
    }
    applyBlockVisibility();
    renderMultiProfileCards();
    const panel = document.getElementById("add-block-panel");
    if (panel) panel.style.display = "none";
    showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> ${PROVIDER_META[provider].name} block added. The tab opened so you can log in / load your usage.`);
}

function renderAddBlockPanel() {
    const panel = document.getElementById("add-block-panel");
    if (!panel) return;
    const ctx = getCurrentProfileContext();
    panel.innerHTML = PROVIDER_ORDER.map(p => {
        const meta = PROVIDER_META[p];
        const has = hasProviderData(p, ctx.syncStatus, ctx.logs);
        const shown = isBlockAdded(ctx.profileId, p);
        const hidden = isBlockHidden(ctx.profileId, p) || !isBlockVisible(p);
        const status = hidden ? "Hidden — click to restore" : ((has || shown) ? "Active" : "Not loaded — opens its page");
        return `<button class="add-block-item" data-add-provider="${p}">
            <span class="block-toggle-dot" style="background:var(--color-${meta.cls});"></span>
            <span style="flex:1;text-align:left;">${meta.name}</span>
            <span style="font-size:0.72rem;color:var(--text-muted);">${status}</span>
        </button>`;
    }).join("");
    panel.querySelectorAll(".add-block-item").forEach(b => {
        b.addEventListener("click", () => openProviderLogin(b.getAttribute("data-add-provider")));
    });
}

// Block FAB (+ knop rechtsboven de grid): voegt blokken toe én herstelt verborgen blokken.
function renderBlockFabMenu() {
    const menu = document.getElementById("block-fab-menu");
    const badge = document.getElementById("block-fab-hidden-badge");
    if (!menu) return;
    const ctx = getCurrentProfileContext();
    const pid = ctx.profileId;

    // Verzamel verborgen blokken uit alle zichtbare profielen (eigen + cloud)
    const allProfileMap = { ...(state.cloudProfiles || {}) };
    if (state.myProfileId) {
        allProfileMap[state.myProfileId] = allProfileMap[state.myProfileId] || { label: state.myProfileLabel || "This profile", syncStatus: state.syncStatus };
    }
    const hiddenItems = []; // { pid, provider, label }
    Object.entries(allProfileMap).forEach(([id, profile]) => {
        PROVIDER_ORDER.forEach(p => {
            if (!isBlockVisible(p)) return; // globaal uit → aparte toggle in Settings
            const present = hasProviderData(p, profile.syncStatus || {}, []) || isBlockAdded(id, p);
            if (!present) return;
            if (isBlockHidden(id, p)) hiddenItems.push({ pid: id, provider: p, label: profile.label || id });
        });
    });
    // Dedupliceer voor single-profiel weergave (pid kan eigen id zijn)
    const hiddenWithData = hiddenItems;

    // Badge bijhouden op de FAB-knop
    if (badge) {
        if (hiddenWithData.length > 0) {
            badge.textContent = hiddenWithData.length;
            badge.style.display = "flex";
        } else {
            badge.style.display = "none";
        }
    }

    let html = `<div class="fab-menu-section-title"><i class="fa-solid fa-plus"></i> Add a block</div>`;
    html += PROVIDER_ORDER.map(p => {
        const meta = PROVIDER_META[p];
        const has  = hasProviderData(p, ctx.syncStatus, ctx.logs);
        const shown  = isBlockAdded(pid, p);
        const hidden = isBlockHidden(pid, p) || !isBlockVisible(p);
        const status = hidden ? "Hidden" : (has || shown ? "Active" : "Not loaded");
        return `<button class="add-block-item" data-add-provider="${p}">
            <span class="block-toggle-dot" style="background:var(--color-${meta.cls});"></span>
            <span style="flex:1;text-align:left;">${meta.name}</span>
            <span style="font-size:0.72rem;color:var(--text-muted);">${status}</span>
        </button>`;
    }).join("");

    if (hiddenWithData.length > 0) {
        html += `<div class="fab-menu-section-title" style="margin-top:4px;"><i class="fa-solid fa-eye"></i> Restore hidden</div>`;
        html += hiddenWithData.map((h, i) => {
            const meta = PROVIDER_META[h.provider];
            const showProfile = hiddenWithData.filter(x => x.provider === h.provider).length > 1;
            const label = showProfile ? `${escapeHtmlSafe(h.label)} · ${meta.name}` : meta.name;
            return `<button class="add-block-item fab-restore-item" data-restore-idx="${i}">
                <span class="block-toggle-dot" style="background:var(--color-${meta.cls});"></span>
                <span style="flex:1;text-align:left;">${label}</span>
                <span style="font-size:0.72rem;color:var(--green-text, #86efac);"><i class="fa-solid fa-rotate-left"></i> Restore</span>
            </button>`;
        }).join("");
    }

    const grid = activeTileGrid();
    if (grid && grid.style.display !== "none" && grid.querySelector(".mp-card")) {
        html += `<div class="fab-menu-section-title" style="margin-top:4px;"><i class="fa-solid fa-up-down-left-right"></i> Layout</div>
        <button class="add-block-item" id="fab-arrange-tiles">
            <span style="flex:1;text-align:left;">${tileArrangeMode ? "Done arranging" : "Arrange tiles"}</span>
            <span style="font-size:0.72rem;color:var(--text-muted);">this device</span>
        </button>`;
    }

    menu.innerHTML = html;

    const arrangeBtn = menu.querySelector("#fab-arrange-tiles");
    if (arrangeBtn) arrangeBtn.addEventListener("click", () => {
        menu.style.display = "none";
        setTileArrangeMode(!tileArrangeMode);
    });

    menu.querySelectorAll(".add-block-item[data-add-provider]").forEach(b => {
        b.addEventListener("click", () => {
            openProviderLogin(b.getAttribute("data-add-provider"));
            menu.style.display = "none";
        });
    });
    menu.querySelectorAll(".fab-restore-item[data-restore-idx]").forEach(b => {
        b.addEventListener("click", () => {
            const item = hiddenWithData[parseInt(b.getAttribute("data-restore-idx"))];
            if (!item) return;
            clearBlockOverride(item.pid, item.provider);
            applyBlockVisibility();
            renderMultiProfileCards();
            menu.style.display = "none";
        });
    });
}

function initBlockFab() {
    const btn  = document.getElementById("btn-psm-blocks");
    const menu = document.getElementById("block-fab-menu");
    if (!btn || !menu) return;
    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const open = menu.style.display !== "none";
        if (open) { menu.style.display = "none"; return; }
        renderBlockFabMenu();
        menu.style.display = "block";
    });
}

// Delegeert naar renderBlockFabMenu zodat bestaande aanroepplaatsen blijven werken.
function renderStaticRestoreBar(profileId, providers) {
    renderBlockFabMenu();
}

// Toont welk profiel of welke weergave actief is boven de kaarten-grid.
// Werkt de profile-switcher knop in de header bij (label + statusstip).
function updateProfileContextBar() {
    const dot   = document.getElementById("ps-status-dot");
    const label = document.getElementById("ps-label");
    if (!dot || !label) return;

    const allProfileMap = { ...(state.cloudProfiles || {}) };
    if (state.myProfileId) {
        allProfileMap[state.myProfileId] = {
            label: state.myProfileLabel || "This profile",
            lastSeen: Date.now(),
            ...(allProfileMap[state.myProfileId] || {})
        };
    }
    const ids = Object.keys(allProfileMap);
    const pid = state.selectedProfileId;

    if (!pid || ids.length <= 1) {
        dot.style.background = "var(--color-gemini)";
        label.textContent = ids.length > 1
            ? "All profiles"
            : (allProfileMap[ids[0]]?.label || "Dashboard");
    } else {
        const profile = allProfileMap[pid] || {};
        const onlineSt = profileOnlineStatus(profile.lastSeen);
        dot.style.background = onlineSt.color;
        label.textContent = profile.label || pid;
    }
}

// Opent het profielen-zijpaneel vanuit code.
function openProfilesSidebar() {
    const sidebar = document.getElementById("profiles-sidebar");
    const overlay = document.getElementById("profiles-sidebar-overlay");
    if (sidebar) sidebar.classList.add("open");
    if (overlay) overlay.classList.add("open");
}

// Header profile switcher dropdown.
function initHeaderProfileSwitcher() {
    const btn    = document.getElementById("btn-profile-switcher");
    const menu   = document.getElementById("profile-switcher-menu");
    const manage = document.getElementById("btn-psm-manage");
    if (!btn || !menu) return;

    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (menu.style.display !== "none") { menu.style.display = "none"; return; }
        renderPsmProfileList();
        menu.style.display = "block";
    });
    document.addEventListener("click", (e) => {
        if (!btn.contains(e.target) && !menu.contains(e.target)) menu.style.display = "none";
    });
    if (manage) manage.addEventListener("click", () => {
        menu.style.display = "none";
        openProfilesSidebar();
    });
}

function renderPsmProfileList() {
    const list = document.getElementById("psm-profile-list");
    if (!list) return;
    const allProfileMap = { ...(state.cloudProfiles || {}) };
    if (state.myProfileId) {
        allProfileMap[state.myProfileId] = {
            label: state.myProfileLabel || "This profile",
            ...(allProfileMap[state.myProfileId] || {}),
            lastSeen: allProfileMap[state.myProfileId]?.lastSeen || Date.now()
        };
    }
    const ids = Object.keys(allProfileMap);
    let html = "";

    if (ids.length > 1) {
        const allActive = !state.selectedProfileId ? "active" : "";
        const onlineCount = Object.values(allProfileMap).filter(p => (Date.now() - (p.lastSeen || 0)) < 10 * 60 * 1000).length;
        html += `<button class="psm-profile-item ${allActive}" data-psm-pid="all">
            <span class="psm-dot" style="background:var(--color-gemini);"></span>
            <span class="psm-name">All profiles</span>
            <span style="font-size:0.68rem;color:var(--text-muted);">${onlineCount} online</span>
        </button>`;
    }
    ids.forEach(id => {
        const p = allProfileMap[id];
        const onlineSt = profileOnlineStatus(p.lastSeen);
        const isMe = id === state.myProfileId;
        const active = state.selectedProfileId === id || (ids.length === 1 && !state.selectedProfileId) ? "active" : "";
        html += `<button class="psm-profile-item ${active}" data-psm-pid="${escapeHtmlSafe(id)}">
            <span class="psm-dot" style="background:${onlineSt.color};"></span>
            <span class="psm-name">${escapeHtmlSafe(p.label || id)}</span>
            ${isMe ? `<i class="fa-solid fa-desktop" style="font-size:0.65rem;opacity:0.5;flex-shrink:0;"></i>` : ""}
        </button>`;
    });

    list.innerHTML = html;
    list.querySelectorAll(".psm-profile-item[data-psm-pid]").forEach(btn => {
        btn.addEventListener("click", () => {
            const pid = btn.getAttribute("data-psm-pid");
            state.selectedProfileId = (pid === "all") ? null : pid;
            document.getElementById("profile-switcher-menu").style.display = "none";
            renderProfileBar();
            renderDashboardProgress();
            applyBlockVisibility();
            renderMultiProfileCards();
            updateScraperStatusLabels();
        });
    });
}

// Sidebar open/sluit logica voor het profielen-zijpaneel.
function initProfilesSidebar() {
    const sidebar  = document.getElementById("profiles-sidebar");
    const overlay  = document.getElementById("profiles-sidebar-overlay");
    const closeBtn = document.getElementById("btn-close-sidebar");
    if (!sidebar) return;

    function closeSidebar() {
        sidebar.classList.remove("open");
        if (overlay) overlay.classList.remove("open");
    }
    if (closeBtn) closeBtn.addEventListener("click", closeSidebar);
    if (overlay)  overlay.addEventListener("click", closeSidebar);
}

function initOnboardingWizard() {
    const modal = document.getElementById("onboarding-modal");
    if (!modal) return;

    const openButtons = [
        document.getElementById("btn-open-onboarding-banner"),
        document.getElementById("btn-open-onboarding-sidebar")
    ].filter(Boolean);

    openButtons.forEach(btn => btn.addEventListener("click", () => openOnboardingWizard()));

    const closeBtn = document.getElementById("btn-close-onboarding");
    if (closeBtn) closeBtn.addEventListener("click", closeOnboardingWizard);
    modal.addEventListener("click", (e) => {
        if (e.target === modal) closeOnboardingWizard();
    });

    modal.querySelectorAll(".onboarding-step").forEach(btn => {
        btn.addEventListener("click", () => setOnboardingStep(btn.getAttribute("data-onboarding-step")));
    });

    const createBtn = document.getElementById("btn-onboarding-create-own");
    if (createBtn) createBtn.addEventListener("click", createOwnDashboardFromOnboarding);

    const joinBtn = document.getElementById("btn-onboarding-join");
    if (joinBtn) joinBtn.addEventListener("click", () => {
        const input = document.getElementById("onboarding-join-url");
        const value = input ? input.value.trim() : "";
        if (!value) {
            showToast(`<i class="fa-solid fa-circle-exclamation"></i> Paste an invite link first.`);
            return;
        }
        joinExistingSync(value);
        closeOnboardingWizard();
    });

    const inviteBtn = document.getElementById("btn-onboarding-build-invite");
    if (inviteBtn) inviteBtn.addEventListener("click", buildAccountInviteFromOnboarding);
}

function openOnboardingWizard(step = "account") {
    const modal = document.getElementById("onboarding-modal");
    if (!modal) return;
    modal.style.display = "flex";
    modal.setAttribute("aria-hidden", "false");
    setOnboardingStep(step);
    prefillOnboardingFields();
}

function closeOnboardingWizard() {
    const modal = document.getElementById("onboarding-modal");
    if (!modal) return;
    modal.style.display = "none";
    modal.setAttribute("aria-hidden", "true");
}

function setOnboardingStep(step) {
    const modal = document.getElementById("onboarding-modal");
    if (!modal) return;
    modal.querySelectorAll(".onboarding-step").forEach(btn => {
        btn.classList.toggle("active", btn.getAttribute("data-onboarding-step") === step);
    });
    modal.querySelectorAll(".onboarding-panel").forEach(panel => {
        panel.classList.toggle("active", panel.getAttribute("data-onboarding-panel") === step);
    });
}

function prefillOnboardingFields() {
    DB.get(["lt_profile_label"], (res) => {
        const label = (res.lt_profile_label || "").trim();
        const own = document.getElementById("onboarding-own-name");
        if (own && !own.value) own.value = label && label !== "Dashboard User" ? label : "My Dashboard";
        const account = document.getElementById("onboarding-account-name");
        if (account && !account.value) account.value = "";
    });
}

function dbGetPromise(keys) {
    return new Promise(resolve => DB.get(keys, resolve));
}

function dbSetPromise(data) {
    return new Promise(resolve => DB.set(data, resolve));
}

function getOrCreateProfileId(existingId) {
    if (existingId) return existingId;
    return "pid-" + Date.now().toString(36) + "-" + Math.random().toString(36).substr(2, 6);
}

async function createOwnDashboardFromOnboarding() {
    const btn = document.getElementById("btn-onboarding-create-own");
    const result = document.getElementById("onboarding-own-result");
    const nameInput = document.getElementById("onboarding-own-name");
    const providerSelect = document.getElementById("onboarding-own-provider");
    const label = (nameInput && nameInput.value.trim()) || "My Dashboard";
    const providerId = providerSelect && SYNC_PROVIDERS[providerSelect.value] ? providerSelect.value : "firebase";

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Creating dashboard...`;
    }

    try {
        const current = await dbGetPromise(["lt_profile_id"]);
        const profileId = getOrCreateProfileId(current.lt_profile_id);
        const pairingKey = "LT-" + Math.random().toString(36).substring(2, 8).toUpperCase();
        const doc = {
            logs: state.userLogs || [],
            threads: state.userThreads || [],
            settings: state.userSettings,
            syncStatus: state.syncStatus || {},
            dashboardConfig: ensureDashboardConfig(),
            profiles: {
                [profileId]: {
                    label,
                    syncStatus: state.syncStatus || {},
                    lastSeen: Date.now()
                }
            }
        };
        const encryptedStr = CryptoSync.encrypt(JSON.stringify(doc), pairingKey);
        const binId = await SYNC_PROVIDERS[providerId].createBin({ data: encryptedStr });
        const syncConfig = { enabled: true, pairingKey, binId, provider: providerId };

        await dbSetPromise({
            lt_sync_config: syncConfig,
            lt_profile_id: profileId,
            lt_profile_label: label,
            lt_current_user: label
        });
        state.currentUser = label;
        state.myProfileId = profileId;
        state.myProfileLabel = label;

        renderMobileSyncSettings();
        loadCloudProfilesForDesktop();
        renderProfileBar();
        updateProfileContextBar();

        if (result) {
            result.style.display = "block";
            result.innerHTML = `
                <strong>Dashboard created.</strong>
                <ol>
                    <li>Open your AI account in this Chrome profile.</li>
                    <li>Use the Claude or ChatGPT shortcut in the header.</li>
                    <li>After the usage page loads, your card appears automatically.</li>
                </ol>
                <div style="margin-top:8px;">Sync bin: <code>${escapeHtmlSafe(binId)}</code></div>
            `;
        }
        showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Dashboard created for ${escapeHtmlSafe(label)}.`);
    } catch (err) {
        console.error("[Onboarding] create own dashboard failed:", err);
        if (result) {
            result.style.display = "block";
            result.innerHTML = `<strong>Could not create dashboard.</strong><br>Check your connection and try again.`;
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = `<i class="fa-solid fa-wand-magic-sparkles"></i> Create my dashboard`;
        }
    }
}

function buildInviteUrlFromConfig(config, fromLabel) {
    if (!config || !config.enabled || !config.pairingKey || !config.binId) return "";
    const hostUrl = DEFAULT_PWA_HOST.replace(/\/+$/, "");
    const params = new URLSearchParams({
        key: config.pairingKey,
        bin: config.binId,
        join: "1",
        from: fromLabel || "Dashboard Admin"
    });
    if (config.provider) params.set("provider", config.provider);
    return `${hostUrl}/index.html?${params.toString()}`;
}

async function buildAccountInviteFromOnboarding() {
    const result = document.getElementById("onboarding-account-result");
    const nameInput = document.getElementById("onboarding-account-name");
    const providerSelect = document.getElementById("onboarding-account-provider");
    const targetName = (nameInput && nameInput.value.trim()) || "New account";
    const provider = providerSelect ? providerSelect.value : "chatgpt";

    const res = await dbGetPromise(["lt_sync_config", "lt_profile_label"]);
    const inviteUrl = buildInviteUrlFromConfig(res.lt_sync_config, res.lt_profile_label || state.myProfileLabel || "Dashboard Admin");
    if (!inviteUrl) {
        if (result) {
            result.style.display = "block";
            result.innerHTML = `<strong>No active sync yet.</strong><br>First create your own dashboard or generate a pairing code in Settings.`;
        }
        return;
    }

    const providerUrl = getProviderLoginUrl(provider);
    if (result) {
        result.style.display = "block";
        result.innerHTML = `
            <strong>Invite prepared for ${escapeHtmlSafe(targetName)}.</strong>
            <ol>
                <li>Create or open a separate Chrome profile for this account.</li>
                <li>Load or reload the Usage Dashboard extension in that profile.</li>
                <li>Open this invite link and accept it:</li>
            </ol>
            <code>${escapeHtmlSafe(inviteUrl)}</code>
            <div class="onboarding-actions" style="margin-top:10px;">
                <button type="button" id="btn-copy-onboarding-invite" class="btn-secondary"><i class="fa-solid fa-copy"></i> Copy invite</button>
                ${providerUrl ? `<a class="btn-secondary onboarding-doc-link" href="${providerUrl}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square"></i> Open ${escapeHtmlSafe(PROVIDER_META[provider]?.name || provider)}</a>` : ""}
            </div>
            <div style="margin-top:8px;color:var(--text-muted);">After the first scrape, use the ✎ icon on the card to label it "${escapeHtmlSafe(targetName)}".</div>
        `;
        const copyBtn = document.getElementById("btn-copy-onboarding-invite");
        if (copyBtn) copyBtn.addEventListener("click", () => {
            navigator.clipboard.writeText(inviteUrl)
                .then(() => showToast(`<i class="fa-solid fa-copy"></i> Invite copied for ${escapeHtmlSafe(targetName)}.`));
        });
    }
}

// Houdt de checkboxes in Settings in sync met de GEDEELDE config (providersOff).
function renderVisibleBlockToggles() {
    ["claude", "chatgpt", "antigravity", "gemini", "zai"].forEach(provider => {
        const cb = document.getElementById(`vb-${provider}`);
        if (cb) cb.checked = !isProviderOff(provider);
    });
}

// Bedraad de checkboxes één keer bij init: gedeeld opslaan + toepassen bij wijziging.
function initVisibleBlockToggles() {
    const list = document.getElementById("visible-blocks-list");
    if (!list) return;
    list.addEventListener("change", (e) => {
        const cb = e.target.closest("input[type=checkbox][data-block]");
        if (!cb) return;
        const provider = cb.getAttribute("data-block");
        setProviderOff(provider, !cb.checked);   // gedeeld via dashboardConfig
        applyBlockVisibility();
        renderMultiProfileCards();
    });
}

/* ==========================================================================
   DATA HANDLERS (LOAD & SAVE)
   ========================================================================== */
function loadUserData(callback) {
    if (!state.currentUser) return;
    
    DB.get(["lt_users"], (res) => {
        const users = res.lt_users || {};
        let user = users[state.currentUser];
        
        const finish = () => {
            state.userLogs = user.logs || [];
            state.userThreads = user.threads || [];
            state.userSettings = normalizeUserSettings(user.settings || state.userSettings);
            state.syncStatus = user.syncStatus || { claude: null, chatgpt: null };

            document.getElementById("display-username").innerText = state.currentUser;

            updateUI();
            if (callback) callback();
            loadCloudProfilesForDesktop();
        };

        if (!user) {
            user = createDefaultUserProfile();
            users[state.currentUser] = user;
            DB.set({ lt_users: users }, finish);
        } else {
            finish();
        }
    });
}

function createDefaultUserProfile(passHash = null) {
    return {
        passHash,
        logs: [],
        threads: [],
        settings: {
            claude: { limitTokens: 200000, windowHours: 5 },
            chatgpt: { limitMessages: 120, windowHours: 3 },
            gemini: { limitMessages: 100, windowHours: 24 },
            zai: { limitMessages: 100, windowHours: 24 }
        },
        syncStatus: { claude: null, chatgpt: null, zai: null }
    };
}

function saveUserData(callback) {
    if (!state.currentUser) return;
    
    DB.get(["lt_users"], (res) => {
        const users = res.lt_users || {};
        users[state.currentUser] = {
            logs: state.userLogs,
            threads: state.userThreads,
            settings: state.userSettings,
            syncStatus: state.syncStatus
        };
        
        DB.set({ lt_users: users }, () => {
            if (callback) callback();
            
            // Push updates to cloud if cloud sync is active
            pushUserDataToCloud();
        });
    });
}

/* ==========================================================================
   DOM & UI SYNCHRONIZER
   ========================================================================== */
function updateUI() {
    renderDashboardProgress();
    renderLogsList();
    renderAnalyticsChart();
    updateScraperStatusLabels();
    renderProfileBar();
    renderGettingStartedBanner();
    applyBlockVisibility();
    renderVisibleBlockToggles();
    renderMultiProfileCards();
    renderAddMeasuring();
}

// 1. Calculate and Render Limits Helper
function updateParallelPace(provider, prefix, capPct, timePct) {
    const capBar = document.getElementById(`${prefix}-cap-bar-${provider}`);
    const capPctLbl = document.getElementById(`${prefix}-cap-pct-${provider}`);
    const timeBar = document.getElementById(`${prefix}-time-bar-${provider}`);
    const timePctLbl = document.getElementById(`${prefix}-time-pct-${provider}`);
    const statusBox = document.getElementById(`${prefix}-status-box-${provider}`);
    const statusText = document.getElementById(`${prefix}-status-text-${provider}`);
    
    if (!capBar) return;
    
    // Constrain 0 to 100
    capPct = Math.max(0, Math.min(100, Math.round(capPct)));
    timePct = Math.max(0, Math.min(100, Math.round(timePct)));
    
    // Set widths & labels
    capBar.style.width = `${capPct}%`;
    if (capPctLbl) capPctLbl.innerText = `${capPct}%`;
    
    timeBar.style.width = `${timePct}%`;
    if (timePctLbl) timePctLbl.innerText = `${timePct}%`;
    // Thin outer ring around the tile ring = time left until the session reset.
    if (prefix === "pace") setTimerRing(`ring-time-${provider}`, timePct);
    if (prefix === "weekly") {
        const slot = document.getElementById(`week-slot-${provider}`);
        if (slot) slot.innerHTML = weekDonutHTML(provider, { capPct, timePct });
    }
    
    // Style capacity bar dynamically based on percentage
    if (capPct < 20) {
        capBar.style.backgroundColor = "var(--accent-red)";
    } else if (capPct < 50) {
        capBar.style.backgroundColor = "var(--accent-yellow)";
    } else {
        capBar.style.backgroundColor = ""; // revert to provider default css
    }
    
    // Pace Evaluation
    if (statusBox && statusText) {
        statusBox.className = "parallel-status"; // clear old classes
        
        if (capPct >= timePct) {
            statusBox.classList.add("safe");
            statusText.innerHTML = `<i class="fa-solid fa-circle-check"></i> On Track (Veilig)`;
        } else {
            const gap = timePct - capPct;
            if (gap <= 15) {
                statusBox.classList.add("warning");
                statusText.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> Let op (Tempo Hoog)`;
            } else {
                statusBox.classList.add("danger");
                statusText.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> Te Snel (Gevaar)`;
            }
        }
    }
}

function getNextWeeklyResetMs(dayName, timeStr) {
    const days = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, zondag: 0, maandag: 1, dinsdag: 2, woensdag: 3, donderdag: 4, vrijdag: 5, zaterdag: 6 };
    const lowerDay = dayName.toLowerCase();
    // Probeer eerst de volledige naam, dan de eerste 3 tekens, anders standaard dinsdag
    let targetDayNum = days[lowerDay] !== undefined ? days[lowerDay] : (days[lowerDay.substring(0, 3)] !== undefined ? days[lowerDay.substring(0, 3)] : 2);
    if (targetDayNum === undefined) {
        targetDayNum = 2; // Default to Tuesday
    }
    
    let targetHours = 6;
    let targetMins = 0;
    const timeMatch = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (timeMatch) {
        targetHours = parseInt(timeMatch[1]);
        targetMins = parseInt(timeMatch[2]);
        const ampm = timeMatch[3];
        if (ampm && ampm.toUpperCase() === "PM" && targetHours < 12) {
            targetHours += 12;
        } else if (ampm && ampm.toUpperCase() === "AM" && targetHours === 12) {
            targetHours = 0;
        }
    }
    
    const now = new Date();
    const resultDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), targetHours, targetMins, 0, 0);
    
    let daysDiff = targetDayNum - now.getDay();
    if (daysDiff < 0 || (daysDiff === 0 && now.getTime() >= resultDate.getTime())) {
        daysDiff += 7;
    }
    resultDate.setDate(resultDate.getDate() + daysDiff);
    return resultDate.getTime();
}

function renderDashboardProgress() {
    const now = Date.now();
    updateUsageCache(now); // Reuse the dashboard clock; no fetch and no new timer.

    // Profile filtering: gebruik syncStatus van geselecteerd profiel, anders geaggregeerd.
    // try/finally garandeert dat state.syncStatus altijd hersteld wordt, ook bij fouten.
    const _savedSyncStatus = state.syncStatus;
    try {
    if (state.selectedProfileId && state.cloudProfiles && state.cloudProfiles[state.selectedProfileId]) {
        state.syncStatus = state.cloudProfiles[state.selectedProfileId].syncStatus || { claude: null, chatgpt: null };
    } else {
        state.syncStatus = withMeter(state.myProfileId, state.syncStatus);
    }

    // --- A. CLAUDE PRO CALCULATIONS ---
    const claudeSettings = state.userSettings.claude;
    const claudeWindowMs = claudeSettings.windowHours * 60 * 60 * 1000;
    
    let claudeTokensUsed = 0;
    let claudeLastSyncTime = "Not synced";
    let claudePct = 100;
    
    // Check if we have browser scrape data
    if (state.syncStatus.claude) {
        const sync = state.syncStatus.claude;
        claudeLastSyncTime = "Tab sync: " + formatTimeAgo(sync.lastSynced);
        
        // Find prompts logged AFTER the sync took place
        const newLogs = state.userLogs.filter(l => l.model === "claude" && l.timestamp > sync.lastSynced);
        const newTokens = newLogs.reduce((sum, l) => sum + l.tokens, 0);
        
        // Dynamic deduction
        claudeTokensUsed = Math.min(claudeSettings.limitTokens, (sync.tokensUsed || 0) + newTokens);
        claudePct = Math.max(0, (sync.pctRemaining !== undefined && sync.pctRemaining !== null ? sync.pctRemaining : 100) - Math.round((newTokens / claudeSettings.limitTokens) * 100));
    } else {
        // Fallback to strict rolling calculations
        const recentLogs = state.userLogs.filter(l => l.model === "claude" && (now - l.timestamp) < claudeWindowMs);
        claudeTokensUsed = recentLogs.reduce((sum, l) => sum + l.tokens, 0);
        claudePct = Math.max(0, 100 - Math.round((claudeTokensUsed / claudeSettings.limitTokens) * 100));
    }
    
    document.getElementById("pct-claude").innerText = `${Math.round(100 - claudePct)}%`;
    const tokensEl = document.getElementById("tokens-claude");
    if (tokensEl) {
        tokensEl.innerText = `${formatNumber(claudeTokensUsed)} / ${formatNumber(claudeSettings.limitTokens)}`;
    }
    const msgCountEl = document.getElementById("msg-count-claude");
    if (msgCountEl) {
        msgCountEl.innerText = state.userLogs.filter(l => l.model === "claude" && (now - l.timestamp) < claudeWindowMs).length;
    }
    document.getElementById("sync-time-claude").innerText = claudeLastSyncTime;
    setProgressRing("ring-claude", 100 - claudePct);
    renderProfileChips("profile-chips-claude", "claude");
    
    // Estimate reset countdown for Claude
    let claudeTimePct = 0;
    let timerText = "Fully Free";
    
    if (state.syncStatus.claude && state.syncStatus.claude.resetSession) {
        const _sync    = state.syncStatus.claude;
        const _elapsed = _sync.lastSynced ? Math.max(0, now - _sync.lastSynced) : 0;
        const _s       = parseClaudeSessionTime(_sync.resetSession, claudeWindowMs, _elapsed, _sync.resetSessionAbsoluteTs || null);
        timerText    = _s.timerText;
        claudeTimePct = _s.timePct;
    } else {
        const claudeLogs = state.userLogs.filter(l => l.model === "claude" && (now - l.timestamp) < claudeWindowMs);
        if (claudeLogs.length > 0) {
            const oldestLog = claudeLogs[0]; // Sort order is oldest to newest
            const timeLeftMs = claudeWindowMs - (now - oldestLog.timestamp);
            timerText = formatTimeMs(timeLeftMs);
            claudeTimePct = (timeLeftMs / claudeWindowMs) * 100;
        }
    }
    
    document.getElementById("timer-claude").innerText = timerText;
    updateParallelPace("claude", "pace", claudePct, claudeTimePct);

    // --- Claude Weekly Limit Calculations ---
    let claudeWeeklyPct = 100;
    let claudeWeeklyTimePct = 0;
    let claudeWeeklyTimerText = "Tuesday 06:00";
    
    if (state.syncStatus.claude && state.syncStatus.claude.pctRemainingWeekly !== undefined && state.syncStatus.claude.pctRemainingWeekly !== null) {
        const sync = state.syncStatus.claude;
        const newLogs = state.userLogs.filter(l => l.model === "claude" && l.timestamp > sync.lastSynced);
        claudeWeeklyPct = Math.max(0, sync.pctRemainingWeekly - Math.round(newLogs.length * 0.2));
        
        if (sync.resetWeeklyAbsoluteTs) {
            // Exacte tijdstempel uit Claude's eigen API — geen tekstparsing nodig.
            const weekMs = 7 * 24 * 60 * 60 * 1000;
            const diffMs = Math.max(0, sync.resetWeeklyAbsoluteTs - now);
            claudeWeeklyTimePct = Math.min(100, (diffMs / weekMs) * 100);
            claudeWeeklyTimerText = diffMs === 0 ? "Resetting…" : formatWeeklyTimeMs(diffMs);
        } else if (sync.resetWeekly) {
            const resetWeekly = sync.resetWeekly;
            const weekMs = 7 * 24 * 60 * 60 * 1000;

            // --- Pad 1: dagnaam-formaat "Tuesday 06:00 AM" of "dinsdag 06:00" ---
            const dayMatch = resetWeekly.match(/(mon|tue|wed|thu|fri|sat|sun|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\s+(\d{1,2}:\d{2}\s*(?:am|pm)?)/i);

            // --- Pad 2: "tomorrow at HH:MM" of "morgen om HH:MM" ---
            const tomorrowMatch = resetWeekly.match(/(?:tomorrow|morgen)\s+(?:at|om)?\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i);

            // --- Pad 3: "today at HH:MM" of "vandaag om HH:MM" ---
            const todayMatch = resetWeekly.match(/(?:today|vandaag)\s+(?:at|om)?\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i);

            if (dayMatch) {
                const resetMs = getNextWeeklyResetMs(dayMatch[1], dayMatch[2]);
                const diffMs = resetMs - now;
                if (diffMs > 0) {
                    claudeWeeklyTimePct = (diffMs / weekMs) * 100;
                    claudeWeeklyTimerText = formatWeeklyTimeMs(diffMs);
                }
            } else if (tomorrowMatch) {
                // Reset is morgen op een specifieke tijd
                let h = parseInt(tomorrowMatch[1]), m = parseInt(tomorrowMatch[2]);
                const ampm = (tomorrowMatch[3] || "").toUpperCase();
                if (ampm === "PM" && h < 12) h += 12;
                if (ampm === "AM" && h === 12) h = 0;
                const resetDate = new Date();
                resetDate.setDate(resetDate.getDate() + 1);
                resetDate.setHours(h, m, 0, 0);
                const diffMs = resetDate.getTime() - now;
                if (diffMs > 0) {
                    claudeWeeklyTimePct = (diffMs / weekMs) * 100;
                    claudeWeeklyTimerText = formatWeeklyTimeMs(diffMs);
                }
            } else if (todayMatch) {
                // Reset is vandaag op een specifieke tijd
                let h = parseInt(todayMatch[1]), m = parseInt(todayMatch[2]);
                const ampm = (todayMatch[3] || "").toUpperCase();
                if (ampm === "PM" && h < 12) h += 12;
                if (ampm === "AM" && h === 12) h = 0;
                const resetDate = new Date();
                resetDate.setHours(h, m, 0, 0);
                const diffMs = resetDate.getTime() - now;
                if (diffMs > 0) {
                    claudeWeeklyTimePct = (diffMs / weekMs) * 100;
                    claudeWeeklyTimerText = formatWeeklyTimeMs(diffMs);
                } else {
                    claudeWeeklyTimerText = "Resetting...";
                }
            } else {
                // --- Pad 4: relatief tijdformaat "Resets in 6d 20u 47m" of "Herstelt over 6d 20u" ---
                // Strip alle bekende prefixen (EN + NL)
                claudeWeeklyTimerText = resetWeekly
                    .replace(/^(?:resets?\s+in|herstelt\s+(?:over|in))\s+/i, "")
                    .replace(/^(?:resets?|herstelt)\s+/i, "")
                    .replace(/^(?:over|in)\s+/i, "")
                    .trim();

                // Uitgebreide tijdparser: EN (d/h/hr/hours) én NL (d/dag/dagen, u/uur/uren)
                const tm = claudeWeeklyTimerText.match(
                    /(?:(\d+)\s*d(?:ag(?:en)?|ay)?s?)?\s*(?:(\d+)\s*(?:h(?:r|r?s|ours?)?|u(?:ur|ren?)?))?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?\s*(?:(\d+)\s*s(?:ec(?:onds?)?)?)?/i
                );
                if (tm && (tm[1] || tm[2] || tm[3] || tm[4])) {
                    const diffMs = (
                        (parseInt(tm[1] || 0) * 86400) +
                        (parseInt(tm[2] || 0) * 3600) +
                        (parseInt(tm[3] || 0) * 60) +
                        (parseInt(tm[4] || 0))
                    ) * 1000;
                    if (diffMs > 0) {
                        claudeWeeklyTimePct = (diffMs / weekMs) * 100;
                        // Gebruik onze eigen formatter voor consistente weergave
                        claudeWeeklyTimerText = formatWeeklyTimeMs(diffMs);
                    }
                }
            }
        }
    } else {
        const weeklyWindowMs = 7 * 24 * 60 * 60 * 1000;
        const weeklyLogs = state.userLogs.filter(l => l.model === "claude" && (now - l.timestamp) < weeklyWindowMs);
        claudeWeeklyPct = Math.max(0, 100 - Math.round((weeklyLogs.length / 500) * 100));
        
        const resetMs = getNextWeeklyResetMs("tue", "6:00 AM");
        const diffMs = resetMs - now;
        if (diffMs > 0) {
            claudeWeeklyTimePct = (diffMs / weeklyWindowMs) * 100;
            claudeWeeklyTimerText = formatWeeklyTimeMs(diffMs);
        }
    }
    
    const weeklyTimerClaudeEl = document.getElementById("weekly-timer-claude");
    if (weeklyTimerClaudeEl) {
        weeklyTimerClaudeEl.innerText = claudeWeeklyTimerText;
    }
    updateParallelPace("claude", "weekly", claudeWeeklyPct, claudeWeeklyTimePct);

    // --- B. CHATGPT BUSINESS CALCULATIONS ---
    const gptSettings = state.userSettings.chatgpt;
    const gptWindowMs = gptSettings.windowHours * 60 * 60 * 1000;
    
    let gptLastSyncTime = "Not synced";
    let gptPct = 100;
    let gptTimerText = "Active (Limit Free)";
    let diffMsForPace = null;
    
    if (state.syncStatus.chatgpt) {
        const sync = state.syncStatus.chatgpt;
        gptLastSyncTime = "Tab sync: " + formatTimeAgo(sync.lastSynced);
        
        const newLogs = state.userLogs.filter(l => l.model === "chatgpt" && l.timestamp > sync.lastSynced);
        
        if (sync.pctRemaining5h !== undefined && sync.pctRemaining5h !== null) {
            // Deduct 1% per new message sent after sync (heuristic)
            gptPct = Math.max(0, sync.pctRemaining5h - newLogs.length);
            
            // Parse reset time (e.g. "Reset 13:54", "Reset 1:54 PM")
            if (sync.reset5h || sync.reset5hAbsoluteTs) {
                const five = chatgpt5hTime(sync, now);
                if (five.timePct > 0) {
                    diffMsForPace = (five.timePct / 100) * (5 * 60 * 60 * 1000);
                    gptTimerText = five.timerText;
                } else {
                    gptTimerText = five.timerText === "Active" ? "Reset voltooid (Herlaad tab)" : five.timerText;
                }
            } else {
                gptTimerText = "Limit Active";
            }
        } else {
            // Fallback for raw numbers if scraped message counts instead of percentages
            const messagesUsed = (sync.messagesUsed || 0) + newLogs.length;
            gptPct = Math.max(0, 100 - Math.round((messagesUsed / gptSettings.limitMessages) * 100));
            
            const gptLogs = state.userLogs.filter(l => l.model === "chatgpt" && (now - l.timestamp) < gptWindowMs);
            if (gptLogs.length > 0 && gptPct < 99) {
                const oldestLog = gptLogs[0];
                const timeLeftMs = gptWindowMs - (now - oldestLog.timestamp);
                gptTimerText = formatTimeMs(timeLeftMs);
            } else {
                gptTimerText = "Active";
            }
        }
    } else {
        // Pure local fallback calculations
        const recentLogs = state.userLogs.filter(l => l.model === "chatgpt" && (now - l.timestamp) < gptWindowMs);
        const messagesUsed = recentLogs.length;
        gptPct = Math.max(0, 100 - Math.round((messagesUsed / gptSettings.limitMessages) * 100));
        
        if (recentLogs.length > 0 && gptPct < 99) {
            const oldestLog = recentLogs[0];
            const timeLeftMs = gptWindowMs - (now - oldestLog.timestamp);
            gptTimerText = formatTimeMs(timeLeftMs);
        } else {
            gptTimerText = "Active (Limit Free)";
        }
    }
    
    document.getElementById("pct-chatgpt").innerText = `${Math.round(100 - gptPct)}%`;
    document.getElementById("sync-time-chatgpt").innerText = gptLastSyncTime;
    document.getElementById("timer-chatgpt").innerText = gptTimerText;
    setProgressRing("ring-chatgpt", 100 - gptPct);
    renderProfileChips("profile-chips-chatgpt", "chatgpt");

    // Calculate ChatGPT 5h Pace Time Remaining
    let gptTimePct = 0;
    if (state.syncStatus.chatgpt && state.syncStatus.chatgpt.pctRemaining5h !== undefined && state.syncStatus.chatgpt.pctRemaining5h !== null && diffMsForPace !== null) {
        gptTimePct = Math.max(0, Math.min(100, (diffMsForPace / (5 * 60 * 60 * 1000)) * 100));
    } else {
        const recentGptLogs = state.userLogs.filter(l => l.model === "chatgpt" && (now - l.timestamp) < gptWindowMs);
        if (recentGptLogs.length > 0) {
            const oldestLog = recentGptLogs[0];
            const timeLeftMs = gptWindowMs - (now - oldestLog.timestamp);
            gptTimePct = (timeLeftMs / gptWindowMs) * 100;
        }
    }
    updateParallelPace("chatgpt", "pace", gptPct, gptTimePct);

    // Calculate ChatGPT Weekly Limit & Weekly Time Remaining
    let weeklyPctVal = 100;
    if (state.syncStatus.chatgpt && state.syncStatus.chatgpt.pctRemainingWeekly !== undefined && state.syncStatus.chatgpt.pctRemainingWeekly !== null) {
        const sync = state.syncStatus.chatgpt;
        const newLogs = state.userLogs.filter(l => l.model === "chatgpt" && l.timestamp > sync.lastSynced);
        weeklyPctVal = Math.max(0, sync.pctRemainingWeekly - Math.round(newLogs.length * 0.1));
    } else {
        const weeklyWindowMs = 7 * 24 * 60 * 60 * 1000;
        const weeklyLogs = state.userLogs.filter(l => l.model === "chatgpt" && (now - l.timestamp) < weeklyWindowMs);
        weeklyPctVal = Math.max(0, 100 - Math.round((weeklyLogs.length / 600) * 100));
    }

    let weeklyTimePct = 0;
    let weeklyTimerText = "Fully Free";
    if (state.syncStatus.chatgpt && (state.syncStatus.chatgpt.resetWeekly || state.syncStatus.chatgpt.resetWeeklyAbsoluteTs)) {
        const wk = chatgptWeeklyTime(state.syncStatus.chatgpt, now);
        if (wk.timePct > 0) { weeklyTimePct = wk.timePct; weeklyTimerText = wk.timerText; }
    }
    
    if (weeklyTimePct === 0) {
        // Fallback: time since oldest message in the 7-day window
        const weeklyWindowMs = 7 * 24 * 60 * 60 * 1000;
        const weeklyLogs = state.userLogs.filter(l => l.model === "chatgpt" && (now - l.timestamp) < weeklyWindowMs);
        if (weeklyLogs.length > 0) {
            const oldestLog = weeklyLogs[0];
            const timeLeftMs = weeklyWindowMs - (now - oldestLog.timestamp);
            weeklyTimePct = (timeLeftMs / weeklyWindowMs) * 100;
            weeklyTimerText = formatWeeklyTimeMs(timeLeftMs);
        }
    }

    const weeklyTimerEl = document.getElementById("weekly-timer-chatgpt");
    if (weeklyTimerEl) {
        weeklyTimerEl.innerText = weeklyTimerText;
    }
    updateParallelPace("chatgpt", "weekly", weeklyPctVal, weeklyTimePct);

    // --- C0. ANTIGRAVITY (GOOGLE AI SUBSCRIPTION) CALCULATIONS ---
    const agSync = state.syncStatus.antigravity;
    const tp = agSync && agSync.thirdParty;
    const has3p = !!(tp && (tp.pctRemaining5h != null || tp.pctRemainingWeekly != null));
    const agStaticSwitch = document.getElementById("ag-pool-switch-static");
    const agPool = (has3p && _agSelectedPool.static === "3p") ? "3p" : "gemini";
    if (agStaticSwitch) {
        agStaticSwitch.style.display = has3p ? "" : "none";
        const gTab = document.getElementById("ag-static-tab-gemini");
        const pTab = document.getElementById("ag-static-tab-3p");
        const gPct = document.getElementById("ag-static-pct-gemini");
        const pPct = document.getElementById("ag-static-pct-3p");
        if (gTab) gTab.classList.toggle("active", agPool === "gemini");
        if (pTab) pTab.classList.toggle("active", agPool === "3p");
        if (gPct) gPct.innerText = `${clampPct(agSync ? (agSync.pctRemaining5h ?? agSync.pctRemaining ?? 100) : 100)}%`;
        if (pPct) pPct.innerText = `${clampPct(tp ? (tp.pctRemaining5h ?? tp.pctRemainingWeekly ?? 100) : 100)}%`;
    }
    const agActive = agPool === "3p" ? (tp || {}) : (agSync || {});
    const agHas5h = !!(agSync && agActive.pctRemaining5h !== undefined && agActive.pctRemaining5h !== null);
    const agHasWeekly = !!(agSync && agActive.pctRemainingWeekly !== undefined && agActive.pctRemainingWeekly !== null);
    const ag5hSec = document.getElementById("antigravity-5h-section");
    const agWkSec = document.getElementById("antigravity-weekly-section");
    const agEmpty = document.getElementById("empty-state-antigravity");
    const agMeta = document.getElementById("meta-antigravity");
    const agSyncEl = document.getElementById("sync-time-antigravity");
    if (agMeta) agMeta.innerText = (agSync && agSync.plan) || "Google AI";
    if (agSyncEl) agSyncEl.innerText = agSync && agSync.lastSynced ? "Tab sync: " + formatTimeAgo(agSync.lastSynced) : "Not synced";
    if (agEmpty) agEmpty.style.display = agSync ? "none" : "block";
    if (ag5hSec) ag5hSec.style.display = agHas5h ? "" : "none";
    if (agWkSec) agWkSec.style.display = agHasWeekly ? "" : "none";

    const ag5hPct = agHas5h ? Math.max(0, Math.min(100, agActive.pctRemaining5h)) : 100;
    const agWkPct = agHasWeekly ? Math.max(0, Math.min(100, agActive.pctRemainingWeekly)) : 100;
    const agPrimaryPct = agHas5h ? ag5hPct : agWkPct;

    const agPctEl = document.getElementById("pct-antigravity");
    if (agPctEl) agPctEl.innerText = agSync ? `${Math.round(100 - agPrimaryPct)}%` : "—";
    setProgressRing("ring-antigravity", agSync ? (100 - agPrimaryPct) : 0);

    let ag5hTimePct = 0, ag5hTimerText = "Fully Free";
    if (agHas5h && (agActive.reset5hAbsoluteTs || agActive.reset5h)) {
        const five = chatgpt5hTime(agActive, now);
        ag5hTimePct = five.timePct;
        ag5hTimerText = five.timerText;
    }
    const agTimerEl = document.getElementById("timer-antigravity");
    if (agTimerEl) agTimerEl.innerText = ag5hTimerText;
    updateParallelPace("antigravity", "pace", ag5hPct, ag5hTimePct);

    let agWkTimePct = 0, agWkTimerText = "Fully Free";
    if (agHasWeekly && (agActive.resetWeeklyAbsoluteTs || agActive.resetWeekly)) {
        const wk = chatgptWeeklyTime(agActive, now);
        agWkTimePct = wk.timePct;
        agWkTimerText = wk.timerText;
    }
    const agWkTimerEl = document.getElementById("weekly-timer-antigravity");
    if (agWkTimerEl) agWkTimerEl.innerText = agWkTimerText;
    if (agHasWeekly) {
        updateParallelPace("antigravity", "weekly", agWkPct, agWkTimePct);
        if (!agHas5h) {
            setTimerRing("ring-time-antigravity", agWkTimePct);
            const slot = document.getElementById("week-slot-antigravity");
            if (slot) slot.innerHTML = "";
        }
    } else {
        const slot = document.getElementById("week-slot-antigravity");
        if (slot) slot.innerHTML = "";
    }

    // --- C. GEMINI (GOOGLE AI SUBSCRIPTION) CALCULATIONS ---
    const geminiSync = state.syncStatus.gemini;
    const gemHas5h = !!(geminiSync && geminiSync.pctRemaining5h !== undefined && geminiSync.pctRemaining5h !== null);
    const gemHasWeekly = !!(geminiSync && geminiSync.pctRemainingWeekly !== undefined && geminiSync.pctRemainingWeekly !== null);
    const gem5hSec = document.getElementById("gemini-5h-section");
    const gemWkSec = document.getElementById("gemini-weekly-section");
    const gemEmpty = document.getElementById("empty-state-gemini");
    const gemMeta = document.getElementById("meta-gemini");
    const gemSyncEl = document.getElementById("sync-time-gemini");
    if (gemMeta) gemMeta.innerText = (geminiSync && geminiSync.plan) || "Google AI";
    if (gemSyncEl) gemSyncEl.innerText = geminiSync && geminiSync.lastSynced ? "Tab sync: " + formatTimeAgo(geminiSync.lastSynced) : "Not synced";
    if (gemEmpty) gemEmpty.style.display = geminiSync ? "none" : "block";
    if (gem5hSec) gem5hSec.style.display = (gemHas5h || (!gemHasWeekly && geminiSync && geminiSync.limitReached)) ? "" : "none";
    if (gemWkSec) gemWkSec.style.display = gemHasWeekly ? "" : "none";

    const gem5hPct = gemHas5h ? Math.max(0, Math.min(100, geminiSync.pctRemaining5h))
        : (geminiSync && geminiSync.limitReached ? 0 : 100);
    const gemWkPct = gemHasWeekly ? Math.max(0, Math.min(100, geminiSync.pctRemainingWeekly)) : 100;
    const gemPrimaryPct = gemHas5h ? gem5hPct : (gemHasWeekly ? gemWkPct : gem5hPct);

    document.getElementById("pct-gemini").innerText = geminiSync ? `${Math.round(100 - gemPrimaryPct)}%` : "—";
    setProgressRing("ring-gemini", geminiSync ? (100 - gemPrimaryPct) : 0);

    let gem5hTimePct = 0, gem5hTimerText = "Fully Free";
    if (gemHas5h && (geminiSync.reset5hAbsoluteTs || geminiSync.reset5h)) {
        const five = chatgpt5hTime(geminiSync, now);
        gem5hTimePct = five.timePct;
        gem5hTimerText = five.timerText;
    } else if (geminiSync && geminiSync.limitReached) {
        gem5hTimerText = "Limit reached";
    }
    const gemTimerEl = document.getElementById("timer-gemini");
    if (gemTimerEl) gemTimerEl.innerText = gem5hTimerText;
    updateParallelPace("gemini", "pace", gem5hPct, gem5hTimePct);

    let gemWkTimePct = 0, gemWkTimerText = "Fully Free";
    if (gemHasWeekly && (geminiSync.resetWeeklyAbsoluteTs || geminiSync.resetWeekly)) {
        const wk = chatgptWeeklyTime(geminiSync, now);
        gemWkTimePct = wk.timePct;
        gemWkTimerText = wk.timerText;
    }
    const gemWkTimerEl = document.getElementById("weekly-timer-gemini");
    if (gemWkTimerEl) gemWkTimerEl.innerText = gemWkTimerText;
    if (gemHasWeekly) {
        updateParallelPace("gemini", "weekly", gemWkPct, gemWkTimePct);
        if (!gemHas5h) {
            setTimerRing("ring-time-gemini", gemWkTimePct);
            const slot = document.getElementById("week-slot-gemini");
            if (slot) slot.innerHTML = "";
        }
    } else {
        const slot = document.getElementById("week-slot-gemini");
        if (slot) slot.innerHTML = "";
    }
    // --- E. Z.AI CALCULATIONS ---
    const zaiSettings = state.userSettings.zai;
    const zaiWindowMs = zaiSettings.windowHours * 60 * 60 * 1000;
    const recentZai = state.userLogs.filter(l => l.model === "zai" && (now - l.timestamp) < zaiWindowMs);
    const zaiUsed = recentZai.length;
    const zaiSync = state.syncStatus.zai;
    const zaiPct = (zaiSync && zaiSync.pctRemaining5h !== undefined && zaiSync.pctRemaining5h !== null)
        ? Math.max(0, Math.min(100, zaiSync.pctRemaining5h))
        : Math.max(0, 100 - Math.round((zaiUsed / zaiSettings.limitMessages) * 100));

    document.getElementById("pct-zai").innerText = `${Math.round(100 - zaiPct)}%`;
    document.getElementById("msg-limit-zai").innerText = `${Math.max(0, zaiSettings.limitMessages - zaiUsed)} / ${zaiSettings.limitMessages}`;
    document.getElementById("msg-used-zai").innerText = zaiUsed;
    setProgressRing("ring-zai", 100 - zaiPct);

    let zaiTimePct = 0;
    if (zaiSync && zaiSync.reset5hAt) {
        const timeLeftMs = Math.max(0, zaiSync.reset5hAt - now);
        document.getElementById("timer-zai").innerText = timeLeftMs > 0 ? formatTimeMs(timeLeftMs) : "Resetting...";
        zaiTimePct = Math.min(100, (timeLeftMs / (5 * 60 * 60 * 1000)) * 100);
    } else if (recentZai.length > 0 && zaiPct < 99) {
        const oldestLog = recentZai[0];
        const timeLeftMs = zaiWindowMs - (now - oldestLog.timestamp);
        document.getElementById("timer-zai").innerText = formatTimeMs(timeLeftMs);
        zaiTimePct = (timeLeftMs / zaiWindowMs) * 100;
    } else {
        document.getElementById("timer-zai").innerText = "Fully Free";
    }
    updateParallelPace("zai", "pace", zaiPct, zaiTimePct);

    // --- D. CHATGPT MONTHLY (free/personal accounts) — zelfde groene ChatGPT-card ---
    // De maandelijkse gebruikslimiet (intern opgeslagen als syncStatus.codex) hoort bij
    // het ChatGPT-account: betaald = 5h+weekly, gratis/personal = maandelijks.
    const monthlySync = state.syncStatus.codex;
    const has5h = !!(state.syncStatus.chatgpt && state.syncStatus.chatgpt.pctRemaining5h !== undefined && state.syncStatus.chatgpt.pctRemaining5h !== null);
    const hasWeekly = !!(state.syncStatus.chatgpt && state.syncStatus.chatgpt.pctRemainingWeekly !== undefined && state.syncStatus.chatgpt.pctRemainingWeekly !== null);

    // Secties tonen/verbergen op basis van welke limieten dit account heeft
    const sec5h = document.getElementById("chatgpt-5h-section");
    const secWeek = document.getElementById("chatgpt-weekly-section");
    const secMonth = document.getElementById("chatgpt-monthly-section");
    if (sec5h)   sec5h.style.display   = has5h ? "" : "none";
    if (secWeek) secWeek.style.display = hasWeekly ? "" : "none";

    if (monthlySync && monthlySync.pctRemainingMonthly !== undefined && monthlySync.pctRemainingMonthly !== null) {
        const monthPct = Math.max(0, Math.min(100, monthlySync.pctRemainingMonthly));
        const m = chatgptMonthlyTime(monthlySync, now);
        const monthTimerEl = document.getElementById("month-timer-chatgpt");
        if (monthTimerEl) monthTimerEl.innerText = m.timerText;
        if (secMonth) secMonth.style.display = "";
        updateParallelPace("chatgpt", "month", monthPct, m.timePct);

        // Personal/gratis account zonder 5h: laat de ring + sync-tijd de maandlimiet tonen
        if (!has5h) {
            document.getElementById("pct-chatgpt").innerText = `${Math.round(100 - monthPct)}%`;
            setProgressRing("ring-chatgpt", 100 - monthPct);
            setTimerRing("ring-time-chatgpt", m.timePct);
            document.getElementById("sync-time-chatgpt").innerText = "Tab sync: " + formatTimeAgo(monthlySync.lastSynced);
        }
    } else if (secMonth) {
        secMonth.style.display = "none";
    }
    METER_PROVIDERS.forEach(provider => meterStaticCard(provider, now));

    } finally {
        // Herstel altijd — ook als er een fout optrad halverwege de functie
        state.syncStatus = _savedSyncStatus;
    }
}

// 2. Dynamic Settings & Info Page labels
function updateScraperStatusLabels() {
    const claudeStatus = document.getElementById("settings-status-claude");
    const gptStatus = document.getElementById("settings-status-chatgpt");
    
    const now = Date.now();
    
    // Helper function to get badge class based on time
    function getStatusClass(lastSynced) {
        if (!lastSynced) return "badge";
        const diffMs = now - lastSynced;
        const diffMins = diffMs / 60000;
        
        if (diffMins < 15) return "badge badge-success"; // Green if < 15 mins
        if (diffMins < 60) return "badge badge-warning"; // Orange if < 60 mins
        return "badge badge-danger"; // Red if older
    }

    if (claudeStatus) {
        if (state.syncStatus.claude) {
            claudeStatus.className = getStatusClass(state.syncStatus.claude.lastSynced);
            claudeStatus.innerText = "Connected (" + formatTimeAgo(state.syncStatus.claude.lastSynced) + ")";
        } else {
            claudeStatus.className = "badge";
            claudeStatus.innerText = "Inactive";
        }
    }
    
    if (gptStatus) {
        if (state.syncStatus.chatgpt) {
            gptStatus.className = getStatusClass(state.syncStatus.chatgpt.lastSynced);
            gptStatus.innerText = "Connected (" + formatTimeAgo(state.syncStatus.chatgpt.lastSynced) + ")";
        } else {
            gptStatus.className = "badge";
            gptStatus.innerText = "Inactive";
        }
    }

    const geminiStatus = document.getElementById("settings-status-gemini");
    if (geminiStatus) {
        const geminiSync = state.syncStatus.gemini;
        if (geminiSync && geminiSync.lastSynced) {
            geminiStatus.className = geminiSync.limitReached ? "badge badge-danger" : getStatusClass(geminiSync.lastSynced);
            geminiStatus.innerText = (geminiSync.limitReached ? "Limit reached (" : "Connected (") + formatTimeAgo(geminiSync.lastSynced) + ")";
        } else {
            geminiStatus.className = "badge";
            geminiStatus.innerText = "Inactive";
        }
    }

    const agStatus = document.getElementById("settings-status-antigravity");
    if (agStatus) {
        const agSync = state.syncStatus.antigravity;
        if (agSync && agSync.lastSynced) {
            agStatus.className = getStatusClass(agSync.lastSynced);
            agStatus.innerText = "Connected (" + formatTimeAgo(agSync.lastSynced) + ")";
        } else {
            agStatus.className = "badge";
            agStatus.innerText = "Inactive";
        }
    }

    const zaiStatus = document.getElementById("settings-status-zai");
    if (zaiStatus) {
        const zaiSync = state.syncStatus.zai;
        if (zaiSync && zaiSync.lastSynced) {
            zaiStatus.className = getStatusClass(zaiSync.lastSynced);
            zaiStatus.innerText = "Connected (" + formatTimeAgo(zaiSync.lastSynced) + ")";
        } else {
            zaiStatus.className = "badge";
            zaiStatus.innerText = "Inactive";
        }
    }

    // Render Sync Logs
    const logBox = document.getElementById("sync-debug-logs");
    if (logBox && typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get(["lt_sync_logs"], (res) => {
            const logs = res.lt_sync_logs || [];
            const newText = logs.length > 0 ? logs.join("\n") : "No sync entries yet.";
            if (logBox.textContent !== newText) {
                logBox.textContent = newText;
            }
        });
    }
    
    // Render Mobile Sync Settings panel status
    renderMobileSyncSettings();
}

// Start continuous clock updates for counters and synced tags
setInterval(() => {
    if (state.currentUser && document.getElementById("dashboard-container").style.display === "block") {
        renderDashboardProgress();
        updateScraperStatusLabels();
    }
}, 1000);

// Periodieke profiel-refresh voor de desktop extensie (elke 60s).
// Zorgt dat de profiel-balk up-to-date blijft als andere profielen data pushen,
// zonder te wachten op een STATE_UPDATED bericht van de background worker.
setInterval(() => {
    if (state.currentUser && !isSyncClient()) {
        loadCloudProfilesForDesktop();
    }
}, 60000);

/* ==========================================================================
   UI CIRCULAR PROGRESS RING HELPER
   ========================================================================== */
function setProgressRing(ringId, percent) {
    const ring = document.getElementById(ringId);
    if (!ring) return;
    
    const radius = ring.r.baseVal.value;
    const circumference = radius * 2 * Math.PI;
    
    ring.style.strokeDasharray = `${circumference} ${circumference}`;
    const offset = circumference - (percent / 100) * circumference;
    ring.style.strokeDashoffset = offset;
}

// Timer ring: hidden when the reset time is unknown (0%).
function setTimerRing(ringId, percent) {
    const ring = document.getElementById(ringId);
    if (!ring) return;
    const p = Math.max(0, Math.min(100, Number(percent) || 0));
    ring.style.display = p > 0 ? "" : "none";
    // Inverted like the ring: the line grows with time passed since the reset.
    if (p > 0) setProgressRing(ringId, 100 - p);
}

/* ==========================================================================
   CHAT THREAD SELECTION & STATE
   ========================================================================== */
/* ==========================================================================
   LOG TABLE & RECENT LOGS FEED RENDERER
   ========================================================================== */
function providerDisplayName(model) {
    return PROVIDER_META[model]?.name || model;
}

function providerUsageText(log) {
    return log.model === "claude" ? `${formatNumber(log.tokens)} tokens` : "1 message";
}

const LOG_TABLE_MAX_ROWS = 200;

function renderLogsList() {
    const now = Date.now();
    const feedList = document.getElementById("log-feed-list");
    const feedEmpty = document.getElementById("log-feed-empty");
    const tableBody = document.getElementById("table-logs-body");
    const tableEmpty = document.getElementById("table-empty-state");
    
    // Sort logs descending (newest first)
    const sortedLogs = [...state.userLogs].sort((a, b) => b.timestamp - a.timestamp);
    
    // Render Dashboard Recents Feed (limit 5)
    feedList.innerHTML = "";
    if (sortedLogs.length === 0) {
        feedEmpty.style.display = "flex";
    } else {
        feedEmpty.style.display = "none";
        const recentLogs = sortedLogs.slice(0, 5);
        
        recentLogs.forEach(l => {
            const description = l.note || (l.model === "claude" ? "Automatic token logging" : "Automatic prompt logging");
            
            const li = document.createElement("li");
            li.className = "log-item";
            li.innerHTML = `
                <div class="log-item-left">
                    <span class="model-indicator indicator-${escapeHtmlSafe(l.model)}"></span>
                    <div class="log-item-meta">
                        <span class="model-name">${escapeHtmlSafe(providerDisplayName(l.model))}</span>
                        <span class="thread-name">${escapeHtmlSafe(description)}</span>
                    </div>
                </div>
                <div class="log-item-right">
                    ${l.model === "claude" && l.tokens > 0 ? `<span class="log-item-tokens">${escapeHtmlSafe(formatNumber(l.tokens))} t</span>` : ""}
                    <span class="log-item-time">${formatTimeAgo(l.timestamp)}</span>
                </div>
            `;
            feedList.appendChild(li);
        });
    }

    // Render Full History Log Table
    tableBody.innerHTML = "";
    const filterQuery = document.getElementById("log-search").value.toLowerCase();
    const filteredLogs = sortedLogs.filter(l => {
        return l.model.toLowerCase().includes(filterQuery) || 
               l.size.toLowerCase().includes(filterQuery) || 
               (l.note && l.note.toLowerCase().includes(filterQuery));
    });

    if (filteredLogs.length === 0) {
        tableEmpty.style.display = "block";
    } else {
        tableEmpty.style.display = "none";
        // Thousands of rows froze the browser; show the newest ones, search still covers everything.
        const shownLogs = filteredLogs.slice(0, LOG_TABLE_MAX_ROWS);
        let rows = shownLogs.map(l => {
            const noteText = l.note || (l.model === "claude" ? "Automatic token logging" : "Automatic prompt logging");
            return `<tr>
                <td><input type="checkbox" class="log-checkbox" data-id="${escapeHtmlSafe(l.id)}"></td>
                <td class="font-mono">${new Date(l.timestamp).toLocaleString("en-GB")}</td>
                <td><span class="badge badge-${escapeHtmlSafe(l.model)}">${escapeHtmlSafe(providerDisplayName(l.model))}</span></td>
                <td>${escapeHtmlSafe(noteText)}</td>
                <td class="font-mono">${escapeHtmlSafe(providerUsageText(l))}</td>
                <td>
                    <button class="btn-text text-red btn-delete-single-log" data-id="${escapeHtmlSafe(l.id)}">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </td>
            </tr>`;
        }).join("");
        if (filteredLogs.length > shownLogs.length) {
            rows += `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">
                Newest ${shownLogs.length} of ${filteredLogs.length}. Search older entries.
            </td></tr>`;
        }
        tableBody.innerHTML = rows;
    }
}



// A paired viewer's state.syncStatus combines PCs. Use their individual snapshots.
// Older single-source documents can have measurements without a profile ID.
function measuringSources(cloud = state.cloudProfiles) {
    const sources = { ...cloud };
    const viewer = isSyncClient()?.enabled;
    const local = state.syncStatus || {};
    const hasLocalData = PROVIDER_ORDER.some(provider => hasProviderData(provider, local));
    const hasProfiles = Object.keys(sources).length > 0;
    const includeLocal = viewer ? !hasProfiles && hasLocalData :
        state.myProfileId || hasLocalData || (DB.isExtension && !hasProfiles);
    if (includeLocal) {
        const id = state.myProfileId || "local";
        const remote = sources[id];
        const syncStatus = withMeter(id, cs2NewerSyncStatus(remote?.syncStatus, local));
        sources[id] = {
            ...remote,
            label: viewer ? "Measuring source" : state.myProfileLabel || "This profile",
            syncStatus,
            lastSeen: remote?.lastSeen || newestProfileSync([{ syncStatus }]),
            appVersion: viewer ? remote?.appVersion : runningVersion()
        };
    }
    return Object.entries(sources).map(([id, source]) => ({ ...source, label: source?.label || id }));
}

function compactDuration(ms) {
    const minutes = Math.floor(Math.max(0, ms) / 60000);
    const hours = Math.floor(minutes / 60);
    if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
    if (hours) return `${hours}h ${minutes % 60}m`;
    return minutes ? `${minutes}m` : "<1m";
}

function renderAccounts() {
    const now = Date.now();
    const rows = [];
    measuringSources().forEach(profile => {
        PROVIDER_ORDER.forEach(provider => {
            if (!hasProviderData(provider, profile.syncStatus)) return;
            const sync = profile.syncStatus[provider];
            const monthly = provider === "chatgpt" ? profile.syncStatus.codex : null;
            const limits = computeProviderPace(provider, sync, now, monthly)
                .filter(s => s.capPct != null && s.capPct !== "" && Number.isFinite(Number(s.capPct)));
            const used = period => {
                const section = limits.find(s => s.period === period);
                return section ? `${clampPct(100 - section.capPct)}%` : "—";
            };
            const resets = limits.map(s => s.remainingMs).filter(Number.isFinite);
            const next = Math.min(...resets.filter(ms => ms > 0));
            const capacity = limits.map(s => Number(s.capPct));
            // Older message-count snapshots only supplied the tile's overall percentage.
            if (!capacity.length && Number.isFinite(sync?.pctRemaining)) capacity.push(sync.pctRemaining);
            const flags = [];
            if (limits.some(s => Number(s.capPct) < s.timePct)) flags.push("Ahead of pace");
            const syncTimes = [sync, monthly].map(s => s?.lastSynced).filter(t => t > 0);
            const age = now - Math.min(...syncTimes);
            if (age > 30 * 60000) flags.push(`Stale ${compactDuration(age)}`);
            const errorProvider = profile.lastError?.provider;
            if (loginErrorNeedsLogin(profile.lastError) &&
                (errorProvider === provider || (errorProvider === "codex" && provider === "chatgpt"))) {
                flags.push("Logged out?");
            }
            const mark = meterMark(profile, provider);
            if (mark && mark.failed) flags.push(mark.login ? "Login expired" : "Measuring failed");
            rows.push({
                failed: !!mark && mark.failed,
                name: `${profile.label} · ${PROVIDER_META[provider].name}`,
                headroom: capacity.length ? Math.max(0, Math.min(100, ...capacity)) : null,
                session: used("session"), week: used("week"), month: used("month"),
                next: Number.isFinite(next) ? `in ${compactDuration(next)}` : resets.length ? "Due now" : "—",
                flags
            });
        });
    });
    rows.sort((a, b) => (b.headroom ?? -1) - (a.headroom ?? -1) || a.name.localeCompare(b.name));
    const bestRow = rows.find(r => r.headroom !== null && !r.failed);
    document.getElementById("accounts-body").innerHTML = rows.map(r => {
        const bar = r.headroom === null ? "—" :
            `<progress max="100" value="${r.headroom}" aria-label="Remaining capacity"></progress> ${Math.round(r.headroom)}%`;
        const best = r === bestRow ? '<span class="account-flag best">Best</span> ' : "";
        const flags = r.flags.map(flag => `<span class="account-flag">${escapeHtmlSafe(flag)}</span>`).join(" ");
        return `<tr><th scope="row">${escapeHtmlSafe(r.name)}${r.month === "—" ? "" : `<small>Month used ${r.month}</small>`}</th>
            <td>${r.session}</td><td>${bar}</td><td>${r.week}</td><td>${escapeHtmlSafe(r.next)}</td><td>${best}${flags}</td></tr>`;
    }).join("") || '<tr><td colspan="6" class="table-empty">No account measurements yet.</td></tr>';
}

function renderHealth(profiles = state.cloudProfiles, clients = state.cloudClients) {
    const sources = measuringSources(profiles);
    const newest = newestKnownVersion([...sources, ...Object.values(clients)]);
    const now = Date.now();
    const row = (source, label) => {
        const age = source.lastSeen ? now - source.lastSeen : Infinity;
        const status = age < 10 * 60000 ? "recent" : age < 60 * 60000 ? "away" : "offline";
        const when = Number.isFinite(age) ? `${escapeHtmlSafe(compactDuration(age))} ago` : "Never seen";
        const version = deviceVersionBehind(source.appVersion, newest) ? `<span class="account-flag">Old version · v${escapeHtmlSafe(source.appVersion)}</span>` : "";
        const login = loginErrorNeedsLogin(source.lastError) ? '<span class="account-flag">Logged out?</span>' : "";
        return `<li><strong>${escapeHtmlSafe(label)}</strong><span class="health-age ${status}">${when}</span>${login}${version}</li>`;
    };
    const rows = sources.map(s => row(s, s.label));
    Object.entries(clients).forEach(([id, client]) => {
        if (deviceVersionBehind(client?.appVersion, newest)) rows.push(row(client, client.label || id));
    });
    document.getElementById("health-sources").innerHTML = rows.join("") || "<li>No measuring sources yet.</li>";
}

/* ==========================================================================
   ANALYTICS CHART
   ========================================================================== */
function renderAnalyticsChart() {
    if (!document.getElementById("local-log").open ||
        !document.getElementById("tab-analytics").classList.contains("active")) return;
    const ctx = document.getElementById("usage-chart");
    if (!ctx) return;
    
    // Calculate total messages per day for the last 7 days
    const days = [];
    const chatgptData = [];
    const claudeData = [];
    const geminiData = [];
    const zaiData = [];
    
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(now.getDate() - i);
        days.push(d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" }));
        
        // Get start and end of that day
        const start = new Date(d.setHours(0, 0, 0, 0)).getTime();
        const end = new Date(d.setHours(23, 5, 59, 999)).getTime();
        
        const dayLogs = state.userLogs.filter(l => l.timestamp >= start && l.timestamp <= end);
        
        chatgptData.push(dayLogs.filter(l => l.model === "chatgpt").length);
        claudeData.push(dayLogs.filter(l => l.model === "claude").length);
        geminiData.push(dayLogs.filter(l => l.model === "gemini").length);
        zaiData.push(dayLogs.filter(l => l.model === "zai").length);
    }
    
    if (usageChartInstance) {
        usageChartInstance.destroy();
    }

    if (typeof Chart === "undefined") {
        console.warn("[USAGE DASHBOARD] Chart.js is niet geladen. Analytics-grafiek wordt overgeslagen.");
        updateAnalyticsStats(days, claudeData, chatgptData, geminiData, zaiData);
        return;
    }
    
    usageChartInstance = new Chart(ctx, {
        type: "bar",
        data: {
            labels: days,
            datasets: [
                {
                    label: "Claude Pro Prompts",
                    data: claudeData,
                    backgroundColor: "rgba(242, 140, 40, 0.4)",
                    borderColor: "rgba(242, 140, 40, 0.8)",
                    borderWidth: 1,
                    borderRadius: 4
                },
                {
                    label: "ChatGPT Business Prompts",
                    data: chatgptData,
                    backgroundColor: "rgba(16, 185, 129, 0.4)",
                    borderColor: "rgba(16, 185, 129, 0.8)",
                    borderWidth: 1,
                    borderRadius: 4
                },
                {
                    label: "Gemini Prompts",
                    data: geminiData,
                    backgroundColor: "rgba(99, 102, 241, 0.4)",
                    borderColor: "rgba(99, 102, 241, 0.8)",
                    borderWidth: 1,
                    borderRadius: 4
                },
                {
                    label: "Z.Ai Prompts",
                    data: zaiData,
                    backgroundColor: "rgba(34, 211, 238, 0.35)",
                    borderColor: "rgba(34, 211, 238, 0.8)",
                    borderWidth: 1,
                    borderRadius: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    labels: { color: themeVar("--text-muted", "#9ca3af"), font: { family: "Inter" } }
                }
            },
            scales: {
                x: {
                    grid: { color: "rgba(" + themeVar("--fg-rgb", "255,255,255") + "," + (isLightTheme() ? "0.08" : "0.03") + ")" },
                    ticks: { color: themeVar("--text-muted", "#9ca3af") }
                },
                y: {
                    grid: { color: "rgba(" + themeVar("--fg-rgb", "255,255,255") + "," + (isLightTheme() ? "0.08" : "0.03") + ")" },
                    ticks: { color: themeVar("--text-muted", "#9ca3af"), precision: 0 }
                }
            }
        }
    });
    
    updateAnalyticsStats(days, claudeData, chatgptData, geminiData, zaiData);
}

function updateAnalyticsStats(days, claudeCounts, chatgptData, geminiData, zaiData = []) {
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const last7DaysLogs = state.userLogs.filter(l => l.timestamp >= sevenDaysAgo);
    
    let totalClaudeTokens = 0;
    let totalChatGPTPrompts = 0;
    let totalGeminiPrompts = 0;
    let totalZaiPrompts = 0;
    
    last7DaysLogs.forEach(l => {
        if (l.model === "claude") {
            totalClaudeTokens += (l.tokens || 0);
        } else if (l.model === "chatgpt") {
            totalChatGPTPrompts++;
        } else if (l.model === "gemini") {
            totalGeminiPrompts++;
        } else if (l.model === "zai") {
            totalZaiPrompts++;
        }
    });

    const avgClaude = Math.round(totalClaudeTokens / 7);
    const avgChatGPT = (totalChatGPTPrompts / 7).toFixed(1);
    const avgGemini = (totalGeminiPrompts / 7).toFixed(1);
    const avgZai = (totalZaiPrompts / 7).toFixed(1);

    const cTotal = document.getElementById("stats-total-claude");
    const cAvg = document.getElementById("stats-avg-claude");
    if (cTotal && cAvg) {
        cTotal.innerText = formatNumber(totalClaudeTokens) + " t";
        cAvg.innerText = `Avg. ${formatNumber(avgClaude)} t / day`;
    }

    const gptTotal = document.getElementById("stats-total-chatgpt");
    const gptAvg = document.getElementById("stats-avg-chatgpt");
    if (gptTotal && gptAvg) {
        gptTotal.innerText = totalChatGPTPrompts + " p";
        gptAvg.innerText = `Avg. ${avgChatGPT} / day`;
    }

    const gemTotal = document.getElementById("stats-total-gemini");
    const gemAvg = document.getElementById("stats-avg-gemini");
    if (gemTotal && gemAvg) {
        gemTotal.innerText = totalGeminiPrompts + " p";
        gemAvg.innerText = `Avg. ${avgGemini} / day`;
    }

    const zaiTotal = document.getElementById("stats-total-zai");
    const zaiAvg = document.getElementById("stats-avg-zai");
    if (zaiTotal && zaiAvg) {
        zaiTotal.innerText = totalZaiPrompts + " p";
        zaiAvg.innerText = `Avg. ${avgZai} / day`;
    }

    // Peak day calculation
    let maxLogs = 0;
    let peakDayLabel = "No data";
    for (let i = 0; i < 7; i++) {
        const count = claudeCounts[i] + chatgptData[i] + geminiData[i] + (zaiData[i] || 0);
        if (count > maxLogs) {
            maxLogs = count;
            peakDayLabel = days[i];
        }
    }

    const peakDay = document.getElementById("stats-peak-day");
    const peakVal = document.getElementById("stats-peak-value");
    if (peakDay && peakVal) {
        peakDay.innerText = peakDayLabel;
        peakVal.innerText = maxLogs > 0 ? `${maxLogs} activities` : "0 activities";
    }
}

/* ==========================================================================
   LOG INTERPRETATIONS (Add logs)
   ========================================================================== */
function logMessage(model, sizePreset, threadId, manualNote) {
    const timestamp = Date.now();
    let tokens = SIZE_PRESETS[sizePreset] || 0;
    
    // Retrieve thread if selected
    if (threadId) {
        const thread = state.userThreads.find(t => t.id === threadId);
        if (thread) {
            // Claude context accumulation logic
            tokens = tokens + (thread.tokensAccumulated || 0);
            
            // Increment thread counts
            thread.tokensAccumulated = tokens;
            thread.messageCount = (thread.messageCount || 0) + 1;
            thread.lastMessageAt = timestamp;
        }
    }
    
    const newLog = {
        id: "msg_" + timestamp + "_" + Math.random().toString(36).substr(2, 5),
        timestamp,
        model,
        size: sizePreset,
        tokens,
        threadId,
        note: manualNote || `Handmatige log (${sizePreset})`
    };
    
    state.userLogs.push(newLog);
    saveUserData(() => {
        updateUI();
    });
}

/* ==========================================================================
   UI EVENT HANDLERS & EVENT LISTENERS
   ========================================================================== */
function setupEventListeners() {
    
    // A. Navigation Tabs Manager
    document.querySelectorAll(".nav-tab").forEach(tab => {
        tab.addEventListener("click", () => {
            const paneId = tab.getAttribute("data-tab");
            if (!paneId) return;

            const pane = document.getElementById(paneId);
            if (!pane) return;

            document.querySelectorAll(".nav-tab").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".tab-pane").forEach(p => p.classList.remove("active"));

            tab.classList.add("active");
            pane.classList.add("active");

            // Build info + apparatenlijst verversen wanneer Settings open gaat
            if (paneId === "tab-settings") {
                renderHealth();
                renderBuildInfoStrip();
                renderSyncDevices();
            }
            if (paneId === "tab-analytics") {
                renderAccounts();
                renderAnalyticsChart();
            }
        });
    });

    document.getElementById("local-log").addEventListener("toggle", renderAnalyticsChart);
    document.getElementById("btn-mobile-refresh").addEventListener("click", () => refreshAll(true));

    // B. Authentication Forms
    const authForm = document.getElementById("auth-form");
    const btnRegister = document.getElementById("btn-register");
    const authMsg = document.getElementById("auth-message");
    
    authForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const username = document.getElementById("username").value.trim();
        const password = document.getElementById("password").value;

        if (!username || !password) {
            authMsg.style.display = "block";
            authMsg.className = "auth-message error";
            authMsg.innerText = "Enter a username and password.";
            return;
        }

        const passHash = simpleHash(password);
        
        DB.get(["lt_users"], (res) => {
            const users = res.lt_users || {};
            
            if (users[username] && users[username].passHash === passHash) {
                state.currentUser = username;
                const rememberMe = document.getElementById("chk-remember-me");
                const toSave = { lt_current_user: username };
                if (rememberMe && rememberMe.checked) {
                    toSave.lt_remembered_login = { username, passHash };
                }
                DB.set(toSave, () => {
                    showView("dashboard");
                    loadUserData();
                });
            } else {
                authMsg.style.display = "block";
                authMsg.className = "auth-message error";
                authMsg.innerText = "Invalid username or password.";
            }
        });
    });
    
    btnRegister.addEventListener("click", () => {
        const username = document.getElementById("username").value.trim();
        const password = document.getElementById("password").value;
        
        if (!username || password.length < 4) {
            authMsg.style.display = "block";
            authMsg.className = "auth-message error";
            authMsg.innerText = "Username required. Password at least 4 characters.";
            return;
        }
        
        const passHash = simpleHash(password);
        
        DB.get(["lt_users"], (res) => {
            const users = res.lt_users || {};
            if (users[username]) {
                authMsg.style.display = "block";
                authMsg.className = "auth-message error";
                authMsg.innerText = "Username is already taken.";
            } else {
                users[username] = createDefaultUserProfile(passHash);
                DB.set({ lt_users: users }, () => {
                    state.currentUser = username;
                    DB.set({ lt_current_user: username }, () => {
                        authMsg.style.display = "none";
                        showView("dashboard");
                        loadUserData();
                    });
                });
            }
        });
    });

    // Profile Dropdown Toggle Logic
    const profileTrigger = document.getElementById("profile-menu-trigger");
    const profileDropdown = document.getElementById("profile-dropdown-menu");
    
    if (profileTrigger && profileDropdown) {
        profileTrigger.addEventListener("click", (e) => {
            e.stopPropagation();
            profileDropdown.classList.toggle("show");
        });
        
        document.addEventListener("click", (e) => {
            if (!profileDropdown.contains(e.target) && !profileTrigger.contains(e.target)) {
                profileDropdown.classList.remove("show");
            }
        });
    }

    document.getElementById("btn-logout").addEventListener("click", () => {
        DB.set({ lt_current_user: null, lt_remembered_login: null }, () => {
            state.currentUser = null;
            state.userLogs = [];
            state.userThreads = [];
            state.syncStatus = { claude: null, chatgpt: null, zai: null };
            showView("login");
            document.getElementById("username").value = "";
            document.getElementById("password").value = "";
            authMsg.style.display = "none";
            if (profileDropdown) profileDropdown.classList.remove("show");
        });
    });

    // J. Manual Mobile Pairing URL Submit Listener
    const btnSubmitPairing = document.getElementById("btn-submit-pairing-url");
    if (btnSubmitPairing) {
        btnSubmitPairing.addEventListener("click", () => {
            const urlVal = document.getElementById("pairing-input-url").value.trim();
            if (kluisAlleen() || inlogUitLink(urlVal)) return handleQRResult(urlVal);
            if (!urlVal) {
                alert("Please enter a valid pairing URL.");
                return;
            }
            try {
                // Try parsing as full URL first
                let key = null;
                let bin = null;
                let provider = null;
                
                if (urlVal.startsWith("http://") || urlVal.startsWith("https://")) {
                    const url = new URL(urlVal);
                    key = url.searchParams.get("key");
                    bin = url.searchParams.get("bin");
                    provider = url.searchParams.get("provider");
                } else {
                    // Try parsing as parameters query string directly
                    const urlParams = new URLSearchParams(urlVal.split("#")[0].split("?").pop());
                    key = urlParams.get("key");
                    bin = urlParams.get("bin");
                    provider = urlParams.get("provider");
                }
                
                if (key && bin) {
                    const config = {
                        pairingKey: key,
                        binId: bin,
                        provider: provider || "npoint",
                        enabled: true
                    };
                    const current = isSyncClient();
                    if (!mayReplacePairing(current, config)) return;
                    inlogNeemSleutel(urlVal, otherPairing(current, config), true);
                    localStorage.setItem("lt_sync_client_config", JSON.stringify(config));
                    CookieStorage.set("lt_sync_client_config", config);
                    
                    showToast(`<i class="fa-solid fa-circle-check" style="color: var(--accent-green);"></i> Pairing details saved successfully!`);
                    setTimeout(() => {
                        window.location.reload();
                    }, 1200);
                } else {
                    alert("The entered URL is invalid. Make sure 'key' and 'bin' are in the parameters.");
                }
            } catch (err) {
                alert("Invalid input. Paste the full URL shown on the desktop.");
            }
        });
    }



    // G. Search Logs Table
    document.getElementById("log-search").addEventListener("input", renderLogsList);

    // H. Clear Recent list
    document.getElementById("btn-clear-recent").addEventListener("click", () => {
        if (confirm("Are you sure you want to clear all logs in the dashboard? (History is kept in the Analyze tab)")) {
            state.userLogs = [];
            // Clear synced scraper statuses as well to align
            state.syncStatus = { claude: null, chatgpt: null };
            saveUserData(() => {
                updateUI();
            });
        }
    });

    // I. Delete Logs triggers
    document.getElementById("table-logs-body").addEventListener("click", (e) => {
        const btn = e.target.closest(".btn-delete-single-log");
        if (btn) {
            const id = btn.getAttribute("data-id");
            deleteLog(id);
        }
    });

    // Multi-delete selections
    const checkAll = document.getElementById("check-all-logs");
    checkAll.addEventListener("change", () => {
        const checkboxes = document.querySelectorAll(".log-checkbox");
        checkboxes.forEach(cb => cb.checked = checkAll.checked);
        toggleDeleteSelectedBtn();
    });

    document.getElementById("table-logs-body").addEventListener("change", (e) => {
        if (e.target.classList.contains("log-checkbox")) {
            toggleDeleteSelectedBtn();
        }
    });

    document.getElementById("btn-delete-selected").addEventListener("click", () => {
        const selectedIds = Array.from(document.querySelectorAll(".log-checkbox:checked")).map(cb => cb.getAttribute("data-id"));
        if (selectedIds.length > 0) {
            if (confirm(`Are you sure you want to delete these ${selectedIds.length} logs?`)) {
                state.userLogs = state.userLogs.filter(l => !selectedIds.includes(l.id));
                saveUserData(() => {
                    updateUI();
                    document.getElementById("btn-delete-selected").style.display = "none";
                    checkAll.checked = false;
                });
            }
        }
    });



    // K. Settings Form submits
    document.getElementById("settings-limits-form").addEventListener("submit", (e) => {
        e.preventDefault();
        
        state.userSettings.claude.limitTokens = parseInt(document.getElementById("limit-claude-tokens").value);
        state.userSettings.claude.windowHours = parseInt(document.getElementById("limit-claude-hours").value);
        
        state.userSettings.chatgpt.limitMessages = parseInt(document.getElementById("limit-chatgpt-msg").value);
        state.userSettings.chatgpt.windowHours = parseInt(document.getElementById("limit-chatgpt-hours").value);
        
        state.userSettings.gemini.limitMessages = parseInt(document.getElementById("limit-gemini-msg").value);
        state.userSettings.gemini.windowHours = parseInt(document.getElementById("limit-gemini-hours").value);
        state.userSettings.zai.limitMessages = parseInt(document.getElementById("limit-zai-msg").value);
        state.userSettings.zai.windowHours = parseInt(document.getElementById("limit-zai-hours").value);
        
        saveUserData(() => {
            alert("Limits saved successfully!");
            updateUI();
        });
    });

    // K2. Visible-block toggles + per-card verberg-knoppen + blok-toevoegen FAB + sidebar
    initVisibleBlockToggles();
    addStaticHideButtons();
    initBlockFab();
    initHeaderProfileSwitcher();
    initProfilesSidebar();

    // L. Settings Import / Export JSON
    document.getElementById("btn-export-data").addEventListener("click", () => {
        const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(state));
        const downloadAnchor = document.createElement("a");
        downloadAnchor.setAttribute("href", dataStr);
        downloadAnchor.setAttribute("download", `USAGE DASHBOARD_backup_${state.currentUser}_${new Date().toISOString().slice(0,10)}.json`);
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        downloadAnchor.remove();
    });

    const triggerBtn = document.getElementById("btn-trigger-import");
    const fileInput = document.getElementById("import-file-input");
    triggerBtn.addEventListener("click", () => fileInput.click());

    fileInput.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file) return;
        
        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const parsed = JSON.parse(event.target.result);
                if (parsed.userLogs && parsed.userThreads) {
                    state.userLogs = parsed.userLogs;
                    state.userThreads = parsed.userThreads;
                    if (parsed.userSettings) state.userSettings = parsed.userSettings;
                    if (parsed.syncStatus) state.syncStatus = parsed.syncStatus;
                    
                    saveUserData(() => {
                        updateUI();
                        alert("Data imported successfully!");
                    });
                } else {
                    alert("Invalid file format. Could not load backup.");
                }
            } catch (err) {
                alert("Error reading the JSON file.");
            }
        };
        reader.readAsText(file);
    });

    document.getElementById("btn-clear-all").addEventListener("click", () => {
        if (confirm("WARNING: This permanently erases ALL your profile data, logs, settings and threads. Are you absolutely sure?")) {
            state.userLogs = [];
            state.userThreads = [];
            state.syncStatus = { claude: null, chatgpt: null };
            state.userSettings = {
                claude: { limitTokens: 200000, windowHours: 5 },
                chatgpt: { limitMessages: 120, windowHours: 3 },
                gemini: { limitMessages: 100, windowHours: 24 },
                zai: { limitMessages: 100, windowHours: 24 },
                visibleBlocks: { claude: true, chatgpt: true, codex: true, antigravity: true, gemini: true, zai: true }
            };
            saveUserData(() => {
                updateUI();
                alert("All data has been cleared.");
            });
        }
    });

    document.getElementById("btn-clear-sync-logs").addEventListener("click", () => {
        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
            chrome.storage.local.set({ lt_sync_logs: [] }, () => {
                const logBox = document.getElementById("sync-debug-logs");
                if (logBox) logBox.textContent = "Sync log cleared.";
            });
        }
    });

    // Nu Synchroniseren click listener
    document.addEventListener("click", (e) => {
        const btn = e.target.closest(".btn-sync-now");
        if (btn) {
            const provider = btn.getAttribute("data-provider");
            triggerSyncNow(provider);
        }
    });

    // Refresh All button
    const btnSyncAll = document.getElementById("btn-sync-all");
    if (btnSyncAll) {
        btnSyncAll.addEventListener("click", () => refreshAll(true));
    }

    // Back in view (tab switched back, phone app resumed) counts as opening the dashboard.
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            // PWA/sync-client: ALTIJD herstellen bij terug-in-beeld, zonder rem.
            // Die rem stamt uit de tijd dat één lees-actie de volledige 255 KB-blob ophaalde;
            // sinds v0.26.0 is een lees-actie enkele KB (meta+status), dus de rem leverde
            // alleen nog maar oude data op de telefoon op. De stream moet hier óók opnieuw
            // opgebouwd worden — zie restartPwaCloudStream().
            if (isSyncClient()) restartPwaCloudStream("app weer in beeld");
            refreshOnOpen();
        }
    });

    // Netwerk terug (telefoon uit vliegtuigstand / wifi-wissel): stream is dan altijd dood.
    window.addEventListener("online", () => {
        if (isSyncClient()) restartPwaCloudStream("netwerk terug");
    });

    // M. Mobile Sync Event Listeners
    const btnGenSync = document.getElementById("btn-generate-sync");
    if (btnGenSync) {
        btnGenSync.addEventListener("click", generateMobileSync);
    }
    
    const btnDisableSync = document.getElementById("btn-disable-sync");
    if (btnDisableSync) {
        btnDisableSync.addEventListener("click", disableMobileSync);
    }

    // Profiel-naam opslaan (beide knoppen: setup-state én active-state)
    ["btn-save-profile-label", "btn-save-profile-label-active"].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.addEventListener("click", saveProfileLabel);
    });

    // Join existing sync (tweede Chrome-profiel)
    const btnJoinSync = document.getElementById("btn-join-sync");
    if (btnJoinSync) {
        btnJoinSync.addEventListener("click", () => {
            const joinPanel = document.getElementById("join-sync-panel");
            if (joinPanel) joinPanel.style.display = joinPanel.style.display === "none" ? "block" : "none";
        });
    }
    const btnSubmitJoin = document.getElementById("btn-submit-join-sync");
    if (btnSubmitJoin) {
        btnSubmitJoin.addEventListener("click", () => {
            const input = document.getElementById("join-sync-url-input");
            if (input && input.value.trim()) joinExistingSync(input.value.trim());
        });
    }
    
    const btnCopyKey = document.getElementById("btn-copy-pairing-key");
    if (btnCopyKey) {
        btnCopyKey.addEventListener("click", () => {
            const pairingKey = document.getElementById("sync-pairing-key").value;
            navigator.clipboard.writeText(pairingKey).then(() => {
                showToast(`<i class="fa-solid fa-copy"></i> Pairing code copied!`);
            });
        });
    }

    // Opslaan van een aangepaste PWA-host (bv. eigen Tailscale-host).
    const btnSaveHost = document.getElementById("btn-save-pwa-host");
    if (btnSaveHost) {
        btnSaveHost.addEventListener("click", () => {
            const input = document.getElementById("sync-pwa-host");
            if (!input) return;
            let host = (input.value || "").trim().replace(/\/+$/, "");
            if (host && !/^https?:\/\//i.test(host)) host = "https://" + host;
            DB.set({ lt_pwa_host: host || DEFAULT_PWA_HOST }, () => {
                showToast(`<i class="fa-solid fa-circle-check" style="color: var(--accent-green);"></i> PWA host saved.`);
                renderMobileSyncSettings();
            });
        });
    }

    // Placeholder tabs (MV3 CSP staat geen inline onclick toe)
    const btnReports = document.getElementById("btn-tab-reports");
    if (btnReports) {
        btnReports.addEventListener("click", () => alert("Reports are coming soon!"));
    }
    const btnHelp = document.getElementById("btn-tab-help");
    if (btnHelp) {
        btnHelp.addEventListener("click", () => alert("Help & Support is coming soon!"));
    }

    // Koppel-URL input focus styling (MV3 CSP staat geen inline onfocus/onblur toe)
    const pairingInput = document.getElementById("pairing-input-url");
    if (pairingInput) {
        pairingInput.addEventListener("focus", () => { pairingInput.style.borderColor = "var(--color-gemini)"; });
        pairingInput.addEventListener("blur",  () => { pairingInput.style.borderColor = "rgba(var(--fg-rgb), 0.08)"; });
    }

    // Profile bar: "+ Add profile" button and add-profile panel controls
    const btnOpenAddProfile = document.getElementById("btn-open-add-profile");
    if (btnOpenAddProfile) btnOpenAddProfile.addEventListener("click", () => {
        const panel = document.getElementById("add-profile-panel");
        if (panel && panel.style.display !== "none") closeAddProfilePanel();
        else openAddProfilePanel();
    });
    const btnCloseAddProfile = document.getElementById("btn-close-add-profile");
    if (btnCloseAddProfile) btnCloseAddProfile.addEventListener("click", closeAddProfilePanel);
    const btnSaveDashName = document.getElementById("btn-save-dashboard-profile-name");
    if (btnSaveDashName) btnSaveDashName.addEventListener("click", saveDashboardProfileName);
    const btnCopyAddProfileUrl = document.getElementById("btn-copy-add-profile-url");
    if (btnCopyAddProfileUrl) btnCopyAddProfileUrl.addEventListener("click", () => {
        copyAddProfileInviteLink(`<i class="fa-solid fa-copy"></i> Invite link copied!`);
    });
    const btnWhatsAppAddProfileUrl = document.getElementById("btn-whatsapp-add-profile-url");
    if (btnWhatsAppAddProfileUrl) btnWhatsAppAddProfileUrl.addEventListener("click", () => {
        const inviteUrl = getAddProfileInviteLink();
        if (!inviteUrl) {
            showToast(`<i class="fa-solid fa-circle-exclamation"></i> Generate a pairing code first.`);
            return;
        }
        const text = `Join my Usage Dashboard with this invite link: ${inviteUrl}`;
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    });
    const btnCopyOwnProfileUrl = document.getElementById("btn-copy-own-profile-url");
    if (btnCopyOwnProfileUrl) btnCopyOwnProfileUrl.addEventListener("click", () => {
        copyAddProfileInviteLink(`<i class="fa-solid fa-copy"></i> Invite copied. Open another Chrome profile, paste it in the address bar, and accept the invite.`);
    });
}

function deleteLog(id) {
    if (confirm("Are you sure you want to delete this log?")) {
        state.userLogs = state.userLogs.filter(l => l.id !== id);
        saveUserData(() => {
            updateUI();
            toggleDeleteSelectedBtn();
        });
    }
}

function toggleDeleteSelectedBtn() {
    const checked = document.querySelectorAll(".log-checkbox:checked").length;
    const btn = document.getElementById("btn-delete-selected");
    btn.style.display = checked > 0 ? "inline-flex" : "none";
}

/* ==========================================================================
   FORMATTERS & HELPER FUNCTIONS
   ========================================================================== */
function formatNumber(num) {
    if (num >= 1000) {
        return (num / 1000).toFixed(1) + "K";
    }
    return num;
}

function formatTimeMs(ms) {
    if (ms <= 0) return "00:00:00";
    const totalSecs = Math.floor(ms / 1000);
    const hours = Math.floor(totalSecs / 3600);
    const minutes = Math.floor((totalSecs % 3600) / 60);
    const seconds = totalSecs % 60;
    
    return [
        hours.toString().padStart(2, '0'),
        minutes.toString().padStart(2, '0'),
        seconds.toString().padStart(2, '0')
    ].join(':');
}

function formatWeeklyTimeMs(ms) {
    if (ms <= 0) return "0u 0m";
    const totalSecs = Math.floor(ms / 1000);
    const days = Math.floor(totalSecs / (3600 * 24));
    const hours = Math.floor((totalSecs % (3600 * 24)) / 3600);
    const minutes = Math.floor((totalSecs % 3600) / 60);
    
    let parts = [];
    if (days > 0) {
        parts.push(`${days}d`);
    }
    if (hours > 0 || days > 0) {
        parts.push(`${hours}u`);
    }
    if (days === 0) {
        parts.push(`${minutes}m`);
    }
    return parts.join(' ');
}

// Online-status helper op basis van lastSeen leeftijd.
// Geeft een kleur, CSS-klasse en leesbaar label terug voor statusdots en tooltips.
function profileOnlineStatus(lastSeen) {
    if (!lastSeen) return { color: "rgba(255,255,255,0.2)", cls: "ps-unknown", label: "No data" };
    const age = Date.now() - lastSeen;
    if (age < 2   * 60 * 1000) return { color: "#4ade80", cls: "ps-online",  label: "Online"  };
    if (age < 10  * 60 * 1000) return { color: "#a3e635", cls: "ps-recent",  label: formatTimeAgo(lastSeen) + " ago" };
    if (age < 30  * 60 * 1000) return { color: "#fbbf24", cls: "ps-away",    label: formatTimeAgo(lastSeen) + " ago" };
    return                             { color: "#f87171", cls: "ps-offline", label: formatTimeAgo(lastSeen) + " ago" };
}

// Toont een persistente statusbalk voor het refresh-proces (aangevraagd → PC gezien → klaar).
// step: 'idle'|'requesting'|'waiting'|'pc-seen'|'scraping'|'done'|'timeout'|'slow-polling'|'error'
function setRefreshStatus(step) {
    const bar = document.getElementById("refresh-status-bar");
    if (!bar) return;
    const MAP = {
        idle:          { text: "",                                                            cls: "",               visible: false },
        requesting:    { text: "Sending refresh request to PC…",                             cls: "rsb-pending"  },
        waiting:       { text: "Waiting for PC to pick up the request…",                     cls: "rsb-pending"  },
        "pc-seen":     { text: "PC received the request — scraping in progress…",            cls: "rsb-active"   },
        scraping:      { text: "PC is scraping usage data…",                                 cls: "rsb-active"   },
        // Done needs no bar: the toast and the green sync dot already say it.
        done:          { text: "",                                                            cls: "",               visible: false },
        timeout:       { text: "PC not responding yet. Is Chrome open? Retrying slowly…",   cls: "rsb-warn"     },
        "slow-polling":{ text: "Still waiting for PC (slow retry)…",                        cls: "rsb-warn"     },
        error:         { text: "PC did not respond. Is Chrome open and logged in?",         cls: "rsb-error"    },
    };
    const s = MAP[step] || MAP.idle;
    if (s.visible === false) { bar.style.display = "none"; return; }
    bar.style.display = "flex";
    bar.className = "refresh-status-bar " + (s.cls || "");
    bar.textContent = s.text;

    /* Bij een mislukking is de balk een doodlopend bericht: je leest dat het niet werkt en
       kunt er niets mee. Maak hem daarom klikbaar naar het blok waar je het wél kunt
       oplossen (versies per apparaat + Force update). */
    const isFailure = step === "error" || step === "timeout" || step === "slow-polling";
    bar.style.cursor = isFailure ? "pointer" : "";
    bar.title = isFailure ? "Tap for versions and the update button" : "";
    if (isFailure) {
        bar.textContent = s.text + "  ›  Tap to fix";
        if (!bar.dataset.wired) {
            bar.dataset.wired = "1";
            bar.addEventListener("click", () => {
                if (bar.className.indexOf("rsb-error") < 0 && bar.className.indexOf("rsb-warn") < 0) return;
                openVersionsAndUpdateBlock();
            });
        }
    }
}

/* Springt naar Instellingen → Mobile Sync → "Versions & devices" en laat het blok even
   oplichten, zodat duidelijk is wáár je terechtgekomen bent. */
function openVersionsAndUpdateBlock() {
    const settingsTab = document.querySelector('[data-tab="tab-settings"]');
    if (settingsTab) settingsTab.click();
    setTimeout(() => {
        renderBuildInfoStrip();
        renderSyncDevices();
        const box = document.getElementById("sync-devices-box");
        if (!box) return;
        box.scrollIntoView({ behavior: "smooth", block: "center" });
        box.style.transition = "box-shadow 0.4s ease";
        box.style.boxShadow = "0 0 0 2px var(--accent-yellow)";
        setTimeout(() => { box.style.boxShadow = ""; }, 2500);
    }, 150);
}

function formatTimeAgo(timestamp) {
    if (!timestamp) return "never";
    const diff = Date.now() - timestamp;
    const secs = Math.floor(diff / 1000);
    if (secs < 60) return "just now";
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return new Date(timestamp).toLocaleDateString("en-GB");
}

/* ==========================================================================
   CLAUDE VERVERSEN ZONDER TABBLAD-CIRCUS  (v0.27.1)
   Volgorde — de eerste die lukt wint:
     1. bericht aan het content script in een reeds open claude.ai-tab   (instant)
     2. eenmalige injectie in datzelfde tabblad                          (instant; werkt
        óók als het content script verouderd is, bv. vlak na een extensie-update)
     3. de bestaande usage-tab herladen                                  (zichtbaar, maar
        het tabblad blijft gewoon in zijn tabgroep staan)
     4. alleen als er GEEN claude.ai-tab open is: tijdelijk achtergrondtabblad
   Stap 4 kwam in v0.27.0 veel te snel aan de beurt: na het herladen van de extensie is
   het content script in een reeds open tabblad ongeldig ("orphaned") en antwoordt het
   niet meer. Gevolg: bij élke refresh klapte er een tabblad open en weer dicht, terwijl
   de eigen usage-tab ongebruikt bleef staan. Stap 2 lost dat definitief op — injectie is
   niet afhankelijk van wat er al in het tabblad draait.
   ========================================================================== */

/* Draait IN het claude.ai-tabblad. executeScript serialiseert alléén deze functie, dus
   hij mag niets buiten zichzelf gebruiken (geen helpers, geen constanten van hierboven).
   Levert direct het sync-formaat op dat handleTabSync verwacht. */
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
            // utilization = percentage VERBRUIKT; het dashboard rekent in "over".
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

function isProviderUsageUrl(url) {
    return !!url && (url.includes("settings/usage") || /gemini\.google\.com\/(?:u\/\d+\/)?usage(?:\b|[/?#])/i.test(url));
}

/* Zet de open provider-tabs op volgorde van geschiktheid: eerst de usage-pagina (die
   mag desnoods herladen worden), dan het actieve tabblad, dan de rest. */
function sortClaudeTabsByPreference(tabs) {
    return (tabs || []).slice().sort((a, b) => {
        const score = (t) => (isProviderUsageUrl(t.url) ? 2 : 0) + (t.active ? 1 : 0);
        return score(b) - score(a);
    });
}

/* Stap 1 t/m 4 uit het blok hierboven. `hooks` bevat optionele UI-callbacks
   (onFast/onReload/onNewTab) zodat de dashboardknop een toast kan tonen en de
   achtergrond-poller stil kan blijven. */
function refreshViaOpenTabs(provider, tabs, fallbackUrl, hooks) {
    const h = hooks || {};
    const ordered = sortClaudeTabsByPreference(tabs);
    if (!ordered.length) { if (h.onNewTab) h.onNewTab(); return; }

    let settled = false;
    const finish = (cb) => { if (settled) return; settled = true; if (cb) cb(); };

    // --- Stap 3/4: laatste redmiddel, pas gebruiken als 1 en 2 niets opleveren.
    const lastResort = () => {
        const usageTab = ordered.find(t => isProviderUsageUrl(t.url));
        if (usageTab) {
            // Herladen laat het tabblad staan waar het staat (incl. tabgroep).
            finish(h.onReload);
            chrome.tabs.reload(usageTab.id, {}, () => { void chrome.runtime.lastError; });
        } else {
            finish(h.onNewTab);
        }
    };

    const inPageFn = provider === "chatgpt" ? chatgptUsageInPageFetch
        : provider === "gemini" ? geminiUsageInPageFetch
        : provider === "antigravity" ? antigravityUsageInPageFetch
        : claudeUsageInPageFetch;

    // --- Stap 2: injecteren. Onafhankelijk van het content script in het tabblad.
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
                finish(h.onFast);
                // Na elkaar versturen: de achtergrond doet per bericht lezen-wijzigen-schrijven.
                const sendMonthly = () => {
                    if (!res.monthly) return;
                    chrome.runtime.sendMessage(
                        { type: "SYNC_FROM_TAB", provider: "codex", data: res.monthly },
                        () => { void chrome.runtime.lastError; }
                    );
                };
                if (!res.data && !res.noSubscription) { sendMonthly(); return; }
                chrome.runtime.sendMessage(
                    { type: "SYNC_FROM_TAB", provider, data: res.noSubscription ? { noSubscription: true } : res.data },
                    () => { void chrome.runtime.lastError; sendMonthly(); }
                );
            }
        );
    };

    // --- Stap 1: het snelste pad — een geldig content script antwoordt vrijwel direct.
    let pending = ordered.length;
    const tryInjectAfterMessages = () => { if (!settled && pending <= 0) injectInto(0); };

    ordered.forEach((t) => {
        chrome.tabs.sendMessage(t.id, { type: "REFRESH_NOW", provider }, (resp) => {
            void chrome.runtime.lastError;   // ongeldig/ontbrekend content script: negeren
            pending--;
            if (resp && resp.ok) { finish(h.onFast); return; }
            tryInjectAfterMessages();
        });
    });
    // Vangnet als een callback nooit terugkomt (bevroren/discarded tabblad).
    setTimeout(() => { if (!settled) injectInto(0); }, 1200);
}

/* Opent een onzichtbaar tabblad dat door het content script gemeten wordt en sluit het
   daarna. 16s i.p.v. de oude 8,5s: achtergrondtabs worden door Chrome getroteld en de
   zware claude.ai-SPA haalde 8,5s vaak niet — dan sloot het tabblad vóór de meting en
   bleef "Tab sync" op een oude tijd staan. */
function openBackgroundScrapeTab(url) {
    showToast(`<i class="fa-solid fa-arrows-rotate fa-spin"></i> No active tab found. Opening a temporary background tab...`);
    chrome.tabs.create({ url: url, active: false }, (newTab) => {
        if (chrome.runtime.lastError || !newTab) { void chrome.runtime.lastError; return; }
        setTimeout(() => {
            chrome.tabs.remove(newTab.id, () => { void chrome.runtime.lastError; });
            showToast(`<i class="fa-solid fa-circle-check" style="color: var(--accent-green);"></i> Sync complete!`);
        }, 16000);
    });
}

/* Measuring happens only when someone looks (Rob, 04-10-2026): when the refresh button is
   pressed, and when the dashboard is opened or comes back into view. No timers. */
const OPEN_REFRESH_MIN_GAP_MS = 2 * 60 * 1000;   // switching back and forth must not start a measurement every time
let lastOpenRefreshAt = 0;
let openRefreshWaitingForData = true;           // PWA: the first refresh waits for the first cloud read (baseline)

function refreshAll(fromButton) {
    const client = isSyncClient();
    if (client) {
        // Telefoon/website: eerst direct de cloud-state ophalen zodat de UI meteen update,
        // daarna parallel de PC vragen om opnieuw te scrapen voor verse data.
        const metaRead = fromButton && !client.kluis && cs2IsFirebase(client) && client.binId && client.pairingKey
            ? cs2ReadEnc(client, "meta") : undefined;
        if (fromButton) loadCloudUserData(true, metaRead);
        requestRemoteRefresh(metaRead, fromButton);
    } else {
        triggerSyncNow("claude");
        setTimeout(() => triggerSyncNow("chatgpt"), 1000); // Stagger to prevent browser throttling
        if ((hasProviderData("gemini", state.syncStatus, []) || (state.syncStatus && state.syncStatus.ended && state.syncStatus.ended.gemini)) && isBlockVisible("gemini")) {
            setTimeout(() => triggerSyncNow("gemini"), 2000);
        }
        if ((hasProviderData("antigravity", state.syncStatus, []) || (state.syncStatus && state.syncStatus.ended && state.syncStatus.ended.antigravity)) && isBlockVisible("antigravity")) {
            setTimeout(() => triggerSyncNow("antigravity"), 2500);
        }
        requestRefreshFromOtherPcs(fromButton);
    }
}

// Opening the dashboard = pressing the refresh button (at most once per 2 minutes).
function refreshOnOpen() {
    if (!DB.isExtension && !isSyncClient()) return;              // a browser that is not paired has nothing to refresh
    if (isSyncClient() && openRefreshWaitingForData) return;   // processNormalizedCloudDoc calls back once data is in
    if (Date.now() - lastOpenRefreshAt < OPEN_REFRESH_MIN_GAP_MS) return;
    lastOpenRefreshAt = Date.now();
    refreshAll(false);
}

function triggerSyncNow(provider) {
    const url = provider === "claude"
        ? "https://claude.ai/settings/usage"
        : provider === "gemini"
        ? "https://gemini.google.com/usage"
        : provider === "antigravity"
        ? "https://antigravity.google.com/robots.txt"
        : CHATGPT_USAGE_URL;

    if (typeof chrome !== "undefined" && chrome.tabs) {
        // Query utilizing subdomains (*.claude.ai, *.chatgpt.com, gemini.google.com, antigravity.google.com) to find open tabs
        const queryPattern = provider === "claude"
            ? "*://*.claude.ai/*"
            : provider === "gemini"
            ? "*://gemini.google.com/*"
            : provider === "antigravity"
            ? "*://antigravity.google.com/*"
            : "*://*.chatgpt.com/*";

        chrome.tabs.query({ url: queryPattern }, (tabs) => {
            // Zwijg netjes als Chrome de tabs nu niet wil bewerken (bv. tijdens tab-drag)
            if (chrome.runtime.lastError || !tabs) { void chrome.runtime.lastError; return; }

            // Claude, ChatGPT, Gemini en Antigravity gebruiken altijd een open tabblad via de snelle API-weg.
            if ((provider === "claude" || provider === "chatgpt" || provider === "gemini" || provider === "antigravity") && tabs.length) {
                const provName = (PROVIDER_META[provider] && PROVIDER_META[provider].name) || provider;
                refreshViaOpenTabs(provider, tabs, url, {
                    onFast: () => showToast(`<i class="fa-solid fa-bolt" style="color: var(--accent-green);"></i> ${provName} updated via API.`),
                    onReload: () => showToast(`<i class="fa-solid fa-arrows-rotate fa-spin"></i> Tab found! Reloading in background...`),
                    onNewTab: () => openBackgroundScrapeTab(url)
                });
                return;
            }

            // Find an existing tab on the settings/usage page
            const existingTab = tabs.find(t => t.url && (
                provider === "claude" ? t.url.includes("settings/usage")
                : provider === "gemini" ? isProviderUsageUrl(t.url)
                : isChatGPTUsageUrl(t.url)
            ));

            if (existingTab) {
                showToast(`<i class="fa-solid fa-arrows-rotate fa-spin"></i> Tab found! Reloading the page in the background...`);
                // Stille reload zonder de gebruiker naar de tab te forceren
                chrome.tabs.reload(existingTab.id, {}, () => {
                    // "Tabs cannot be edited right now (user may be dragging a tab)" netjes negeren
                    void chrome.runtime.lastError;
                });
            } else {
                openBackgroundScrapeTab(url);
            }
        });
    } else {
        // Fallback for standalone web debugging
        showToast(`<i class="fa-solid fa-circle-exclamation" style="color: var(--accent-yellow);"></i> Extension API not available.`);
    }
}

function showToast(message) {
    const existing = document.querySelector(".toast-notification");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.className = "toast-notification";
    toast.innerHTML = message;
    
    Object.assign(toast.style, {
        position: "fixed",
        bottom: "24px",
        right: "24px",
        background: "rgba(var(--surface-rgb, 18, 18, 26), 0.95)",
        border: "1px solid rgba(var(--fg-rgb), 0.08)",
        color: "var(--text-strong, #ffffff)",
        padding: "12px 20px",
        borderRadius: "8px",
        boxShadow: "0 8px 30px rgba(0, 0, 0, 0.6)",
        fontSize: "0.85rem",
        fontWeight: "500",
        zIndex: "99999",
        opacity: "0",
        transform: "translateY(12px)",
        transition: "opacity 0.3s ease, transform 0.3s ease",
        display: "flex",
        alignItems: "center",
        gap: "10px"
    });
    
    document.body.appendChild(toast);
    
    setTimeout(() => {
        toast.style.opacity = "1";
        toast.style.transform = "translateY(0)";
    }, 10);
    
    setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transform = "translateY(12px)";
        setTimeout(() => toast.remove(), 300);
    }, 4500);
}

/* ==========================================================================
   MOBILE CLOUD SYNCHRONIZATION SERVICE (End-to-End Encrypted)
   ========================================================================== */

// 1. Encryption and Decryption Helper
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
   SYNC PROVIDER ABSTRACTIE
   Alle cloud-lees/schrijf/aanmaak-operaties lopen via één provider-interface,
   zodat er later een snellere backend (bv. Firebase) naast npoint kan komen
   zonder de sync-logica te herschrijven. Elke provider levert dezelfde 3
   primitieven: createBin(doc) -> binId, read(binId) -> doc|null, write(binId, doc).
   Een "doc" is altijd het cloud-object { data: <versleutelde string>, ... }.
   ========================================================================== */
// Probeert een relay-bewerking tot een paar keer met korte pauzes; vangt
// tijdelijke haperingen op (npoint laat onder belasting soms een verzoek vallen).
function relayAttempt(fn, attempts = 3, delayMs = 700) {
    return fn().catch(err => {
        if (attempts <= 1) throw err;
        return new Promise(r => setTimeout(r, delayMs)).then(() => relayAttempt(fn, attempts - 1, delayMs));
    });
}

const SYNC_PROVIDERS = {
    npoint: {
        id: "npoint",
        label: "Standaard · npoint.io (werkt overal)",
        createBin(doc) {
            return relayAttempt(() => fetch("https://www.npoint.io/documents", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ contents: JSON.stringify(doc) })
            }).then(res => { if (!res.ok) throw new Error("Fout bij initialiseren van cloud bin."); return res.json(); }))
            .then(resData => resData.token);
        },
        read(binId) {
            // 3 pogingen; pas als álle falen -> null (callers handelen null af).
            return relayAttempt(() => fetch(`https://api.npoint.io/${binId}?nocache=${Date.now()}`, {
                cache: "no-store",
                headers: {
                    "Cache-Control": "no-cache, no-store, must-revalidate",
                    "Pragma": "no-cache",
                    "Expires": "0"
                }
            }).then(res => { if (!res.ok) throw new Error("relay " + res.status); return res.json(); }))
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
        label: "Firebase · faster realtime sync",
        // Genereer een uniek profile-ID en schrijf het initiële document.
        // Geeft het profileId terug als binId (net als npoint zijn token).
        createBin(doc) {
            const profileId = "fb-" + Date.now().toString(36) + "-" + Math.random().toString(36).substr(2, 6);
            return fetch(`${FIREBASE_DB_URL}/profiles/${profileId}.json`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(doc)
            }).then(res => {
                if (!res.ok) throw new Error(`Firebase createBin fout: ${res.status}`);
                return profileId; // profileId is de binId
            });
        },
        read(binId) {
            return fetch(`${FIREBASE_DB_URL}/profiles/${binId}.json?nocache=${Date.now()}`, {
                cache: "no-store"
            }).then(res => {
                if (!res.ok) throw new Error(`Firebase read fout: ${res.status}`);
                return res.json();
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

// Standaard provider als er (nog) geen keuze in de config staat → npoint.
// Onbekende/legacy waarden vallen veilig terug op npoint.
function resolveSyncProviderId(config) {
    const id = config && config.provider;
    return (id && SYNC_PROVIDERS[id]) ? id : "npoint";
}
function syncRelay(config) {
    if (kluisAlleen()) throw new Error("old address");
    return SYNC_PROVIDERS[resolveSyncProviderId(config)];
}

/* ==========================================================================
   CLOUDSTORE V2 — gesplitst datamodel (Fase 3). Spiegelt background.js exact.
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
function cs2Url(binId, sub) { if (kluisAlleen()) throw new Error("old address"); return `${FIREBASE_DB_URL}/profiles/${binId}/${sub}.json`; }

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

// Merge freshly read profiles into what is shown: per profile and provider keep the
// newest measurement, so a slow (older) read never jumps the tiles back.
function mergeNewerProfiles(current, incoming) {
    const out = {};
    for (const pid of Object.keys(incoming || {})) {
        const n = incoming[pid] || {}, o = (current || {})[pid];
        // Another source leads since then: nothing of the previous one may stay.
        if (!o || METER_PROVIDERS.some(p => (meterMark(o, p) || {}).key !== (meterMark(n, p) || {}).key)) { out[pid] = n; continue; }
        const merged = Object.assign({}, n, { syncStatus: cs2NewerSyncStatus(o.syncStatus, n.syncStatus) });
        if ((o.lastSeen || 0) > (n.lastSeen || 0)) merged.lastSeen = o.lastSeen;
        // Only the server writes the figure of a meter: what it says now counts, also when it is older.
        METER_PROVIDERS.filter(p => meterMark(n, p)).forEach(p => { merged.syncStatus[p] = n.syncStatus[p]; });
        out[pid] = merged;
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

// Plain overschrijf (volledige inhoud bekend) — voor archive.
function cs2PutEnc(config, sub, obj) {
    return cs2WriteEnc(config, sub, obj, null).then(() => true);
}

/* A meter on the server (agent-api/tegels.mjs) writes status/meter-<account> in the form of a profile, plus
   meter: { dienst, fout, voor }. With voor its figures take the place of what the Chrome of that profile measured:
   same tile, same place, same name, and nothing of Chrome fills in. Without it the meter gets a tile of its own.
   The server lists its tiles in meta.meterTegels. A tile that is not in it, or says something else, does not count.
   Only numbers, times and known codes are taken over from the database. In the app: profile.meters[provider], a mark for
   each service whose meter leads. */
const METER_PROVIDERS = ["chatgpt", "antigravity"];
const METER_KEY_RE = /^meter-[A-Za-z0-9_-]{1,200}$/;
const meterMark = (profile, provider) => (profile && profile.meters && profile.meters[provider]) || null;
const meterNumber = v => (typeof v === "number" && Number.isFinite(v) ? v : null);
function meterLimits(s) {
    const out = {};
    if (!s || typeof s !== "object") return out;
    ["pctRemaining5h", "pctRemainingWeekly"].forEach(k => { const v = meterNumber(s[k]); if (v !== null) out[k] = Math.max(0, Math.min(100, v)); });
    ["reset5hAbsoluteTs", "resetWeeklyAbsoluteTs"].forEach(k => { const v = meterNumber(s[k]); if (v !== null) out[k] = v; });
    return out;
}
// What Chrome knows and a meter does not measure stays: the use per model and the name of the account. No limits.
const CHROME_EXTRAS = ["account", "plan", "modelUsage", "modelUsageLog", "modelUsageLimitRises"];
function withChromeExtras(sync, chromeSync) {
    const out = { ...sync };
    CHROME_EXTRAS.forEach(k => { if (chromeSync && chromeSync[k] !== undefined) out[k] = chromeSync[k]; });
    return out;
}
function placeMeterTiles(profiles, listed) {
    const has = (o, k) => !!o && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);
    const out = {}, own = pid => has(profiles, pid);
    // The marks are made here only, whatever the database says.
    for (const pid of Object.keys(profiles)) if (!pid.startsWith("meter-")) out[pid] = { ...profiles[pid], meters: undefined };
    for (const pid of Object.keys(profiles).filter(p => METER_KEY_RE.test(p))) {
        const node = profiles[pid], info = node && node.meter, provider = info && info.dienst;
        if (!METER_PROVIDERS.includes(provider)) continue;
        const set = has(listed, pid) ? listed[pid] : null;
        if (!set || set.dienst !== provider || (set.voor || null) !== (info.voor || null)) continue;
        const raw = (node.syncStatus && node.syncStatus[provider]) || {};
        const sync = { ...meterLimits(raw), source: "meter", lastSynced: meterNumber(raw.lastSynced) || 0 };
        if (raw.thirdParty) sync.thirdParty = meterLimits(raw.thirdParty);
        const credits = raw.resetCredits;
        if (credits && Number.isInteger(credits.count) && credits.count > 0) {
            sync.resetCredits = { count: credits.count, items: (Array.isArray(credits.items) ? credits.items : []).slice(0, 100)
                .filter(i => i && typeof i === "object").map(i => ({ title: typeof i.title === "string" ? i.title.slice(0, 80) : "", expiresAt: meterNumber(i.expiresAt) })) };
        }
        const mark = { key: pid, failed: !!info.fout, login: info.fout === "login" };
        const lastSeen = meterNumber(node.lastSeen) || 0;
        const target = typeof info.voor === "string" && !info.voor.startsWith("meter-") && own(info.voor) ? out[info.voor] : null;
        if (!target) {
            out[pid] = { label: typeof node.label === "string" ? node.label.slice(0, 40) : "", lastSeen, syncStatus: { [provider]: sync }, meters: { [provider]: mark } };
            continue;
        }
        const syncStatus = { ...(target.syncStatus || {}), [provider]: withChromeExtras(sync, (target.syncStatus || {})[provider]) };
        if (provider === "chatgpt") delete syncStatus.codex;           // the month limit, also measured by Chrome
        if (syncStatus.ended) { syncStatus.ended = { ...syncStatus.ended }; delete syncStatus.ended[provider]; }
        const chromeError = target.lastError && (target.lastError.provider === provider || (provider === "chatgpt" && target.lastError.provider === "codex"));
        out[info.voor] = { ...target, syncStatus, meters: { ...target.meters, [provider]: mark }, lastError: chromeError ? undefined : target.lastError };
    }
    return out;
}

// The profile of this extension shows what it measured itself, except for the service whose meter leads.
function withMeter(pid, syncStatus) {
    const cloud = (state.cloudProfiles || {})[pid], providers = METER_PROVIDERS.filter(p => meterMark(cloud, p));
    if (!providers.length) return syncStatus;
    const out = { ...syncStatus };
    if (out.ended) out.ended = { ...out.ended };
    providers.forEach(provider => {
        out[provider] = withChromeExtras(cloud.syncStatus[provider], syncStatus && syncStatus[provider]);
        if (provider === "chatgpt") delete out.codex;
        if (out.ended) delete out.ended[provider];
    });
    return out;
}

// Whose figures the fixed cards show: the chosen profile, else this one, else the only one there is.
function shownProfile() {
    const cloud = state.cloudProfiles || {}, ids = Object.keys(cloud);
    return cloud[state.selectedProfileId] || cloud[state.myProfileId] || (!state.myProfileId && ids.length === 1 ? cloud[ids[0]] : null);
}

// The fixed cards of a single profile: the same rule as on its tile, only a note when something is off.
function meterStaticCard(provider, now) {
    const card = document.getElementById(`card-${provider}`), time = document.getElementById(`sync-time-${provider}`);
    if (!card || !time) return;
    const profile = shownProfile(), mark = meterMark(profile, provider);
    const byMeter = !!mark, note = byMeter ? meterNote(mark, profile.syncStatus[provider], now) : "";
    if (byMeter) time.innerText = note;
    time.closest(".sync-status-indicator").style.display = byMeter && !note ? "none" : "flex";
    card.querySelectorAll(".badge, .btn-sync-now, .sync-status-indicator .fa-circle-check").forEach(el => { el.style.display = byMeter ? "none" : ""; });
}

const METER_OLD_MS = 60 * 60000;
// Pure: what the tile of a meter says. Nothing when all is well. A login that expired gets its button in inlogTegelRegel.
function meterNote(mark, sync, now) {
    if (mark.failed) return mark.login ? "Login expired" : "Measuring failed";
    const passed = [sync, sync.thirdParty].some(s => s && [s.reset5hAbsoluteTs, s.resetWeeklyAbsoluteTs].some(t => t && t <= now));
    if (!sync.lastSynced) return "Not measured yet";
    return (passed || now - sync.lastSynced > METER_OLD_MS) ? `Measured ${formatTimeAgo(sync.lastSynced)}` : "";
}
function meterNoteHTML(profile, provider, sync, now) {
    const note = inlogTegelRegel(profile.id, provider) ? "" : meterNote(meterMark(profile, provider), sync, now);
    return note ? `<div class="sync-status-indicator mb-2"${meterMark(profile, provider).failed ? ' style="color:var(--accent-red)"' : ""}><span>${escapeHtmlSafe(note)}</span></div>` : "";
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

// Lees archive (logs/threads) van één profiel -> {logs, threads}.
function cs2ReadArchive(config, pid) {
    return cs2ReadEnc(config, `archive/${pid}`).then(({ obj }) => ({
        logs: Array.isArray(obj.logs) ? obj.logs : [],
        threads: Array.isArray(obj.threads) ? obj.threads : []
    }));
}

// Bouw de slim legacy-blob-mutator (zonder logs/threads) voor niet-geüpgradede clients.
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

/* Lees de volledige (gesplitste of legacy) cloud-staat → genormaliseerd doc.
   Geeft {profiles, dashboardConfig, refreshRequested, refreshRequestedAt,
   refreshClaimedBy, refreshClaimedAt, _schema}. logs/threads NIET (lui via archive). */
function cs2ReadState(config, metaRead) {
    if (config.kluis) return kluisStaat();
    if (!cs2IsFirebase(config)) {
        // npoint: enkel-blob.
        return syncRelay(config).read(config.binId).then(data => {
            if (!data || !data.data) return null;
            try { return JSON.parse(CryptoSync.decrypt(data.data, config.pairingKey)); } catch (e) { return null; }
        });
    }
    // Firebase: meta + status-collectie parallel.
    return Promise.all([metaRead || cs2ReadEnc(config, "meta"), cs2ReadStatusAll(config)]).then(([metaRes, statusProfiles]) => {
        const meta = metaRes.obj || {};
        const hasV2 = meta.schema === CS2_SCHEMA || Object.keys(statusProfiles).length > 0;
        if (hasV2) {
            return {
                profiles: placeMeterTiles(statusProfiles, meta.meterTegels),
                dashboardConfig: meta.dashboardConfig,
                refreshRequested: meta.refreshRequested,
                refreshRequestedAt: meta.refreshRequestedAt,
                refreshClaimedBy: meta.refreshClaimedBy,
                refreshClaimedAt: meta.refreshClaimedAt,
                meterAnsweredAt: meterNumber(meta.meterAntwoordAt) || 0,
                clients: meta.clients || {},   // kijk-apparaten (telefoon/browser) + hun versie
                loginRequests: meta.loginRequests || {},
                loginLinks: meta.loginLinks || {},
                addRequests: meta.addRequests || {},
                addResults: meta.addResults || {},
                chromeInlog: meta.chromeInlog === true,
                inlogAntwoord: meta.inlogAntwoord || {},   // logins through the app: lib/inloggen.js
                inlogStand: meta.inlogStand,
                nieuwAdres: meta.nieuwAdres === true,      // lib/kluis.js
                inlogGelezen: Object.keys(meta).length > 0,   // false: meta could not be read
                _schema: CS2_SCHEMA
            };
        }
        // Niet-gemigreerde bin → val terug op de legacy root-blob.
        return cs2ReadEnc(config, "data").then(({ obj }) => (obj && Object.keys(obj).length ? obj : null));
    });
}

// ---- Firebase SSE Streaming (Fase 2) ----
let _firebaseStreamPWA      = null;
let _firebaseStreamDesktop  = null;
let _desktopStreamAttempted = false;

function startFirebaseStreaming(config, onChange) {
    if (config.kluis) return kluisStroom(onChange);
    if (resolveSyncProviderId(config) !== "firebase") return null;
    if (!config.binId || !config.pairingKey) return null;
    // V2: stream alleen de kleine 'meta'- + 'status'-nodes (niet de zware archive/root).
    // Elke wijziging → debounced reload via de meegegeven callback (de reload is goedkoop:
    // meta + status zijn samen enkele KB i.p.v. de volledige 255 KB-blob).
    const sources = [];
    let debounce = null;
    const fire = () => { clearTimeout(debounce); debounce = setTimeout(() => { try { onChange(); } catch (e) {} }, 150); };
    ["meta", "status"].forEach(sub => {
        try {
            const es = new EventSource(cs2Url(config.binId, sub));
            es.addEventListener("put", fire);
            es.addEventListener("patch", fire);
            es.onerror = () => {};  // EventSource herverbindt automatisch
            sources.push(es);
        } catch (e) {}
    });
    return { close: () => sources.forEach(s => { try { s.close(); } catch (e) {} }) };
}

/* Herstel de PWA-stream + haal verse data op.
   Nodig omdat een telefoon de SSE-verbindingen hard afbreekt zodra het scherm op slot
   gaat of de PWA naar de achtergrond verdwijnt. EventSource claimt zelf te herverbinden,
   maar na een OS-suspend is de socket vaak definitief dood — en omdat onerror geslikt
   werd, merkte niemand dat. Gevolg: bij heropenen bleef de telefoon oude data tonen tot
   je de app helemaal afsloot. Daarom: bij elke keer terug-in-beeld de stream opnieuw
   opbouwen (2 verbindingen, verwaarloosbaar) en meteen opnieuw inlezen. */
let _lastPwaStreamRestart = 0;

function restartPwaCloudStream(reason) {
    const cfg = isSyncClient();
    if (!cfg || (cfg.kluis && !inlogSleutel())) return;

    // Korte anti-burst-drempel: meerdere events (visibility + online) mogen samenvallen.
    const now = Date.now();
    if (now - _lastPwaStreamRestart < 5000) { loadCloudUserData(false); return; }
    _lastPwaStreamRestart = now;

    console.log(`[SSE Firebase V2] Stream herstellen (${reason})`);
    if (_firebaseStreamPWA) { try { _firebaseStreamPWA.close(); } catch (e) {} }
    _firebaseStreamPWA = startFirebaseStreaming(cfg, () => loadCloudUserData(false));
    loadCloudUserData(false);
    publishPwaPresence();
}

let lastSyncTime = null;
let retryCount = 0;
let retryTimeoutId = null;

/* --------------------------------------------------------------------------
   MULTI-PROFILE AGGREGATIE
   Combineert syncStatus van alle profielen in de bin tot één weergave.
   De "slechtste" (laagste %) is leidend voor de hoofdring — zo zie je
   meteen waar het knelt.
   -------------------------------------------------------------------------- */
// Most recent measurement time across all profiles and providers.
// Measured by a Chrome; the meters on the server answer for themselves.
function newestProfileSync(profiles) {
    let newest = 0;
    for (const profile of Object.values(profiles || {})) {
        for (const status of Object.values((profile && profile.syncStatus) || {})) {
            if (status && status.source !== "meter" && status.lastSynced > newest) newest = status.lastSynced;
        }
    }
    return newest;
}

function aggregateProfileSyncStatus(profiles) {
    let bestClaude = null;   // laagste pctRemaining (meest kritiek)
    let bestChatgpt = null;  // laagste pctRemaining5h
    let bestGemini = null;   // laagste pctRemaining5h / pctRemaining
    let bestAntigravity = null;
    let bestZai = null;      // laagste pctRemaining5h

    const staleThresholdMs = 6 * 60 * 60 * 1000; // 6 uur = stale
    const now = Date.now();

    for (const [, profile] of Object.entries(profiles)) {
        // Verouderd profiel overslaan; het cijfer van een meter blijft staan, met zijn leeftijd.
        const stale = now - (profile.lastSeen || 0) > staleThresholdMs;
        if (stale && !profile.meters) continue;
        const use = provider => !stale || !!meterMark(profile, provider);

        // Claude
        if (use("claude") && profile.syncStatus && profile.syncStatus.claude) {
            const c = profile.syncStatus.claude;
            const cPct = c.pctRemaining !== undefined ? c.pctRemaining : 100;
            const bPct = bestClaude && bestClaude.pctRemaining !== undefined ? bestClaude.pctRemaining : 100;
            // Tie (e.g. the same account measured on two PCs): keep the newest measurement (v0.27.7).
            if (!bestClaude || cPct < bPct || (cPct === bPct && (c.lastSynced || 0) > (bestClaude.lastSynced || 0))) {
                bestClaude = { ...c };
            }
        }
        // ChatGPT
        if (use("chatgpt") && profile.syncStatus && profile.syncStatus.chatgpt) {
            const g = profile.syncStatus.chatgpt;
            const gPct = g.pctRemaining5h !== undefined ? g.pctRemaining5h : 100;
            const curPct = bestChatgpt && bestChatgpt.pctRemaining5h !== undefined ? bestChatgpt.pctRemaining5h : 100;
            if (!bestChatgpt || gPct < curPct || (gPct === curPct && (g.lastSynced || 0) > (bestChatgpt.lastSynced || 0))) {
                bestChatgpt = { ...g };
            }
        }
        // Gemini
        if (use("gemini") && profile.syncStatus && profile.syncStatus.gemini) {
            const gm = profile.syncStatus.gemini;
            const gmPct = gm.pctRemaining5h ?? gm.pctRemaining ?? (gm.limitReached ? 0 : 100);
            const curPct = bestGemini ? (bestGemini.pctRemaining5h ?? bestGemini.pctRemaining ?? (bestGemini.limitReached ? 0 : 100)) : 100;
            if (!bestGemini || gmPct < curPct || (gmPct === curPct && (gm.lastSynced || 0) > (bestGemini.lastSynced || 0))) {
                bestGemini = { ...gm };
            }
        }
        // Antigravity
        if (use("antigravity") && profile.syncStatus && profile.syncStatus.antigravity) {
            const ag = profile.syncStatus.antigravity;
            const agPct = ag.pctRemaining5h ?? ag.pctRemaining ?? 100;
            const curPct = bestAntigravity ? (bestAntigravity.pctRemaining5h ?? bestAntigravity.pctRemaining ?? 100) : 100;
            if (!bestAntigravity || agPct < curPct || (agPct === curPct && (ag.lastSynced || 0) > (bestAntigravity.lastSynced || 0))) {
                bestAntigravity = { ...ag };
            }
        }
        // Z.Ai
        if (use("zai") && profile.syncStatus && profile.syncStatus.zai) {
            const z = profile.syncStatus.zai;
            const zPct = z.pctRemaining5h !== undefined ? z.pctRemaining5h : 100;
            const curPct = bestZai && bestZai.pctRemaining5h !== undefined ? bestZai.pctRemaining5h : 100;
            if (!bestZai || zPct < curPct || (zPct === curPct && (z.lastSynced || 0) > (bestZai.lastSynced || 0))) {
                bestZai = { ...z };
            }
        }
    }

    return {
        claude:  bestClaude  || null,
        chatgpt: bestChatgpt || null,
        gemini:      bestGemini      || null,
        antigravity: bestAntigravity || null,
        zai:         bestZai         || null
    };
}

function renderProfileChips(elementId, model) {
    // Chips zijn vervangen door losse cards per profiel-abonnement (multi-profiel grid).
    // We laten de container altijd leeg.
    const container = document.getElementById(elementId);
    if (container) container.innerHTML = "";
}

/* ==========================================================================
   GETTING STARTED BANNER & EMPTY STATES
   ========================================================================== */
function renderGettingStartedBanner() {
    const banner = document.getElementById("getting-started-banner");
    if (!banner) return;

    const claudeSynced  = !!(state.syncStatus && state.syncStatus.claude);
    const chatgptSynced = !!(state.syncStatus && state.syncStatus.chatgpt);
    const geminiSynced  = !!(state.syncStatus && state.syncStatus.gemini);
    const agSynced      = !!(state.syncStatus && state.syncStatus.antigravity);

    // Lege-staat helpers op de kaarten tonen/verbergen
    const emClaude  = document.getElementById("empty-state-claude");
    const emChatgpt = document.getElementById("empty-state-chatgpt");
    const emGemini  = document.getElementById("empty-state-gemini");
    const emAg      = document.getElementById("empty-state-antigravity");
    if (emClaude)  emClaude.style.display  = claudeSynced  ? "none" : "block";
    if (emChatgpt) emChatgpt.style.display = chatgptSynced ? "none" : "block";
    if (emGemini)  emGemini.style.display  = geminiSynced  ? "none" : "block";
    if (emAg)      emAg.style.display      = agSynced      ? "none" : "block";

    // Banner: tonen zolang er nog niets gesynchroniseerd is
    // (of tonen totdat de gebruiker hem wegklikt)
    const dismissed = sessionStorage.getItem("lt_banner_dismissed") === "1";
    if (dismissed || (claudeSynced && chatgptSynced)) {
        banner.style.display = "none";
        return;
    }
    banner.style.display = "block";

    // Naam-prompt: tonen als de gebruiker nog "Dashboard User" heet
    const namePrompt = document.getElementById("name-prompt");
    if (namePrompt && DB.isExtension) {
        DB.get(["lt_profile_label"], (res) => {
            const label = (res.lt_profile_label || "").trim();
            const isDefault = !label || label === "Dashboard User";
            namePrompt.style.display = isDefault ? "block" : "none";
        });
    }
}

function initGettingStartedBanner() {
    const btnDismiss = document.getElementById("btn-dismiss-banner");
    if (btnDismiss) {
        btnDismiss.addEventListener("click", () => {
            sessionStorage.setItem("lt_banner_dismissed", "1");
            const banner = document.getElementById("getting-started-banner");
            if (banner) banner.style.display = "none";
        });
    }

    const btnSaveName = document.getElementById("btn-banner-save-name");
    if (btnSaveName) {
        btnSaveName.addEventListener("click", () => {
            const input = document.getElementById("banner-profile-name");
            if (!input || !input.value.trim()) return;
            // Sync input naar het settings-veld en gebruik de bestaande saveProfileLabel logica
            const settingsInput = document.getElementById("sync-profile-label");
            if (settingsInput) settingsInput.value = input.value.trim();
            saveProfileLabel();
            const namePrompt = document.getElementById("name-prompt");
            if (namePrompt) namePrompt.style.display = "none";
        });
    }
}

/* ==========================================================================
   PROFILE BAR (Dashboard top)
   ========================================================================== */
function renderProfileBar() {
    const bar = document.getElementById("profile-bar");
    const tabsContainer = document.getElementById("profile-bar-tabs");
    if (!bar || !tabsContainer) return;

    const profiles = state.cloudProfiles || {};
    const profileIds = Object.keys(profiles);

    // Toon de balk alleen als er een sync geconfigureerd is of profielen beschikbaar zijn
    DB.get(["lt_sync_config", "lt_profile_id", "lt_profile_label"], (res) => {
        const hasSyncConfig = res.lt_sync_config && res.lt_sync_config.enabled;
        const myId = res.lt_profile_id;
        const myLabel = res.lt_profile_label || "This profile";

        // Cache voor de (synchrone) multi-profiel renderer
        state.myProfileId = myId || null;
        state.myProfileLabel = myLabel;
        // Both desktop and PWA data updates reach this point with the local identity resolved.
        if (document.getElementById("tab-analytics").classList.contains("active")) renderAccounts();
        if (document.getElementById("tab-settings").classList.contains("active")) renderHealth();

        if (!hasSyncConfig && profileIds.length === 0) {
            bar.style.display = "none";
            const badge = document.getElementById("sidebar-online-badge");
            if (badge) badge.style.display = "none";
            return;
        }
        bar.style.display = "flex";

        // Voeg eigen profiel toe als het er nog niet in zit (desktop vóór eerste sync).
        // ALTIJD de lokaal opgeslagen naam gebruiken voor dit apparaat —
        // dit zorgt dat een naamswijziging direct zichtbaar is zonder te wachten op Firebase.
        const allProfiles = { ...profiles };
        if (myId) {
            allProfiles[myId] = {
                ...(allProfiles[myId] || {}),
                label: myLabel,
                syncStatus: allProfiles[myId]?.syncStatus || state.syncStatus,
                lastSeen: allProfiles[myId]?.lastSeen || Date.now()
            };
        }
        const allIds = Object.keys(allProfiles);

        let html = "";

        // "All" tab — alleen tonen bij 2+ profielen
        if (allIds.length > 1) {
            const allActive = !state.selectedProfileId ? "active" : "";
            html += `<button class="profile-tab ${allActive}" data-pid="all">
                <span class="ptab-dot" style="background:var(--color-gemini);"></span>All profiles
            </button>`;
        }

        // Tab per profiel
        const now = Date.now();
        allIds.forEach(id => {
            const p = allProfiles[id];
            const label = escapeHtmlSafe(p.label || "Profile"), pid = escapeHtmlSafe(id);
            const isMe = id === myId;
            const active = state.selectedProfileId === id ? "active" : (allIds.length === 1 ? "active" : "");
            const onlineSt = profileOnlineStatus(p.lastSeen);
            const dotColor = onlineSt.color;
            const stale = (now - (p.lastSeen || 0)) > 6 * 60 * 60 * 1000;
            const title = `${label}${isMe ? " (this device)" : ""} — ${onlineSt.label}`;
            const deleteBtn = !isMe ? `<span class="ptab-delete" data-del-pid="${pid}" title="Remove ${label}" role="button" aria-label="Remove profile">&times;</span>` : "";
            html += `<button class="profile-tab ${active}" data-pid="${pid}" title="${title}">
                <span class="ptab-dot" style="background:${dotColor};"></span>${label}${isMe ? " <i class='fa-solid fa-desktop' style='font-size:0.65rem;opacity:0.6;'></i>" : ""}${deleteBtn}
            </button>`;
        });

        tabsContainer.innerHTML = html;

        // Sidebar-badge: aantal online profielen (lastSeen < 10 min)
        const badge = document.getElementById("sidebar-online-badge");
        if (badge) {
            const onlineCount = allIds.filter(id => {
                const age = now - (allProfiles[id]?.lastSeen || 0);
                return age < 10 * 60 * 1000;
            }).length;
            if (onlineCount > 0) {
                badge.textContent = onlineCount;
                badge.style.display = "flex";
            } else {
                badge.style.display = "none";
            }
        }

        // Click listeners voor tab-selectie
        tabsContainer.querySelectorAll(".profile-tab").forEach(btn => {
            btn.addEventListener("click", (e) => {
                // Klik op ✕ wordt apart afgehandeld
                if (e.target.closest(".ptab-delete")) return;
                const pid = btn.getAttribute("data-pid");
                state.selectedProfileId = (pid === "all") ? null : pid;
                renderProfileBar();
                renderDashboardProgress();
                applyBlockVisibility();
                renderMultiProfileCards();
                updateScraperStatusLabels();
            });
        });

        // Click listeners voor verwijder-knop
        tabsContainer.querySelectorAll(".ptab-delete").forEach(btn => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const pid = btn.getAttribute("data-del-pid");
                const profileLabel = (allProfiles[pid] && allProfiles[pid].label) || pid;
                if (confirm(`Remove profile "${profileLabel}" from the dashboard?\n\nThis only removes it from the overview — the Chrome profile itself keeps working.`)) {
                    deleteCloudProfile(pid);
                }
            });
        });

        // Vul ook het naam-veld in het add-panel in
        const nameInput = document.getElementById("dashboard-profile-name");
        if (nameInput && myLabel && myLabel !== "This profile") nameInput.value = myLabel;

        updateProfileContextBar();
    });
}

/* ==========================================================================
   MULTI-PROFILE GRID — één card per (profiel × abonnement) in de "All"-weergave
   ========================================================================== */
const PROVIDER_META = {
    claude:  { name: "Claude Pro",      meta: "Anthropic",  icon: "fa-compass-drafting",    cls: "claude", img: "assets/claude-mark.svg" },
    chatgpt: { name: "ChatGPT",         meta: "OpenAI",     icon: "fa-robot",               cls: "chatgpt", img: "assets/openai-mark.svg" },
    antigravity: { name: "Antigravity", meta: "Google AI",  icon: "fa-rocket",              cls: "antigravity", img: "assets/antigravity-mark.svg" },
    gemini:  { name: "Gemini",          meta: "Google AI",  icon: "fa-wand-magic-sparkles", cls: "gemini", img: "assets/gemini-mark.svg" },
    zai:     { name: "Z.Ai",            meta: "GLM",        icon: "fa-brain",               cls: "zai" }
};
const PROVIDER_ORDER = ["claude", "chatgpt", "antigravity", "gemini", "zai"];

/* --------------------------------------------------------------------------
   GEDEELDE DASHBOARD-CONFIG (gesynct via de cloud-bin)
   Eén bron van waarheid voor: welke blokken zichtbaar/verborgen/toegevoegd zijn.
   Lezen = uit state.dashboardConfig; schrijven = optimistisch lokaal + read-modify-write
   naar de bin (behoudt profiles{} en andermans wijzigingen).
   -------------------------------------------------------------------------- */
function ensureDashboardConfig() {
    if (!state.dashboardConfig) state.dashboardConfig = { providersOff: {}, blocks: {}, labels: {} };
    if (!state.dashboardConfig.providersOff) state.dashboardConfig.providersOff = {};
    if (!state.dashboardConfig.blocks) state.dashboardConfig.blocks = {};
    if (!state.dashboardConfig.labels) state.dashboardConfig.labels = {};
    return state.dashboardConfig;
}
function normalizeDashboardConfig(c) {
    c = c || {};
    return { providersOff: c.providersOff || {}, blocks: c.blocks || {}, labels: c.labels || {} };
}
function getBlockLabel(pid, provider) {
    return (ensureDashboardConfig().labels || {})[`${pid}|${provider}`] || null;
}
function setBlockLabel(pid, provider, label) {
    const cfg = ensureDashboardConfig();
    const key = `${pid}|${provider}`;
    if (label && label.trim()) cfg.labels[key] = label.trim();
    else delete cfg.labels[key];
    persistDashboardConfig();
}
function blockOverride(pid, provider) {
    return (ensureDashboardConfig().blocks)[`${pid}|${provider}`] || null;
}
function isBlockHidden(pid, provider) { return blockOverride(pid, provider) === "hidden"; }
function isBlockAdded(pid, provider)  { return blockOverride(pid, provider) === "added"; }
function isProviderOff(provider)      { return !!ensureDashboardConfig().providersOff[provider]; }

// Levert de actieve sync-config voor een schrijf — werkt op extensie én PWA.
function getSyncConfigForWrite(cb) {
    const clientCfg = isSyncClient();
    if (clientCfg) { cb(clientCfg); return; }          // PWA
    DB.get(["lt_sync_config"], (res) => cb(res.lt_sync_config)); // extensie
}

// Schrijf alleen dashboardConfig naar de bin (read-modify-write; raakt profiles niet aan).
let _dashCfgWriteInFlight = false, _dashCfgWriteQueued = false;
function persistDashboardConfig() {
    const cfg = ensureDashboardConfig();
    if (_dashCfgWriteInFlight) { _dashCfgWriteQueued = true; return; }
    _dashCfgWriteInFlight = true;
    getSyncConfigForWrite((config) => {
        if (!config || !config.binId || !config.pairingKey) { _dashCfgWriteInFlight = false; return; }
        if (config.kluis) { _dashCfgWriteInFlight = false; kluisWijzig(cfg); return; }
        const dashCfg = {
            providersOff: cfg.providersOff || {},
            blocks: cfg.blocks || {},
            labels: cfg.labels || {},
            updatedAt: Date.now()
        };
        const done = () => {
            _dashCfgWriteInFlight = false;
            if (_dashCfgWriteQueued) { _dashCfgWriteQueued = false; persistDashboardConfig(); }
        };
        const fail = () => { _dashCfgWriteInFlight = false; };

        // V2 (Firebase): gedeelde config in de meta-node (ETag-RMW) + legacy blob.
        if (cs2IsFirebase(config)) {
            const writes = [ cs2UpdateEnc(config, "meta", (m) => { m.schema = CS2_SCHEMA; m.dashboardConfig = dashCfg; return m; }) ];
            if (CS2_WRITE_LEGACY) writes.push(cs2UpdateEnc(config, "data", (d) => { d.dashboardConfig = dashCfg; return d; }));
            Promise.all(writes).then(done).catch(fail);
            return;
        }

        // Legacy (npoint): enkel-blob RMW.
        const relay = syncRelay(config);
        relay.read(config.binId).then(existing => {
            let cloudDoc = {};
            if (existing && existing.data) {
                try { cloudDoc = JSON.parse(CryptoSync.decrypt(existing.data, config.pairingKey)); } catch (e) {}
            }
            cloudDoc.dashboardConfig = dashCfg;
            const enc = CryptoSync.encrypt(JSON.stringify(cloudDoc), config.pairingKey);
            return relay.write(config.binId, { data: enc });
        }).then(done).catch(fail);
    });
}

function _setBlockOverride(pid, provider, value) {  // value: "hidden" | "added" | null
    const cfg = ensureDashboardConfig();
    const key = `${pid}|${provider}`;
    if (value) cfg.blocks[key] = value; else delete cfg.blocks[key];
    persistDashboardConfig();
}
// Verwijderen uit beeld: een toegevoegd-zonder-data blok haal je gewoon weg,
// anders zetten we het expliciet op "hidden".
function removeBlockFromView(pid, provider) {
    _setBlockOverride(pid, provider, isBlockAdded(pid, provider) ? null : "hidden");
}
function addBlockToView(pid, provider)   { _setBlockOverride(pid, provider, "added"); }
function clearBlockOverride(pid, provider) { _setBlockOverride(pid, provider, null); }
function setProviderOff(provider, off) {
    const cfg = ensureDashboardConfig();
    if (off) cfg.providersOff[provider] = true; else delete cfg.providersOff[provider];
    persistDashboardConfig();
}

// Eenmalige migratie van oude apparaat-lokale voorkeuren → gedeelde config.
function migrateLocalConfigOnce() {
    try {
        if (kluisAlleen() || localStorage.getItem("lt_config_migrated") === "1") return;
        const cfg = ensureDashboardConfig();
        let changed = false;
        const hid = JSON.parse(localStorage.getItem("lt_local_hidden") || "{}");
        const shown = JSON.parse(localStorage.getItem("lt_local_shown") || "{}");
        Object.keys(hid).forEach(k => { if (!cfg.blocks[k]) { cfg.blocks[k] = "hidden"; changed = true; } });
        Object.keys(shown).forEach(k => { if (!cfg.blocks[k]) { cfg.blocks[k] = "added"; changed = true; } });
        localStorage.setItem("lt_config_migrated", "1");
        if (changed) persistDashboardConfig();
    } catch (e) {}
}

// Combineert het eigen profiel + alle cloud-profielen tot één lijst.
function getAllProfilesForGrid() {
    const out = [];
    const cloud = state.cloudProfiles || {};
    const myId = state.myProfileId;
    if (myId) {
        out.push({
            id: myId,
            label: state.myProfileLabel || "This device",
            syncStatus: withMeter(myId, state.syncStatus || {}),
            meters: cloud[myId] && cloud[myId].meters,
            lastSeen: (cloud[myId] && cloud[myId].lastSeen) || Date.now(),
            isMe: true
        });
    }
    Object.keys(cloud).forEach(id => {
        if (id === myId) return;
        out.push({
            id,
            label: cloud[id].label || id,
            syncStatus: cloud[id].syncStatus || {},
            meters: cloud[id].meters,
            lastSeen: cloud[id].lastSeen || 0,
            // Only the "not logged in" error reaches the tile (it gets the Log in button, v0.34.0).
            lastError: loginErrorNeedsLogin(cloud[id].lastError) ? cloud[id].lastError : undefined,
            isMe: false
        });
    });
    return out;
}

// --- Pace-helpers voor de multi-profiel cards (zelfde balken/info als de statische cards) ---
function clampPct(x) { return Math.max(0, Math.min(100, Math.round(x || 0))); }

// Status-blok (Veilig/Let op/Gevaar) — identiek aan updateParallelPace.
function paceStatusHTML(capPct, timePct) {
    let cls = "safe", txt = '<i class="fa-solid fa-circle-check"></i> On Track (Veilig)';
    if (capPct < timePct) {
        const gap = timePct - capPct;
        if (gap <= 15) { cls = "warning"; txt = '<i class="fa-solid fa-circle-exclamation"></i> Let op (Tempo Hoog)'; }
        else { cls = "danger"; txt = '<i class="fa-solid fa-triangle-exclamation"></i> Te Snel (Gevaar)'; }
    }
    return `<div class="parallel-status ${cls} mt-2">${txt}</div>`;
}

// Eén pace-sectie: Remaining Capacity + Remaining Time + reset + status.
// cls bepaalt de providerkleur van de capaciteitsbalk (claude-bg/chatgpt-bg/...).
function paceSectionHTML(title, cls, capPct, timePct, resetLabel) {
    capPct = clampPct(capPct); timePct = clampPct(timePct);
    const capStyle = capPct < 20 ? "background-color:var(--accent-red);"
                   : capPct < 50 ? "background-color:var(--accent-yellow);" : "";
    return `
        <div class="parallel-pace-section mb-3">
            <div class="section-subtitle-small">${title}</div>
            <div class="parallel-bar-row">
                <div class="parallel-bar-label"><span>Remaining Capacity:</span><span class="font-mono pct-val">${capPct}%</span></div>
                <div class="parallel-bar-track"><div class="parallel-bar-fill ${cls}-bg" style="width:${capPct}%;${capStyle}"></div></div>
            </div>
            <div class="parallel-bar-row mt-2">
                <div class="parallel-bar-label"><span>Remaining Time (Resets ${resetLabel}):</span><span class="font-mono pct-val">${timePct}%</span></div>
                <div class="parallel-bar-track time-track"><div class="parallel-bar-fill time-bg" style="width:${timePct}%;"></div></div>
            </div>
            ${paceStatusHTML(capPct, timePct)}
        </div>`;
}

// Claude lopende sessie: relatief "Xh Ym" → timePct t.o.v. window.
// elapsedMs: verstreken tijd (ms) since scrape — trekt af zodat weergave live klopt.
function parseClaudeSessionTime(resetSession, windowMs, elapsedMs = 0, resetSessionAbsoluteTs = null, now = Date.now()) {
    let timePct = 0, timerText = "Fully Free";
    let remainingMs = null;

    // Absolute timestamp beschikbaar (opgeslagen in content.js bij scrape-tijd) → gebruik direct.
    if (resetSessionAbsoluteTs) {
        const adjustedMs = Math.max(0, resetSessionAbsoluteTs - now);
        if (adjustedMs === 0) {
            timerText = "Resetting…";
        } else {
            const h = Math.floor(adjustedMs / 3600000);
            const m = Math.floor((adjustedMs % 3600000) / 60000);
            timerText = h > 0 ? `${h}h ${m}m` : `${m}m`;
        }
        timePct = Math.min(100, (adjustedMs / windowMs) * 100);
        return { timePct, timerText, remainingMs: adjustedMs };
    }

    // Fallback: relatieve string + elapsed-correctie (voor data zonder absolute ts).
    if (resetSession) {
        const rs = resetSession.replace(/^(?:resets?|herstelt)\s+in\s+/i, "").trim();
        const hMatch = rs.match(/(\d+)\s*(?:hr|h|uur|u)/i);
        const mMatch = rs.match(/(\d+)\s*(?:min|m)/i);
        let totalMs = 0;
        if (hMatch) totalMs += parseInt(hMatch[1]) * 3600000;
        if (mMatch) totalMs += parseInt(mMatch[1]) * 60000;
        if (totalMs > 0) {
            const adjustedMs = Math.max(0, totalMs - elapsedMs);
            remainingMs = adjustedMs;
            if (adjustedMs === 0) {
                timerText = "Resetting…";
            } else {
                const h = Math.floor(adjustedMs / 3600000);
                const m = Math.floor((adjustedMs % 3600000) / 60000);
                timerText = h > 0 ? `${h}h ${m}m` : `${m}m`;
            }
            timePct = Math.min(100, (adjustedMs / windowMs) * 100);
        } else {
            timerText = rs || timerText;
        }
    }
    return { timePct, timerText, remainingMs };
}

// Claude weekly: dagnaam / tomorrow / today / relatief "6d 17u" (EN+NL).
function parseClaudeWeeklyTime(resetWeekly, now, resetWeeklyAbsoluteTs = null) {
    let timePct = 0, timerText = "Tuesday 06:00";
    let remainingMs = null;
    const weekMs = 7 * 24 * 60 * 60 * 1000;

    // Exacte tijdstempel uit Claude's eigen API → geen tekstparsing, geen tijdzone-gokwerk.
    if (resetWeeklyAbsoluteTs) {
        const diffMs = Math.max(0, resetWeeklyAbsoluteTs - now);
        return {
            remainingMs: diffMs,
            timePct: Math.min(100, (diffMs / weekMs) * 100),
            timerText: diffMs === 0 ? "Resetting…" : formatWeeklyTimeMs(diffMs)
        };
    }

    if (!resetWeekly) return { timePct, timerText, remainingMs };
    const dayMatch = resetWeekly.match(/(mon|tue|wed|thu|fri|sat|sun|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\s+(\d{1,2}:\d{2}\s*(?:am|pm)?)/i);
    const tomorrowMatch = resetWeekly.match(/(?:tomorrow|morgen)\s+(?:at|om)?\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i);
    const todayMatch = resetWeekly.match(/(?:today|vandaag)\s+(?:at|om)?\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i);
    if (dayMatch) {
        const resetMs = getNextWeeklyResetMs(dayMatch[1], dayMatch[2]);
        const diffMs = resetMs - now;
        remainingMs = Math.max(0, diffMs);
        if (diffMs > 0) { timePct = (diffMs / weekMs) * 100; timerText = formatWeeklyTimeMs(diffMs); }
    } else if (tomorrowMatch || todayMatch) {
        const mt = tomorrowMatch || todayMatch;
        let h = parseInt(mt[1]), m = parseInt(mt[2]);
        const ampm = (mt[3] || "").toUpperCase();
        if (ampm === "PM" && h < 12) h += 12;
        if (ampm === "AM" && h === 12) h = 0;
        const d = new Date(now);
        if (tomorrowMatch) d.setDate(d.getDate() + 1);
        d.setHours(h, m, 0, 0);
        const diffMs = d.getTime() - now;
        remainingMs = Math.max(0, diffMs);
        if (diffMs > 0) { timePct = (diffMs / weekMs) * 100; timerText = formatWeeklyTimeMs(diffMs); }
    } else {
        timerText = resetWeekly
            .replace(/^(?:resets?\s+in|herstelt\s+(?:over|in))\s+/i, "")
            .replace(/^(?:resets?|herstelt)\s+/i, "").replace(/^(?:over|in)\s+/i, "").trim();
        const tm = timerText.match(/(?:(\d+)\s*d(?:ag(?:en)?|ay)?s?)?\s*(?:(\d+)\s*(?:h(?:r|r?s|ours?)?|u(?:ur|ren?)?))?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?\s*(?:(\d+)\s*s(?:ec(?:onds?)?)?)?/i);
        if (tm && (tm[1] || tm[2] || tm[3] || tm[4])) {
            const diffMs = ((parseInt(tm[1] || 0) * 86400) + (parseInt(tm[2] || 0) * 3600) + (parseInt(tm[3] || 0) * 60) + parseInt(tm[4] || 0)) * 1000;
            remainingMs = Math.max(0, diffMs);
            if (diffMs > 0) { timePct = (diffMs / weekMs) * 100; timerText = formatWeeklyTimeMs(diffMs); }
        }
    }
    return { timePct, timerText, remainingMs };
}

// ChatGPT 5h: "Reset 13:54" → tijd tot doel (vandaag/morgen).
function parseChatgpt5hTime(reset5h, now) {
    let timePct = 0, timerText = "Active";
    let remainingMs = null;
    if (!reset5h) return { timePct, timerText, remainingMs };
    const match = reset5h.match(/(\d{1,2})[:.](\d{2})\s*(am|pm)?/i);
    if (!match) { return { timePct, timerText: reset5h, remainingMs }; }
    let hours = parseInt(match[1]);
    const mins = parseInt(match[2]);
    const ampm = (match[3] || "").toLowerCase();
    if (ampm === "pm" && hours !== 12) hours += 12;
    if (ampm === "am" && hours === 12) hours = 0;
    const target = new Date(now);
    target.setHours(hours, mins, 0, 0);
    let diffMs = target.getTime() - now;
    if (diffMs < -30 * 60 * 1000) { target.setDate(target.getDate() + 1); diffMs = target.getTime() - now; }
    remainingMs = Math.max(0, diffMs);
    if (diffMs > 0) { timePct = Math.min(100, (diffMs / (5 * 60 * 60 * 1000)) * 100); timerText = formatTimeMs(diffMs); }
    return { timePct, timerText, remainingMs };
}

// ChatGPT: exacte tijdstippen uit de API (sinds 0.27.12) gaan voor; de tekst is het vangnet
// voor oudere metingen. Zelfde weergave als Claude ("3h 9m", "1d 17u").
function chatgpt5hTime(sync, now) {
    if (sync && sync.reset5hAbsoluteTs) return parseClaudeSessionTime("", 5 * 60 * 60 * 1000, 0, sync.reset5hAbsoluteTs, now);
    return parseChatgpt5hTime(sync && sync.reset5h, now);
}
function chatgptWeeklyTime(sync, now) {
    if (sync && sync.resetWeeklyAbsoluteTs) return parseClaudeWeeklyTime("", now, sync.resetWeeklyAbsoluteTs);
    return parseDateResetTime(sync && sync.resetWeekly, now, 7 * 24 * 60 * 60 * 1000);
}

function chatgptMonthlyTime(sync, now) {
    const monthMs = 31 * 24 * 60 * 60 * 1000;
    if (!Number.isFinite(sync.resetMonthlyAbsoluteTs)) {
        return parseDateResetTime(sync.resetMonthly, now, monthMs);
    }
    const diffMs = Math.max(0, sync.resetMonthlyAbsoluteTs - now);
    return {
        remainingMs: diffMs,
        timePct: Math.min(100, (diffMs / monthMs) * 100),
        timerText: diffMs === 0 ? "Resetting…" : formatWeeklyTimeMs(diffMs)
    };
}

// Datum-gebaseerde reset ("1 jul 2026 23:24") → timePct t.o.v. windowMs (week of maand).
function parseDateResetTime(resetStr, now, windowMs) {
    let remainingMs = null;
    let timePct = 0, timerText = (resetStr || "").replace(/^(?:resets?|herstelt)\s*/i, "").trim() || "—";
    if (!resetStr) return { timePct, timerText, remainingMs };
    const months = { jan: 0, feb: 1, mar: 2, mrt: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11 };

    let day, monthName, year, hours = 0, mins = 0, ampm = "";

    // Formaat A: dag-eerst "12 Jun 2026 13:49" of "12 jun 2026 om 13:49"
    const mA = resetStr.match(/(\d{1,2})\s*([a-z]+)\.?\s*(\d{4})?(?:[\s,]+(?:om|at|op|on)?[\s,]*(\d{1,2})[:.](\d{2})\s*(am|pm)?)?/i);
    // Formaat B: maand-eerst "Jun 12, 2026 3:49 PM" (US-formaat)
    const mB = resetStr.match(/([a-z]+)\s+(\d{1,2}),?\s*(\d{4})?[\s,]+(\d{1,2})[:.](\d{2})\s*(am|pm)?/i);

    if (mB && months[(mB[1] || "").toLowerCase().substring(0, 3)] !== undefined) {
        monthName = (mB[1] || "").toLowerCase().substring(0, 3);
        day = parseInt(mB[2]);
        year = mB[3] ? parseInt(mB[3]) : new Date(now).getFullYear();
        hours = parseInt(mB[4]); mins = parseInt(mB[5]);
        ampm = (mB[6] || "").toLowerCase();
    } else if (mA) {
        day = parseInt(mA[1]);
        monthName = (mA[2] || "").toLowerCase().substring(0, 3);
        year = mA[3] ? parseInt(mA[3]) : new Date(now).getFullYear();
        hours = mA[4] ? parseInt(mA[4]) : 0; mins = mA[5] ? parseInt(mA[5]) : 0;
        ampm = (mA[6] || "").toLowerCase();
    }

    if (day && monthName && months[monthName] !== undefined) {
        if (ampm === "pm" && hours !== 12) hours += 12;
        if (ampm === "am" && hours === 12) hours = 0;
        const target = new Date(year, months[monthName], day, hours, mins, 0, 0);
        const diffMs = target.getTime() - now;
        remainingMs = Math.max(0, diffMs);
        if (diffMs > 0) { timePct = Math.min(100, (diffMs / windowMs) * 100); timerText = formatWeeklyTimeMs(diffMs); }
    }
    return { timePct, timerText, remainingMs };
}

// Active pool toggle per Antigravity tile ("gemini" | "3p"), kept in memory across re-renders.
const _agSelectedPool = Object.create(null);
document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest("[data-ag-pool]");
    if (!btn) return;
    const pid = btn.getAttribute("data-ag-pid");
    const pool = btn.getAttribute("data-ag-pool");
    if (!pid || (pool !== "gemini" && pool !== "3p")) return;
    _agSelectedPool[pid] = pool;
    renderMultiProfileCards();
    renderDashboardProgress();
});

// Berekent alle pace-secties voor een (provider × snapshot).
// monthlySync = de losse maandelijkse limiet (intern syncStatus.codex), alleen voor chatgpt.
function computeProviderPace(provider, sync, now, monthlySync, agPool = "gemini") {
    const sections = [];
    function addWindow(period, title, capPct, clock) {
        const timer = `<span class="font-mono">${escapeHtmlSafe(clock.timerText)}</span>`;
        sections.push({
            period, title, capPct, timePct: clock.timePct, remainingMs: clock.remainingMs,
            resetLabel: period === "month" ? timer : `in ${timer}`
        });
    }
    sync = sync || {};
    if (provider === "claude") {
        const windowMs  = (state.userSettings.claude.windowHours || 5) * 3600000;
        const elapsed   = sync.lastSynced ? Math.max(0, now - sync.lastSynced) : 0;
        const s = parseClaudeSessionTime(sync.resetSession, windowMs, elapsed, sync.resetSessionAbsoluteTs || null, now);
        const w = parseClaudeWeeklyTime(sync.resetWeekly, now, sync.resetWeeklyAbsoluteTs || null);
        addWindow("session", "Current Session (Pace)", sync.pctRemaining, s);
        addWindow("week", "Weekly Limit (Pace)", sync.pctRemainingWeekly, w);
    } else if (provider === "chatgpt") {
        // Betaald account: 5h + weekly. Gratis/personal: maandelijks. Toon wat aanwezig is.
        if (sync.pctRemaining5h !== undefined && sync.pctRemaining5h !== null) {
            const five = chatgpt5hTime(sync, now);
            addWindow("session", "5 Hour Limit (Pace)", sync.pctRemaining5h, five);
        }
        if (sync.pctRemainingWeekly !== undefined && sync.pctRemainingWeekly !== null) {
            const wk = chatgptWeeklyTime(sync, now);
            addWindow("week", "Weekly Limit (Pace)", sync.pctRemainingWeekly, wk);
        }
        if (monthlySync && monthlySync.pctRemainingMonthly !== undefined && monthlySync.pctRemainingMonthly !== null) {
            const mo = chatgptMonthlyTime(monthlySync, now);
            addWindow("month", "Monthly Limit (Pace)", monthlySync.pctRemainingMonthly, mo);
        }
    } else if (provider === "antigravity") {
        const src = (agPool === "3p" && sync.thirdParty) ? sync.thirdParty : sync;
        if (src.pctRemaining5h !== undefined && src.pctRemaining5h !== null) {
            const five = (src.reset5hAbsoluteTs || src.reset5h)
                ? chatgpt5hTime(src, now)
                : { timePct: 0, timerText: "Fully Free", remainingMs: null };
            addWindow("session", "5 Hour Limit (Pace)", src.pctRemaining5h, five);
        }
        if (src.pctRemainingWeekly !== undefined && src.pctRemainingWeekly !== null) {
            const wk = (src.resetWeeklyAbsoluteTs || src.resetWeekly)
                ? chatgptWeeklyTime(src, now)
                : { timePct: 0, timerText: "Fully Free", remainingMs: null };
            addWindow("week", "Weekly Limit (Pace)", src.pctRemainingWeekly, wk);
        }
    } else if (provider === "gemini") {
        if (sync.pctRemaining5h !== undefined && sync.pctRemaining5h !== null) {
            const five = chatgpt5hTime(sync, now);
            addWindow("session", "5 Hour Limit (Pace)", sync.pctRemaining5h, five);
        }
        if (sync.pctRemainingWeekly !== undefined && sync.pctRemainingWeekly !== null) {
            const wk = chatgptWeeklyTime(sync, now);
            addWindow("week", "Weekly Limit (Pace)", sync.pctRemainingWeekly, wk);
        }
        if (!sections.length && sync.limitReached) {
            sections.push({ period: "usage", title: "Usage (Pace)", capPct: 0, timePct: 0, resetLabel: "limit reached" });
        }
    } else if (provider === "zai") {
        const timeLeftMs = sync.reset5hAt ? Math.max(0, sync.reset5hAt - now) : 0;
        sections.push({
            period: "session", remainingMs: sync.reset5hAt ? timeLeftMs : null,
            title: "5 Hour Limit (Pace)",
            capPct: sync.pctRemaining5h ?? sync.pctRemaining,
            timePct: sync.reset5hAt ? Math.min(100, (timeLeftMs / (5 * 60 * 60 * 1000)) * 100) : 0,
            resetLabel: sync.reset5hAt ? `in <span class="font-mono">${escapeHtmlSafe(formatTimeMs(timeLeftMs))}</span>` : "-"
        });
    }
    return sections;
}

// Small week donut (used) with its own reset line, bottom right of the tile ring.
function weekDonutHTML(cls, sec) {
    if (!sec) return "";
    const used = 100 - Math.max(0, Math.min(100, Number(sec.capPct) || 0));
    const time = Math.max(0, Math.min(100, Number(sec.timePct) || 0));
    const r = 40, c = 2 * Math.PI * r, rt = 32, ct = 2 * Math.PI * rt;
    const timer = time > 0
        ? `<circle class="progress-ring__timer" r="${rt}" cx="46" cy="46" style="stroke-dasharray:${ct} ${ct}; stroke-dashoffset:${ct - ((100 - time) / 100) * ct};"/>`
        : "";
    return `<div class="week-donut" title="Week: ${Math.round(used)}% used">
        <svg class="progress-ring" width="92" height="92" viewBox="0 0 92 92">
            <circle cx="46" cy="46" r="${r}" style="fill:var(--surface-solid, #10142a);stroke:rgba(var(--fg-rgb), 0.07)" stroke-width="8"/>
            ${timer}
            <circle class="progress-ring__circle ${cls}-stroke week-donut__arc" cx="46" cy="46" r="${r}" stroke-width="8" fill="none"
                style="stroke-dasharray:${c} ${c}; stroke-dashoffset:${c - (used / 100) * c};"/>
        </svg>
        <div class="week-donut__val"><span>${Math.round(used)}%</span><small>week</small></div>
    </div>`;
}

// Bouwtéén card per (profiel × provider) — mét de volledige pace-balken.
function buildSnapshotCard(provider, profile) {
    const meta = PROVIDER_META[provider];
    if (!meta) return "";
    const allSync = profile.syncStatus || {};
    let sync = allSync[provider];
    // ChatGPT: de maandlimiet (intern syncStatus.codex) hoort bij dit account
    const monthlySync = (provider === "chatgpt") ? allSync.codex : null;
    // Geen vroege return meer: de aanroeper bepaalt of de card getoond wordt
    // (data aanwezig óf expliciet toegevoegd). Zonder data tonen we een leeg blok.
    sync = sync || {};
    const now = Date.now();
    const fmtPct = v => (v === undefined || v === null) ? "—" : `${Math.round(v)}%`;

    // Antigravity: optional segmented toggle between Gemini Models and Claude & GPT Models.
    const agHas3p = provider === "antigravity" && !!(sync.thirdParty && (sync.thirdParty.pctRemaining5h != null || sync.thirdParty.pctRemainingWeekly != null));
    const agPool = (agHas3p && _agSelectedPool[profile.id] === "3p") ? "3p" : "gemini";
    const agSrc = agPool === "3p" ? sync.thirdParty : sync;

    // Primair percentage (ring) per provider
    let pct;
    if (provider === "claude")  pct = sync.pctRemaining;
    else if (provider === "chatgpt") pct = (sync.pctRemaining5h !== undefined && sync.pctRemaining5h !== null) ? sync.pctRemaining5h : (monthlySync ? monthlySync.pctRemainingMonthly : sync.pctRemaining);
    else if (provider === "antigravity") pct = (agSrc.pctRemaining5h !== undefined && agSrc.pctRemaining5h !== null) ? agSrc.pctRemaining5h : agSrc.pctRemaining;
    else if (provider === "gemini")  pct = (sync.pctRemaining5h !== undefined && sync.pctRemaining5h !== null) ? sync.pctRemaining5h : (sync.pctRemaining !== undefined && sync.pctRemaining !== null ? sync.pctRemaining : (sync.limitReached ? 0 : null));
    else if (provider === "zai")     pct = sync.pctRemaining5h ?? sync.pctRemaining;

    // Only a week limit (no 5h, no month): the big ring shows the week, no extra donut.
    const paceSections = computeProviderPace(provider, sync, now, monthlySync, agPool);
    const hasVal = s => !!s && s.capPct !== undefined && s.capPct !== null;
    const fiveSec = paceSections.find(s => s.period === "session" && hasVal(s));
    const weekSec = paceSections.find(s => s.period === "week" && hasVal(s));
    const monthSec = paceSections.find(s => s.period === "month" && hasVal(s));
    const weekOnly = !fiveSec && !monthSec && !!weekSec;
    if (weekOnly) pct = weekSec.capPct;
    const pctNum = (pct === undefined || pct === null) ? 100 : Math.max(0, Math.min(100, pct));
    // The ring and centre show what is used; the pace bars below keep "remaining".
    const usedNum = 100 - pctNum;
    const r = 60, circ = 2 * Math.PI * r;
    const offset = circ - (usedNum / 100) * circ;
    const byMeter     = !!meterMark(profile, provider);
    const onlineSt    = profileOnlineStatus(profile.lastSeen);
    const lastSynced  = sync.lastSynced ? formatTimeAgo(sync.lastSynced) : "—";
    const customLabel = getBlockLabel(profile.id, provider);
    const displayLabel = customLabel || profile.label || "";
    const subLineText = sync.account || sync.plan || "";
    const accountLine = subLineText
        ? `<span class="card-account-sub">${escapeHtmlSafe(subLineText)}</span>`
        : "";
    const errorInfo = profile.lastError && profile.lastError.provider === provider
        ? `<div class="sync-status-indicator mb-2" style="color:var(--accent-red);"><i class="fa-solid fa-triangle-exclamation"></i> <span>${escapeHtmlSafe(profile.lastError.message)}</span>${loginButtonsHTML(profile)}</div>`
        : "";

    const sectionsHTML = paceSections
        .map(s => paceSectionHTML(s.title, meta.cls, s.capPct, s.timePct, s.resetLabel))
        .join("");
    const agSwitchHTML = agHas3p ? `<div class="ag-pool-switch">
            <button type="button" class="ag-pool-btn${agPool === "gemini" ? " active" : ""}" data-ag-pid="${escapeHtmlSafe(profile.id)}" data-ag-pool="gemini">Gemini <span class="ag-pool-pct">${clampPct(sync.pctRemaining5h ?? sync.pctRemaining ?? 100)}%</span></button>
            <button type="button" class="ag-pool-btn${agPool === "3p" ? " active" : ""}" data-ag-pid="${escapeHtmlSafe(profile.id)}" data-ag-pool="3p">Claude &amp; GPT <span class="ag-pool-pct">${clampPct(sync.thirdParty.pctRemaining5h ?? sync.thirdParty.pctRemainingWeekly ?? 100)}%</span></button>
        </div>` : "";
    // Timer ring = time left in the window the ring shows.
    const ringSec = weekOnly ? weekSec : (paceSections.find(s => s.capPct === pct) || paceSections[0]);
    const timeNum = ringSec ? Math.max(0, Math.min(100, Number(ringSec.timePct) || 0)) : 0;
    const rt = 50, circT = 2 * Math.PI * rt;
    const timerHTML = timeNum > 0
        ? `<circle class="progress-ring__timer" r="${rt}" cx="65" cy="65" style="stroke-dasharray:${circT} ${circT}; stroke-dashoffset:${circT - ((100 - timeNum) / 100) * circT};"/>`
        : "";
    const ringIs5h = ringSec?.period === "session";
    const weekHTML = weekOnly ? "" : weekDonutHTML(meta.cls, weekSec);
    const meterCredits = byMeter && provider === "chatgpt" ? resetCreditsHTML(profile.id, sync.resetCredits, now) : "";

    return `
    <div class="glass-panel provider-card ${meta.cls}-card mp-card" data-tile-key="${escapeHtmlSafe(tileKey(profile.id, provider))}">
        <button class="mp-hide" data-mp-pid="${escapeHtmlSafe(profile.id)}" data-mp-provider="${provider}" title="Remove this block from your dashboard">
            <i class="fa-solid fa-xmark"></i>
        </button>
        <div class="provider-header">
            <div class="provider-title">
                <div class="brand-icon-wrapper ${meta.cls}">${meta.img ? `<img src="${meta.img}" class="brand-mark" alt="">` : `<i class="fa-solid ${meta.icon}"></i>`}</div>
                <div>
                    <h3>${meta.name}</h3>
                    <span class="provider-meta">
                        <span class="card-label-display">${escapeHtmlSafe(displayLabel)}${profile.isMe ? " <i class='fa-solid fa-desktop' style='opacity:0.6;font-size:0.7rem;'></i>" : ""}</span>
                        <button class="card-label-edit-btn" data-mp-pid="${escapeHtmlSafe(profile.id)}" data-mp-provider="${provider}" title="Label aanpassen"><i class="fa-solid fa-pen-to-square"></i></button>
                    </span>
                    ${accountLine}
                </div>
            </div>
            ${byMeter ? "" : `<span class="badge badge-${meta.cls}">Scraped</span>`}
        </div>
        ${agSwitchHTML}
        <div class="progress-visualization">
            <div class="progress-ring-container" style="width:130px;height:130px;">
                <svg class="progress-ring" width="130" height="130">
                    ${timerHTML}
                    <circle class="progress-ring__circle-bg" style="stroke:rgba(var(--fg-rgb), 0.04)" stroke-width="11" fill="transparent" r="${r}" cx="65" cy="65"/>
                    <circle class="progress-ring__circle ${meta.cls}-stroke" stroke-width="11" fill="transparent" r="${r}" cx="65" cy="65"
                        style="stroke-dasharray:${circ} ${circ}; stroke-dashoffset:${offset};"/>
                </svg>
                <div class="progress-value">
                    <span class="pct" style="font-size:1.6rem;">${(pct === undefined || pct === null) ? "—" : `${Math.round(usedNum)}%`}</span>
                    <span class="lbl">Used${ringIs5h ? " · 5h" : (weekOnly ? " · week" : "")}</span>
                </div>
                ${weekHTML}
            </div>
        </div>
        <div class="card-stats">
            ${byMeter ? `${meterNoteHTML(profile, provider, sync, now)}${meterCredits ? `<div class="sync-status-indicator mb-2">${meterCredits}</div>` : ""}` : `<div class="sync-status-indicator mb-2"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${onlineSt.color};margin-right:5px;flex-shrink:0;"></span><span>${profile.isMe ? "Tab sync" : "Last seen"}: ${lastSynced}</span>${provider === "chatgpt" ? resetCreditsHTML(profile.id, sync.resetCredits, now) : ""}</div>`}
            ${errorInfo}
            ${inlogTegelRegel(profile.id, provider)}
            ${sectionsHTML}
        </div>
    </div>`;
}

/* ======================================================================
   LOG IN-KNOP (v0.34.0)
   Een tegel met "No data received — check if logged in" krijgt een knop. Klik zet een
   verzoek in meta.loginRequests[pid] (versleuteld); usage-api op de agents-pc ziet dat via
   zijn stream, start de inloglink van die meet-Chrome en zet de link in meta.loginLinks[pid].
   Dan wordt de knop "Open login" (+ kopieer). De link werkt alleen op apparaten in het tailnet.
   ====================================================================== */
// The only addresses a login link may have: the agents pc itself, as usage-inloglink makes them (tailnet, or Funnel on 8443).
const LOGIN_URL_RE = /^(http:\/\/agents-controller\.tail00aec2\.ts\.net:(879\d|8[89]\d\d)\/[0-9a-f]{48}|https:\/\/agents-controller\.tail00aec2\.ts\.net:8443\/[0-9a-f]{64})$/;
const isLoginUrl = url => typeof url === "string" && LOGIN_URL_RE.test(url);
const LOGIN_REQUEST_MAX_MS = 5 * 60000;   // zoals usage-api: een oud verzoek telt niet meer

function loginErrorNeedsLogin(err) {
    return !!(err && /check if logged in/i.test(err.message || ""));
}

// Pure: wat de knop toont. Testbaar zonder DOM.
function loginButtonState(pid, now, requests, links) {
    const link = (links || {})[pid], req = (requests || {})[pid];
    if (link && isLoginUrl(link.url) && link.until > now) return { kind: "ready", url: link.url };
    if (req && now - req.at < LOGIN_REQUEST_MAX_MS && !(link && link.at >= req.at)) return { kind: "pending" };
    if (link && link.error && now - link.at < LOGIN_REQUEST_MAX_MS) return { kind: "failed", error: link.error };
    return { kind: "idle" };
}

function loginButtonsHTML(profile) {
    if (!state.chromeInlog || !loginErrorNeedsLogin(profile.lastError) || !isSyncClient()) return "";
    const st = loginButtonState(profile.id, Date.now(), state.loginRequests, state.loginLinks);
    const pid = escapeHtmlSafe(profile.id);
    if (st.kind === "pending") return `<button type="button" class="login-btn" disabled><i class="fa-solid fa-spinner fa-spin"></i> Requesting…</button>`;
    if (st.kind === "ready") return `<button type="button" class="login-btn" data-login-pid="${pid}" data-login-act="open"><i class="fa-solid fa-arrow-up-right-from-square"></i> Open login</button>`
        + `<button type="button" class="login-btn" data-login-pid="${pid}" data-login-act="copy" title="Copy link"><i class="fa-regular fa-copy"></i></button>`;
    const label = st.kind === "failed" ? "Retry login" : "Log in";
    const title = st.kind === "failed" ? ` title="${escapeHtmlSafe(st.error)}"` : "";
    return `<button type="button" class="login-btn" data-login-pid="${pid}" data-login-act="request"${title}><i class="fa-solid fa-right-to-bracket"></i> ${label}</button>`;
}

function requestLoginLink(pid) {
    const cfg = isSyncClient();
    if (!cfg || !cs2IsFirebase(cfg)) return;
    const at = Date.now();
    state.loginRequests = { ...state.loginRequests, [pid]: { at } };
    updateUI();
    cs2UpdateEnc(cfg, "meta", (m) => {
        m.schema = CS2_SCHEMA;
        m.loginRequests = { ...(m.loginRequests || {}), [pid]: { at } };
        return m;
    }).catch(() => {
        delete state.loginRequests[pid];
        updateUI();
        showToast(`<i class="fa-solid fa-triangle-exclamation" style="color: var(--accent-red);"></i> Login request failed.`);
    });
}

// Eén gedelegeerde handler: overleeft het hertekenen van de kaarten.
document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest("[data-login-act]");
    if (!btn) return;
    const pid = btn.getAttribute("data-login-pid"), act = btn.getAttribute("data-login-act");
    const link = (state.loginLinks || {})[pid];
    if (act === "request") requestLoginLink(pid);
    else if (link && isLoginUrl(link.url) && link.until > Date.now()) {
        if (act === "open") window.open(link.url, "_blank", "noopener");
        else navigator.clipboard.writeText(link.url).then(() => showToast(`<i class="fa-solid fa-copy"></i> Login link copied.`)).catch(() => {});
    }
});

/* ======================================================================
   ADD MEASURING PROFILE (v0.35.0)
   Knop in de profielenzijbalk: naam invullen, de agents-pc maakt een eigen meet-Chrome en geeft
   een inloglink terug. Zelfde route als de Log in-knop: versleuteld verzoek in
   meta.addRequests[id] = { name, at }, antwoord in meta.addResults[id] (usage-api luistert op
   zijn ene stream; geen timer). De link is een tailnet-link; alleen een profiel dat Rob bewust op
   extern zet, krijgt een tijdelijke publieke link (Tailscale Funnel).
   ====================================================================== */
const ADD_NAME_RE = /^[a-z][a-z0-9-]{1,23}$/;
const ADD_ERROR_SHOW_MS = 10 * 60000;
let addMeasuringSig = null;

// Pure: wat het paneel toont. Testbaar zonder DOM.
function addMeasuringState(now, requests, results) {
    const open = Object.values(requests || {}).some(r => r && now - r.at < LOGIN_REQUEST_MAX_MS);
    if (open) return { kind: "pending" };
    const res = Object.values(results || {}).filter(Boolean).sort((a, b) => b.at - a.at)[0];
    if (res && isLoginUrl(res.url) && res.until > now) return { kind: "ready", url: res.url, name: res.name, pub: !!res.public };
    if (res && res.error && now - res.at < ADD_ERROR_SHOW_MS) return { kind: "failed", error: res.error };
    return { kind: "idle" };
}

function addMeasuringHTML(st) {
    if (st.kind === "pending") return `<span class="add-measuring-note"><i class="fa-solid fa-spinner fa-spin"></i> Adding… up to a minute</span>`;
    if (st.kind === "ready") return `<span class="add-measuring-note">${escapeHtmlSafe(st.name)}${st.pub ? " · public link" : ""}</span>`
        + `<button type="button" class="login-btn" data-add-act="open"><i class="fa-solid fa-arrow-up-right-from-square"></i> Open login</button>`
        + `<button type="button" class="login-btn" data-add-act="copy" title="Copy link"><i class="fa-regular fa-copy"></i></button>`
        + `<button type="button" class="login-btn" data-add-act="another" title="Add another">+</button>`;
    const err = st.kind === "failed" ? `<span class="add-measuring-note add-measuring-error">${escapeHtmlSafe(st.error)}</span>` : "";
    return `<input type="text" id="add-measuring-name" class="add-measuring-input" placeholder="name, e.g. anna" maxlength="24" autocomplete="off" autocapitalize="none" spellcheck="false">`
        + `<button type="button" class="login-btn" data-add-act="submit">Add</button>${err}`;
}

function renderAddMeasuring() {
    const btn = document.getElementById("btn-open-add-measuring"), panel = document.getElementById("add-measuring-panel");
    if (!btn || !panel) return;
    const cfg = isSyncClient();
    const aan = state.chromeInlog && cfg && cs2IsFirebase(cfg);
    btn.style.display = aan ? "" : "none";
    if (!aan) { panel.style.display = "none"; addMeasuringSig = null; return; }
    const st = addMeasuringState(Date.now(), state.addRequests, state.addResults);
    const sig = st.kind + "|" + (st.url || "") + "|" + (st.error || "");
    if (sig === addMeasuringSig) return;                // keeps what is being typed
    addMeasuringSig = sig;
    panel.innerHTML = addMeasuringHTML(st);
    if (st.kind !== "idle") panel.style.display = "flex";
}

function requestAddMeasuring(raw) {
    const cfg = isSyncClient();
    if (!cfg || !cs2IsFirebase(cfg)) return;
    const name = String(raw || "").trim().toLowerCase().replace(/\s+/g, "-");
    if (!ADD_NAME_RE.test(name)) {
        showToast(`<i class="fa-solid fa-triangle-exclamation" style="color: var(--accent-red);"></i> Name: 2–24 letters, digits or -, starting with a letter.`);
        return;
    }
    const at = Date.now(), id = "add-" + at.toString(36) + Math.random().toString(36).slice(2, 6);
    state.addRequests = { ...state.addRequests, [id]: { name, at } };
    updateUI();
    cs2UpdateEnc(cfg, "meta", (m) => {
        m.schema = CS2_SCHEMA;
        m.addRequests = { ...(m.addRequests || {}), [id]: { name, at } };
        return m;
    }).catch(() => {
        delete state.addRequests[id];
        updateUI();
        showToast(`<i class="fa-solid fa-triangle-exclamation" style="color: var(--accent-red);"></i> Request failed.`);
    });
}

document.addEventListener("click", (e) => {
    const open = e.target.closest && e.target.closest("#btn-open-add-measuring");
    if (open) {
        const panel = document.getElementById("add-measuring-panel");
        panel.style.display = panel.style.display === "none" ? "flex" : "none";
        const input = document.getElementById("add-measuring-name");
        if (input && panel.style.display !== "none") input.focus();
        return;
    }
    const btn = e.target.closest && e.target.closest("[data-add-act]");
    if (!btn) return;
    const act = btn.getAttribute("data-add-act");
    const st = addMeasuringState(Date.now(), state.addRequests, state.addResults);
    if (act === "submit") requestAddMeasuring((document.getElementById("add-measuring-name") || {}).value);
    else if (act === "another") { state.addResults = {}; addMeasuringSig = null; renderAddMeasuring(); }
    else if (st.kind === "ready" && act === "open") window.open(st.url, "_blank", "noopener");
    else if (st.kind === "ready" && act === "copy") navigator.clipboard.writeText(st.url).then(() => showToast(`<i class="fa-solid fa-copy"></i> Login link copied.`)).catch(() => {});
});
document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target && e.target.id === "add-measuring-name") requestAddMeasuring(e.target.value);
});

// Eenvoudige HTML-escape voor labels/resetteksten.
function escapeHtmlSafe(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ======================================================================
   CHATGPT-RESETS (v0.28.0)
   Knop "3 resets" naast "Last seen"; klikken toont per reset de vervaldatum.
   Data: syncStatus.chatgpt.resetCredits = { count, items: [{ title, expiresAt }] | null, checkedAt }.
   Alleen tonen, nooit een reset gebruiken (dat doet de gebruiker in Codex/ChatGPT).
   ====================================================================== */
let openResetPopoverPid = null;

function resetCreditsHTML(pid, rc, now) {
    if (!rc || !(rc.count > 0)) return "";
    const fmt = ts => new Date(ts).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const items = Array.isArray(rc.items) ? rc.items : [];
    const soon = items.some(it => it.expiresAt && it.expiresAt - now < 3 * 86400000);
    const rows = items.length
        ? items.map(it => {
            const days = it.expiresAt ? Math.max(0, Math.ceil((it.expiresAt - now) / 86400000)) : null;
            const when = it.expiresAt
                ? `Expires ${escapeHtmlSafe(fmt(it.expiresAt))} <span class="rc-days">(${days === 0 ? "today" : days + "d"})</span>`
                : "No expiry date";
            return `<li><span class="rc-name">${escapeHtmlSafe(it.title || "Full reset")}</span><span class="rc-when">${when}</span></li>`;
        }).join("")
        : `<li><span class="rc-name">Expiry dates not loaded yet</span><span class="rc-when">press refresh</span></li>`;
    const label = escapeHtmlSafe(rc.count) + " reset" + (rc.count === 1 ? "" : "s");
    return `<button type="button" class="reset-credits-btn${soon ? " soon" : ""}" data-rc-pid="${escapeHtmlSafe(pid)}" title="Show when these limit resets expire"><i class="fa-solid fa-rotate-left"></i> ${label}</button>
        <div class="reset-credits-pop" data-rc-pop="${escapeHtmlSafe(pid)}" hidden>
            <div class="rc-title">ChatGPT limit resets</div>
            <ul>${rows}</ul>
            <div class="rc-note">Use them in Codex or ChatGPT. Checked ${escapeHtmlSafe(rc.checkedAt ? formatTimeAgo(rc.checkedAt) : "—")}.</div>
        </div>`;
}

function setResetPopover(pid) {
    openResetPopoverPid = pid;
    document.querySelectorAll(".reset-credits-pop").forEach(p => { p.hidden = p.getAttribute("data-rc-pop") !== pid; });
}

// Een herteken (nieuwe meting) vervangt de kaart; houd een open lijst open.
function restoreOpenResetPopover() {
    if (openResetPopoverPid) setResetPopover(openResetPopoverPid);
}

// Eén gedelegeerde handler: overleeft het hertekenen van de kaarten.
document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest(".reset-credits-btn");
    if (btn) {
        e.stopPropagation();
        const pid = btn.getAttribute("data-rc-pid");
        setResetPopover(openResetPopoverPid === pid ? null : pid);
        return;
    }
    if (openResetPopoverPid && !(e.target.closest && e.target.closest(".reset-credits-pop"))) setResetPopover(null);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && openResetPopoverPid) setResetPopover(null); });

/* ======================================================================
   TEGELVOLGORDE (v0.28.0) — per apparaat, in localStorage (Rob: per apparaat is prima).
   "Arrange tiles" in het blokmenu zet de schikmodus aan: slepen (pc) of pijltjes (telefoon).
   ====================================================================== */
// Usage by model (v0.30.0). The split comes from the measuring Chromes like every other
// figure, per profile: ChatGPT per model per day, Claude per surface for the current week.
// A local usage-by-model.json (meetscripts/collect.py) only adds the cache bars on this host.
// Rendering never fetches or measures; it follows the existing renders and clock.
let usageByModelData = null;
const usageModelState = { period: "7d" };
let expandedUsageRow = null;
// Undefined follows the newest day in the open panel. Null means the hour chart was closed.
let selectedUsageDate;
const usageModelColours = new Set(["astra", "sol", "terra", "luna"]);
const usagePlannerAccounts = new Map([
    ["Rob", { who: "GPT Rob", account: "account1" }],
    ["Kevin", { who: "GPT KB PRO", account: "account2" }],
    ["Kevin – LXDG-DCS", { who: "GPT Kevin", account: "account3" }]
]);
const usageDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const usageNumberFormat = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const usageGapNote = "Limit rose during a possible data gap";
const usageLogSource = "Codex log · output tokens only";
const usageReportSource = "OpenAI report only";
const usageTokenFormat = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 });

function validateUsageByModel(data) {
    return !!data && Number.isFinite(Date.parse(data.generated)) && Array.isArray(data.SESSIES) && data.SESSIES.length <= 100 &&
        data.SESSIES.every(session => session && typeof session.name === "string" && Number.isFinite(Date.parse(session.lastTurn)));
}

async function initUsageByModel() {
    const tile = document.getElementById("usage-by-model");
    if (!tile) return;
    try {
        const saved = JSON.parse(localStorage.getItem("ud_usage_model") || "{}");
        if (["day", "7d"].includes(saved.period)) usageModelState.period = saved.period;
    } catch (e) { /* Defaults also work without localStorage. */ }
    tile.addEventListener("click", event => {
        const button = event.target.closest("button[data-um-period]");
        if (!button) { updateUsageCache(); return; }
        usageModelState.period = button.dataset.umPeriod;
        selectedUsageDate = undefined;
        try { localStorage.setItem("ud_usage_model", JSON.stringify(usageModelState)); } catch (e) {}
        renderUsageByModel();
    });
    tile.addEventListener("pointerenter", () => updateUsageCache());
    tile.addEventListener("focusin", () => updateUsageCache());
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") updateUsageCache();
    });
    try {
        const response = await fetch("./usage-by-model.json", { cache: "no-store", credentials: "omit" });
        if (!response.ok) throw new Error("No measurement");
        const data = await response.json();
        if (!validateUsageByModel(data)) throw new Error("Invalid measurement");
        usageByModelData = data;
    } catch (e) { usageByModelData = null; }
    renderUsageByModel();
}

// "gpt-6.1-sol" → { label: "Sol 6.1", colour: "sol" }; unknown names stay visible in grey.
function usageModelLabel(model) {
    if (!model || /^(unknown|onbekend)$/i.test(model)) return { label: "Unknown model", colour: "other" };
    if (model === "codex-auto-review") return { label: "Auto review", colour: "other" };
    const match = /^gpt-(\d+(?:\.\d+)*)(?:-([a-z]+)(?:-([a-z0-9]+(?:-[a-z0-9]+)*))?)?$/i.exec(model || "");
    if (match) {
        const [, version, family, variant] = match;
        if (!family) return { label: "GPT " + version, colour: "other" };
        const colour = family.toLowerCase();
        if (usageModelColours.has(colour)) {
            const name = colour[0].toUpperCase() + colour.slice(1);
            return { label: name + " " + version + (variant ? " " + variant.replace(/-/g, " ") : ""), colour };
        }
    }
    return { label: model, colour: "other" };
}

const usageSurfaceColours = new Map([["Claude Code", "opus"], ["Chats", "haiku"], ["Cowork", "sonnet"]]);

function usageReportWeek(report, log, measuredAt) {
    const byDate = snapshot => {
        const days = Array.isArray(snapshot?.days) ? snapshot.days : [];
        return new Map(days.filter(day => day && /^\d{4}-\d{2}-\d{2}$/.test(day.date)).map(day => [day.date, day]));
    };
    const reportDays = byDate(report), logDays = byDate(log);
    // Anchor the seven UTC days to the newest saved snapshot, including when reopened offline.
    const snapshotEnd = (snapshot, days) => snapshot?.checkedAt || Date.parse([...days.keys()].sort().pop()) || 0;
    const end = Math.max(snapshotEnd(report, reportDays), snapshotEnd(log, logDays), measuredAt || 0);
    if (!end || !Number.isFinite(end)) return [];
    const entries = day => Object.entries(day?.models || {}).filter(([, value]) => Number.isFinite(value) && value > 0);
    return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(end - (6 - index) * 86400000).toISOString().slice(0, 10);
        const reportDay = reportDays.get(date);
        let models = entries(reportDay);
        let fromLog = false;
        // Prefer recorded Codex output for the day. The OpenAI report can be partial or frozen.
        if (logDays.has(date)) {
            const logged = entries(logDays.get(date));
            if (logged.length) {
                models = logged;
                fromLog = true;
            }
        }
        return { date, models, fromLog, total: models.reduce((sum, [, value]) => sum + value, 0) };
    });
}

function usageModelGaps(chatgpt, log) {
    const rises = chatgpt.modelUsageLimitRises;
    if (!Array.isArray(rises) || !rises.length) return [];
    const dayMs = 86400000, hourMs = 3600000;
    const populated = buckets => Array.isArray(buckets) ? buckets.filter(bucket =>
        Object.values(bucket?.models || {}).some(value => Number.isFinite(value) && value > 0)) : [];
    const hours = populated(log?.hours).map(hour => Date.parse(hour.t)).filter(Number.isFinite);
    const hourlyDays = new Set(hours.map(hour => Math.floor(hour / dayMs)));
    // A positive daily report has no finer timing. For Codex, use the hours when present.
    const days = [...populated(chatgpt.modelUsage?.days).map(day => Date.parse(day.date)),
        ...populated(log?.days).map(day => Date.parse(day.date)).filter(day => !hourlyDays.has(day / dayMs))];
    const overlaps = ({ from, to }, start, duration) => start <= to && from < start + duration;
    return rises.filter(rise => Number.isFinite(rise?.from) && rise.from < rise.to && Number.isFinite(rise.to) &&
        (rise.week > 0 || rise.fiveHour > 0) &&
        !hours.some(hour => overlaps(rise, hour, hourMs)) && !days.some(day => overlaps(rise, day, dayMs)));
}

function usageModelTotals(days) {
    const sums = new Map();
    for (const day of days) {
        for (const [model, value] of day.models) sums.set(model, (sums.get(model) || 0) + value);
    }
    return [...sums].sort((a, b) => b[1] - a[1]).map(([model, value]) => ({ ...usageModelLabel(model), value }));
}

function usageShare(value, total) {
    if (value === total) return "100%";
    const percent = value / total * 100;
    if (percent < 0.1) return "<0.1%";
    if (percent > 99.9) return ">99.9%";
    return usageNumberFormat.format(percent) + "%";
}

function usageRowsFromProfiles() {
    const rows = [];
    let measuredAt = 0;
    const profiles = getAllProfilesForGrid().filter(p => !state.selectedProfileId || p.id === state.selectedProfileId);
    profiles.forEach(profile => {
        const sync = profile.syncStatus || {};
        const chatgpt = sync.chatgpt || {};
        const gpt = chatgpt.modelUsage;
        const planner = usagePlannerAccounts.get(profile.label);
        const configuredLog = chatgpt.modelUsageLog;
        const accountMismatch = planner && configuredLog?.account && configuredLog.account !== planner.account;
        const log = accountMismatch ? undefined : configuredLog;
        const hasLimitUse = (chatgpt.pctRemainingWeekly ?? 100) < 100 || (chatgpt.pctRemaining5h ?? 100) < 100;
        const gaps = usageModelGaps(chatgpt, log);
        if (accountMismatch || hasLimitUse || gaps.length || [gpt, log].some(s => Array.isArray(s?.days) && (s.days.length || s.checkedAt))) {
            const checkedAt = Math.max(gpt?.checkedAt || 0, log?.checkedAt || 0, chatgpt.lastSynced || 0);
            const week = usageReportWeek(gpt, log, checkedAt);
            for (const day of week) {
                const start = Date.parse(day.date);
                day.gaps = gaps.filter(gap => gap.to >= start && gap.from < start + 86400000);
            }
            const last = week.findLast(day => day.total > 0 || day.gaps.length);
            const latestGap = week.findLast(day => day.gaps.length)?.gaps.at(-1);
            const hasLog = week.some(day => day.fromLog);
            // Log output tokens and OpenAI credits have different denominators. Prefer logged
            // output for the week when available. Report-only days can still be inspected individually.
            const totals = usageModelTotals(week.filter(day => day.fromLog === hasLog));
            const daily = usageModelState.period === "day";
            const segments = daily ? usageModelTotals(last ? [last] : []) : totals;
            const source = (daily ? last?.fromLog : hasLog) ? usageLogSource : usageReportSource;
            rows.push({
                key: tileKey(profile.id, "gpt"), provider: "gpt",
                who: planner?.who || profile.label,
                account: planner?.account || (/^account[1-9]\d*$/.test(log?.account) ? log.account : undefined),
                accountMismatch,
                segments, source: segments.length ? source : "",
                period: daily ? (last ? usageDateFormat.format(Date.parse(last.date)) + " UTC" : "last day") : "7 days",
                week, totals, hasLog, hours: log?.hours, hoursAt: log?.checkedAt, units: gpt?.units || "",
                gap: daily ? last?.gaps.at(-1) : latestGap, gaps, latestGap, detailDate: daily ? last?.date : null,
                // OpenAI's report can stop updating; say so instead of looking idle.
                stale: last && checkedAt - Date.parse(last.date) - 86400000 > 24 * 3600000
                    ? "No model data after " + usageDateFormat.format(Date.parse(last.date)) : ""
            });
            measuredAt = Math.max(measuredAt, checkedAt);
        }
        const claude = sync.claude && sync.claude.usageBreakdown;
        if (claude && Array.isArray(claude.rows)) {
            const surfaces = claude.rows.filter(r => r && Number.isFinite(r.pct))
                .map(r => ({ label: r.name, colour: usageSurfaceColours.get(r.name) || "other", value: r.pct }));
            const limits = (sync.claude.scopedWeekly || []).filter(l => l && Number.isFinite(l.pctUsed));
            rows.push({ key: tileKey(profile.id, "claude"), provider: "claude", who: "Claude " + profile.label,
                segments: surfaces.filter(s => s.value > 0), period: "this week", surfaces, limits });
            measuredAt = Math.max(measuredAt, claude.checkedAt || 0);
        }
    });
    return { rows, measuredAt };
}

function usageValueList(entries, format) {
    const list = document.createElement("ul");
    list.className = "um-values";
    entries.forEach(({ label, colour, value }) => {
        const li = document.createElement("li");
        const swatch = document.createElement("i");
        swatch.style.background = `var(--um-${colour})`;
        const amount = document.createElement("strong");
        amount.textContent = format(value);
        li.append(swatch, label, amount);
        list.append(li);
    });
    return list;
}

function usageHourFormat(timeZone) {
    return new Intl.DateTimeFormat("en-GB", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23"
    });
}

function usageHoursForDate(hours, date, timeZone) {
    const buckets = Array.from({ length: 24 }, () => new Map());
    if (!Array.isArray(hours) || !hours.length) return buckets;
    const format = usageHourFormat(timeZone);
    for (const hour of hours) {
        const instant = Date.parse(hour?.t);
        if (!Number.isFinite(instant)) continue;
        const local = usageLocalHour(instant, format);
        if (local.date !== date) continue;
        // The repeated clock hour in autumn shares a bar. The skipped spring hour stays empty.
        const models = buckets[local.hour];
        for (const [model, value] of Object.entries(hour.models || {})) {
            if (Number.isFinite(value) && value > 0) models.set(model, (models.get(model) || 0) + value);
        }
    }
    return buckets;
}

function appendUsageSegments(bar, models, peak, format, when = "") {
    const values = [];
    let total = 0; // models is a Map (hours) or [model, value] pairs (days)
    for (const [, value] of models) total += value;
    for (const [model, value] of models) {
        const { label, colour } = usageModelLabel(model);
        const segment = document.createElement("span");
        segment.style.background = `var(--um-${colour})`;
        segment.style.height = value / peak * 100 + "%";
        // Hover or tap shows which model this block is (title alone does nothing on a phone).
        segment.title = (when ? when + " · " : "") + label + " " + format(value) + " · " + usageShare(value, total);
        segment.setAttribute("data-tip", segment.title);
        bar.append(segment);
        values.push(label + " " + format(value));
    }
    return values.join(", ");
}

function usageTokens(value) {
    return usageTokenFormat.format(value).toUpperCase() + " tok";
}

function usageLocalHour(instant, format) {
    const parts = Object.fromEntries(format.formatToParts(instant).map(p => [p.type, p.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function renderUsageHours(chart, hours, date, measuredAt, gaps) {
    chart.replaceChildren();
    chart.hidden = !date;
    if (!date) return;
    const format = usageHourFormat("UTC");
    const buckets = usageHoursForDate(hours, date, "UTC");
    // Match the UTC day used by both sources, regardless of the phone's time zone.
    const measured = Number.isFinite(measuredAt) && Array.isArray(hours) ? usageLocalHour(measuredAt, format) : null;
    const lastKnown = !measured || date < measured.date ? 24 : date > measured.date ? -1
        : Math.max(measured.hour, ...buckets.map((models, hour) => models.size ? hour : -1));
    const peak = Math.max(...buckets.map(models => [...models.values()].reduce((a, b) => a + b, 0)));
    const dayStart = Date.parse(date);
    const hourMs = 3600000;
    const hourGaps = buckets.map((_, hour) => {
        const time = dayStart + hour * hourMs;
        return gaps.some(gap => gap.to >= time && gap.from < time + hourMs);
    });
    if (!peak && lastKnown === 24 && !hourGaps.some(Boolean)) {
        chart.textContent = "No hourly data";
        return;
    }
    const grid = document.createElement("div");
    grid.className = "um-hours";
    buckets.forEach((models, hour) => {
        const column = document.createElement("div");
        const bar = document.createElement("div");
        const gap = !models.size && hourGaps[hour];
        bar.className = gap ? "um-hour-bar um-gap" : "um-hour-bar";
        if (hour === lastKnown) column.className = "um-hour-now";
        else if (hour > lastKnown) column.className = "um-hour-later";
        const when = String(hour).padStart(2, "0") + ":00";
        const values = models.size ? appendUsageSegments(bar, models, peak, usageTokens, when) : "No logged output";
        bar.title = when + " · " + (gap ? usageGapNote : hour > lastKnown ? "Not measured yet" : values);
        if (gap) bar.setAttribute("data-tip", bar.title);
        bar.setAttribute("role", "img");
        bar.setAttribute("aria-label", bar.title);
        column.append(bar);
        if (hour % 3 === 0) column.append(Object.assign(document.createElement("span"), { className: "um-hour-tick", textContent: String(hour).padStart(2, "0") }));
        grid.append(column);
    });
    chart.append(grid);
}

function renderUsageDetails(panel, item) {
    if (item.provider === "claude") {
        panel.append(usageValueList(item.surfaces, value => usageNumberFormat.format(value) + "%"));
        item.limits.forEach(limit => {
            const label = document.createElement("label");
            label.className = "um-limit";
            const meter = document.createElement("progress");
            meter.max = 100;
            meter.value = limit.pctUsed;
            label.append(limit.name + " weekly limit · " + usageNumberFormat.format(limit.pctUsed) + "% used", meter);
            panel.append(label);
        });
        return;
    }
    const unit = item.units === "percent" ? "%" : item.units && " " + item.units;
    const format = value => usageNumberFormat.format(value) + unit;
    const chart = document.createElement("div");
    chart.className = "um-week";
    const hourly = document.createElement("div");
    hourly.className = "um-hour-detail";
    hourly.id = panel.id + "-hours";
    const buttons = new Map();
    const title = document.createElement("strong");
    const shares = document.createElement("div");
    const showDate = date => {
        buttons.forEach((button, key) => button.setAttribute("aria-pressed", String(key === date)));
        // The share list follows the chosen day; without a day it shows the week.
        const day = item.week.find(d => d.date === date);
        renderUsageHours(hourly, day?.fromLog || !day?.total ? item.hours : null, date, item.hoursAt, item.gaps);
        const entries = day ? usageModelTotals([day]) : item.totals;
        const gap = day ? day.gaps.at(-1) : item.latestGap;
        const period = day ? usageDateFormat.format(Date.parse(day.date)) + " UTC" : "7 days";
        const source = (day ? day.fromLog : item.hasLog) ? usageLogSource : usageReportSource;
        title.textContent = entries.length ? period + " · " + source : period;
        const total = entries.reduce((sum, entry) => sum + entry.value, 0);
        shares.replaceChildren();
        if (total) shares.append(usageValueList(entries, value => usageShare(value, total)));
        if (gap) {
            shares.append(Object.assign(document.createElement("div"), { className: "um-gap-note", textContent: usageGapNote,
                title: `${new Date(gap.from).toLocaleString()} – ${new Date(gap.to).toLocaleString()}` }));
        } else if (!entries.length) shares.append("No model data");
    };
    const peak = item.hasLog ? 0 : Math.max(0, ...item.week.map(day => day.total));
    item.week.forEach(day => {
        const column = document.createElement("div");
        const bar = document.createElement("button");
        bar.type = "button";
        const gap = day.gaps.at(-1);
        bar.className = gap ? "um-day-bar um-gap" : "um-day-bar";
        const date = usageDateFormat.format(Date.parse(day.date));
        const values = appendUsageSegments(bar, day.models, item.hasLog ? day.total : peak, day.fromLog ? usageTokens : format, date);
        const labels = [date + " UTC", values && (day.fromLog ? usageLogSource : usageReportSource), values, gap && usageGapNote];
        if (!values && !gap) labels.push("No model data");
        bar.title = labels.filter(Boolean).join(" · ");
        bar.setAttribute("aria-label", bar.title);
        bar.setAttribute("aria-controls", hourly.id);
        buttons.set(day.date, bar);
        bar.addEventListener("click", event => {
            // Picking another block in the open day keeps it open; only a repeat click closes it.
            const segment = event?.target?.closest?.("[data-tip]");
            const repeat = bar.getAttribute("aria-pressed") === "true" && (!segment || segment.classList.contains("um-picked"));
            selectedUsageDate = repeat ? null : day.date;
            showDate(selectedUsageDate);
        });
        column.append(bar, date);
        if (day.fromLog) column.append(document.createElement("br"), usageTokens(day.total));
        chart.append(column);
    });
    const date = selectedUsageDate === null || buttons.has(selectedUsageDate)
        ? selectedUsageDate : item.detailDate;
    showDate(date);
    const tip = document.createElement("div");
    tip.className = "um-tip";
    tip.setAttribute("aria-live", "polite");
    const showTip = event => {
        const segment = event.target.closest?.("[data-tip]");
        if (segment) {
            tip.textContent = segment.getAttribute("data-tip");
            if (event.type === "click") {
                panel.querySelectorAll(".um-picked").forEach(picked => picked.classList.remove("um-picked"));
                segment.classList.add("um-picked");
            }
        }
        else if (event.type === "pointerover") restoreTip();
    };
    // Leaving a block shows the picked block again, so its text stays.
    const restoreTip = () => { tip.textContent = panel.querySelector(".um-picked")?.getAttribute("data-tip") || ""; };
    panel.addEventListener("pointerleave", restoreTip);
    panel.addEventListener("pointerover", showTip);
    panel.addEventListener("click", showTip);
    panel.append(chart, hourly, tip, title, shares);
}

function toggleUsageDetails(rows, button, panel, item) {
    const previous = rows.querySelector('button[aria-expanded="true"]');
    if (previous) {
        previous.setAttribute("aria-expanded", "false");
        previous.nextElementSibling.hidden = true;
    }
    expandedUsageRow = previous === button ? null : item.key;
    if (expandedUsageRow !== null) {
        selectedUsageDate = undefined;
        panel.replaceChildren();
        renderUsageDetails(panel, item);
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
    }
}

function renderUsageByModel() {
    const tile = document.getElementById("usage-by-model");
    if (!tile) return;
    tile.querySelectorAll("[data-um-period]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.umPeriod === usageModelState.period)));
    const rowsEl = tile.querySelector(".um-rows"), cache = tile.querySelector(".um-cache"), foot = tile.querySelector(".um-foot");
    const { rows, measuredAt } = usageRowsFromProfiles();
    // Nothing measured for the shown profiles and no local cache data: the tile stays hidden.
    tile.style.display = rows.length || usageByModelData ? "" : "none";
    rowsEl.innerHTML = "";
    rows.forEach((item, index) => {
        const total = item.segments.reduce((sum, s) => sum + s.value, 0);
        const entry = document.createElement("div");
        const row = document.createElement("button");
        const panel = document.createElement("div");
        panel.id = "um-detail-" + index;
        panel.className = "um-detail";
        panel.hidden = expandedUsageRow !== item.key;
        row.type = "button";
        row.className = "um-row";
        if (item.provider === "gpt") row.title = "ChatGPT · " + item.who;
        row.setAttribute("aria-expanded", String(!panel.hidden));
        row.setAttribute("aria-controls", panel.id);
        row.addEventListener("click", () => toggleUsageDetails(rowsEl, row, panel, item));
        if (!panel.hidden) renderUsageDetails(panel, item);
        row.innerHTML = `<span class="um-who"><span class="um-dot um-${item.provider}"></span><span class="um-name"></span></span><span class="um-stack"></span><span class="um-tot"></span><span class="um-legend"></span>`;
        const name = row.querySelector(".um-name");
        name.textContent = item.who;
        if (item.account) name.appendChild(Object.assign(document.createElement("small"), { textContent: item.account }));
        row.querySelector(".um-tot").textContent = item.period;
        const stack = row.querySelector(".um-stack"), legend = row.querySelector(".um-legend");
        if (!total) stack.appendChild(Object.assign(document.createElement("span"), { className: "um-note",
            textContent: item.gap ? usageGapNote : item.provider === "gpt" ? "No model data" : "No usage" }));
        if (item.source) legend.appendChild(Object.assign(document.createElement("span"), { textContent: item.source }));
        item.segments.forEach(({ label, colour, value }) => {
            const percent = value / total * 100;
            const share = item.provider === "gpt" ? usageShare(value, total) : Math.round(percent) + "%";
            const segment = document.createElement("span");
            if (colour === "astra") segment.className = "um-astra";
            segment.style.width = percent + "%";
            segment.style.background = `var(--um-${colour})`;
            if (percent >= 16) segment.textContent = label + " " + share;
            else if (percent >= 7) segment.textContent = share;
            segment.title = `${label} · ${share}`;
            segment.setAttribute("aria-label", segment.title);
            stack.appendChild(segment);
            if (percent < 16) {
                const entry = document.createElement("span"), swatch = document.createElement("i");
                swatch.style.background = `var(--um-${colour})`;
                entry.append(swatch, label + " " + share);
                legend.appendChild(entry);
            }
        });
        if (item.accountMismatch) legend.appendChild(Object.assign(document.createElement("span"), {
            className: "um-stale", textContent: "Codex log is linked to a different account"
        }));
        if (item.stale) legend.appendChild(Object.assign(document.createElement("span"), { className: "um-stale", textContent: item.stale }));
        if (item.gap && total) legend.appendChild(Object.assign(document.createElement("span"), { className: "um-gap-note", textContent: usageGapNote }));
        (item.limits || []).forEach(limit => legend.appendChild(Object.assign(document.createElement("span"), {
            textContent: limit.name + " limit " + Math.round(limit.pctUsed) + "% used"
        })));
        entry.append(row, panel);
        rowsEl.append(entry);
    });
    cache.hidden = !usageByModelData;
    if (usageByModelData) {
        cache.innerHTML = '<div class="um-who">Cache · 60 min</div>';
        usageByModelData.SESSIES.forEach(session => {
            const row = document.createElement("div");
            row.className = "um-crow";
            row.dataset.lastTurn = session.lastTurn;
            row.innerHTML = '<span class="um-nm"></span><div class="um-ctrack"><div></div></div><span class="um-cst"></span>';
            row.querySelector(".um-nm").textContent = session.name;
            row.querySelector(".um-nm").title = session.name;
            cache.appendChild(row);
        });
    }
    foot.hidden = !measuredAt;
    if (measuredAt) {
        tile.querySelector(".um-source").textContent = "Share within each source";
        tile.querySelector(".um-generated").textContent = "Measured " + new Date(measuredAt).toLocaleString([], { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    }
    updateUsageCache();
}

function updateUsageCache(now = Date.now()) {
    document.querySelectorAll("#usage-by-model .um-crow").forEach(row => {
        const minutes = Math.max(0, Math.min(60, 60 - (now - Date.parse(row.dataset.lastTurn)) / 60000));
        const fill = row.querySelector(".um-ctrack div"), label = row.querySelector(".um-cst");
        fill.style.width = minutes / 60 * 100 + "%";
        fill.classList.toggle("um-low", minutes > 0 && minutes < 10);
        label.textContent = minutes > 0 ? Math.ceil(minutes) + " min" : "cold";
        label.classList.toggle("um-cold", minutes <= 0);
        label.classList.toggle("um-low", minutes > 0 && minutes < 10);
    });
}

const TILE_ORDER_KEY = "ud_tile_order";
let tileArrangeMode = false;

function tileKey(pid, provider) { return pid + "|" + provider; }

function loadTileOrder() {
    try { const v = JSON.parse(localStorage.getItem(TILE_ORDER_KEY) || "[]"); return Array.isArray(v) ? v : []; }
    catch (e) { return []; }
}

function saveTileOrder(keys) {
    try { localStorage.setItem(TILE_ORDER_KEY, JSON.stringify(keys)); } catch (e) { /* privévenster: dan alleen deze sessie */ }
}

// Bekende tegels in de bewaarde volgorde; nieuwe tegels daarachter in hun gewone volgorde.
function sortTilesBySavedOrder(list) {
    const order = loadTileOrder();
    const pos = new Map(order.map((k, i) => [k, i]));
    return list
        .map((c, i) => ({ c, i }))
        .sort((a, b) => {
            const pa = pos.has(a.c.key) ? pos.get(a.c.key) : order.length + a.i;
            const pb = pos.has(b.c.key) ? pos.get(b.c.key) : order.length + b.i;
            return pa - pb;
        })
        .map(x => x.c);
}

function currentTileKeys(grid) {
    return [...grid.querySelectorAll(".mp-card[data-tile-key]")].filter(el => el.style.display !== "none").map(el => el.getAttribute("data-tile-key"));
}

function activeTileGrid() {
    const multi = document.getElementById("multi-profile-grid");
    return multi && multi.style.display !== "none" ? multi : document.querySelector(".dashboard-grid:not(#multi-profile-grid)");
}

function clearTileArrangement(grid) {
    grid.querySelectorAll(".tile-arrange-bar, .tile-move").forEach(el => el.remove());
    grid.querySelectorAll(".mp-card").forEach(tile => {
        if (tile._arrangeAbort) tile._arrangeAbort.abort();
        tile.classList.remove("tile-arranging", "tile-dragging", "tile-drop-target");
        tile.removeAttribute("draggable");
    });
}

// Bewaar de nieuwe volgorde zonder de volgorde van tegels die nu niet zichtbaar zijn kwijt te raken.
function storeTileKeys(visibleKeys) {
    const rest = loadTileOrder().filter(k => !visibleKeys.includes(k));
    saveTileOrder(visibleKeys.concat(rest));
}

function moveTile(key, delta) {
    const grid = activeTileGrid();
    if (!grid) return;
    const keys = currentTileKeys(grid);
    const i = keys.indexOf(key), j = i + delta;
    if (i < 0 || j < 0 || j >= keys.length) return;
    keys.splice(j, 0, keys.splice(i, 1)[0]);
    storeTileKeys(keys);
    renderMultiProfileCards();
}

function setTileArrangeMode(on) {
    tileArrangeMode = !!on;
    renderMultiProfileCards();
}

function decorateTilesForArranging(grid) {
    if (!tileArrangeMode) return;
    const tiles = [...grid.querySelectorAll(".mp-card[data-tile-key]")].filter(el => el.style.display !== "none");
    if (!tiles.length) return;
    const bar = document.createElement("div");
    bar.className = "tile-arrange-bar";
    bar.innerHTML = `<span><i class="fa-solid fa-up-down-left-right"></i> Drag the tiles or use the arrows. The order is saved on this device.</span>
        <button type="button" class="tile-arrange-reset">Reset order</button>
        <button type="button" class="tile-arrange-done">Done</button>`;
    grid.insertBefore(bar, grid.firstChild);
    bar.querySelector(".tile-arrange-done").addEventListener("click", () => setTileArrangeMode(false));
    bar.querySelector(".tile-arrange-reset").addEventListener("click", () => { saveTileOrder([]); renderMultiProfileCards(); });

    let dragKey = null;
    tiles.forEach((tile, idx) => {
        const controller = new AbortController();
        tile._arrangeAbort = controller;
        const dragOptions = { signal: controller.signal };
        const key = tile.getAttribute("data-tile-key");
        tile.classList.add("tile-arranging");
        tile.setAttribute("draggable", "true");
        const ctl = document.createElement("div");
        ctl.className = "tile-move";
        ctl.innerHTML = `<button type="button" data-dir="-1" title="Move earlier"${idx === 0 ? " disabled" : ""}><i class="fa-solid fa-arrow-left"></i></button>
            <button type="button" data-dir="1" title="Move later"${idx === tiles.length - 1 ? " disabled" : ""}><i class="fa-solid fa-arrow-right"></i></button>`;
        ctl.querySelectorAll("button").forEach(b => b.addEventListener("click", (e) => {
            e.stopPropagation();
            moveTile(key, parseInt(b.getAttribute("data-dir"), 10));
        }));
        tile.appendChild(ctl);

        tile.addEventListener("dragstart", (e) => {
            dragKey = key;
            tile.classList.add("tile-dragging");
            try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", key); } catch (err) { /* oudere browsers */ }
        }, dragOptions);
        tile.addEventListener("dragend", () => {
            dragKey = null;
            tile.classList.remove("tile-dragging");
            grid.querySelectorAll(".tile-drop-target").forEach(t => t.classList.remove("tile-drop-target"));
        }, dragOptions);
        tile.addEventListener("dragover", (e) => {
            if (!dragKey || dragKey === key) return;
            e.preventDefault();
            tile.classList.add("tile-drop-target");
        }, dragOptions);
        tile.addEventListener("dragleave", () => tile.classList.remove("tile-drop-target"), dragOptions);
        tile.addEventListener("drop", (e) => {
            e.preventDefault();
            if (!dragKey || dragKey === key) return;
            const keys = currentTileKeys(grid);
            const from = keys.indexOf(dragKey);
            keys.splice(from, 1);
            // Rechterhelft van de doeltegel = erachter, linkerhelft = ervoor.
            const rect = tile.getBoundingClientRect();
            const after = e.clientX > rect.left + rect.width / 2;
            const to = keys.indexOf(key) + (after ? 1 : 0);
            keys.splice(to, 0, dragKey);
            storeTileKeys(keys);
            renderMultiProfileCards();
        }, dragOptions);
    });
}

// Beslist tussen statische cards (1 profiel) en multi-grid (alle profielen),
// en vult de multi-grid met één card per (profiel × abonnement met data).
function renderMultiProfileCards() {
    const multiGrid = document.getElementById("multi-profile-grid");
    const staticGrid = document.querySelector(".dashboard-grid:not(#multi-profile-grid)");
    if (!multiGrid || !staticGrid) return;
    const usageTile = document.getElementById("usage-by-model");
    clearTileArrangement(staticGrid);
    clearTileArrangement(multiGrid);

    const profiles = getAllProfilesForGrid();
    const combined = (state.selectedProfileId === null) && profiles.length >= 2;

    if (!combined) {
        // Keep the rich static cards and use the same arrange controls for them.
        const pid = getCurrentProfileContext().profileId;
        const tiles = PROVIDER_ORDER.map(provider => {
            const card = document.getElementById("card-" + provider);
            if (!card) return null;
            card.classList.add("mp-card");
            card.dataset.tileKey = tileKey(pid, provider);
            return { key: card.dataset.tileKey, card };
        }).filter(Boolean);
        if (usageTile) tiles.push({ key: "usage-by-model", card: usageTile });
        sortTilesBySavedOrder(tiles).forEach(item => staticGrid.appendChild(item.card));
        // Enkel profiel of maar één profiel: gebruik de bestaande rijke statische cards.
        multiGrid.style.display = "none";
        multiGrid.innerHTML = "";
        staticGrid.style.display = "";
        renderUsageByModel();
        decorateTilesForArranging(staticGrid);
        renderBlockFabMenu();
        inlogTekenTegels();
        return;
    }

    // Gecombineerde weergave: verberg de statische cards, toon de multi-grid.
    staticGrid.style.display = "none";
    multiGrid.style.display = "";

    const cardList = [];   // { key, html }
    const hiddenRestore = [];
    profiles.forEach(profile => {
        PROVIDER_ORDER.forEach(provider => {
            const present = hasProviderData(provider, profile.syncStatus, []) || isBlockAdded(profile.id, provider);
            if (!present) return;                               // geen data en niet toegevoegd → geen card
            if (!isBlockVisible(provider)) return;              // globaal verborgen
            if (isBlockHidden(profile.id, provider)) {          // verborgen → restore-chip
                hiddenRestore.push({ pid: profile.id, provider, label: profile.label });
                return;
            }
            cardList.push({ key: tileKey(profile.id, provider), html: buildSnapshotCard(provider, profile) });
        });
    });

    if (usageTile) cardList.push({ key: "usage-by-model", html: '<div data-usage-model-slot></div>' });
    let cards = sortTilesBySavedOrder(cardList).map(c => c.html).join("");
    if (!cards) {
        cards = `<div class="glass-panel" style="grid-column:1/-1; text-align:center; padding:30px; color:var(--text-muted);">
            <i class="fa-solid fa-circle-info" style="font-size:1.5rem; opacity:0.4;"></i>
            <p style="margin-top:10px;">No subscription data yet. Open the usage pages in each Chrome profile to populate the dashboard.</p>
        </div>`;
    }

    multiGrid.innerHTML = cards;
    const usageSlot = multiGrid.querySelector("[data-usage-model-slot]");
    if (usageSlot && usageTile) usageSlot.replaceWith(usageTile);
    renderUsageByModel();
    decorateTilesForArranging(multiGrid);
    restoreOpenResetPopover(multiGrid);
    renderBlockFabMenu();
    inlogTekenTegels();

    // Hide-knoppen
    multiGrid.querySelectorAll(".mp-hide").forEach(btn => {
        btn.addEventListener("click", () => {
            const pid = btn.getAttribute("data-mp-pid"), prov = btn.getAttribute("data-mp-provider");
            removeBlockFromView(pid, prov);
            renderMultiProfileCards();
        });
    });
    // Label-bewerk-knoppen (✎)
    multiGrid.querySelectorAll(".card-label-edit-btn").forEach(btn => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const pid  = btn.getAttribute("data-mp-pid");
            const prov = btn.getAttribute("data-mp-provider");
            const profile = (state.cloudProfiles || {})[pid] || {};
            const current = getBlockLabel(pid, prov) || profile.label || "";
            const provName = (PROVIDER_META[prov] || {}).name || prov;
            // Inline edit: vervang de label-display tijdelijk door een input
            const labelEl = btn.closest(".provider-meta").querySelector(".card-label-display");
            if (!labelEl || labelEl.querySelector("input")) return; // al actief
            const prev = labelEl.innerHTML;
            labelEl.innerHTML = `<input class="card-label-input" type="text" value="${escapeHtmlSafe(current)}" placeholder="${escapeHtmlSafe(provName + " · " + (profile.label || ""))}" maxlength="40" style="width:100%;font-size:inherit;background:rgba(var(--fg-rgb), 0.08);border:1px solid rgba(var(--fg-rgb), 0.2);border-radius:4px;color:inherit;padding:1px 4px;">`;
            const input = labelEl.querySelector("input");
            input.focus();
            input.select();
            const commit = () => {
                const newLabel = input.value.trim();
                setBlockLabel(pid, prov, newLabel);
                renderMultiProfileCards();
            };
            const cancel = () => { labelEl.innerHTML = prev; };
            input.addEventListener("keydown", (ev) => {
                if (ev.key === "Enter") { ev.preventDefault(); commit(); }
                if (ev.key === "Escape") cancel();
            });
            input.addEventListener("blur", commit);
        });
    });
}

function applyDesktopCloudDoc(doc) {
    state.cloudClients = doc.clients || {};
    if (doc.profiles) {
        state.cloudProfiles = mergeNewerProfiles(state.cloudProfiles, doc.profiles);
    }
    if (!_dashCfgWriteInFlight && !_dashCfgWriteQueued) {
        state.dashboardConfig = normalizeDashboardConfig(doc.dashboardConfig);
    }
    migrateLocalConfigOnce();
    renderProfileBar();
    renderDashboardProgress();
    applyBlockVisibility();
    renderMultiProfileCards();
}

function loadCloudProfilesForDesktop() {
    if (isSyncClient()) return; // Alleen desktop
    DB.get(["lt_sync_config"], (res) => {
        const config = res.lt_sync_config;
        if (!config || !config.enabled || !config.binId || !config.pairingKey) return;

        // Start Firebase SSE-stream eenmalig op; npoint blijft op 60s poll.
        // V2-stream: elke meta/status-wijziging triggert een goedkope herlees.
        if (!_desktopStreamAttempted) {
            _desktopStreamAttempted = true;
            _firebaseStreamDesktop = startFirebaseStreaming(config, () => loadCloudProfilesForDesktop());
        }

        // Directe read (V2: meta+status; legacy/npoint: blob) → toepassen.
        // Voor Firebase is dit ook de backup als de stream een beat mist.
        cs2ReadState(config).then(doc => {
            if (doc) applyDesktopCloudDoc(doc);
        }).catch(() => {});
    });
}

function pairingQrSvg(url) {
    try {
        const qr = qrcode(0, "M");
        qr.addData(new URL(url).href);
        qr.make();
        return qr.createSvgTag({ cellSize: 1, scalable: true }).replace("<svg ",
            '<svg width="120" height="120" role="img" aria-label="QR Code" shape-rendering="crispEdges" style="display:block;margin-inline:auto;border-radius:4px;" ');
    } catch {
        // The text link remains available if the URL cannot be encoded as a QR code.
        return "";
    }
}

function openAddProfilePanel() {
    const panel = document.getElementById("add-profile-panel");
    if (panel) panel.style.display = "block";
    // Populate the sync URL in the panel
    DB.get(["lt_sync_config", "lt_pwa_host", "lt_profile_label"], (res) => {
        const config = res.lt_sync_config;
        const urlEl = document.getElementById("add-profile-url");
        const qrEl = document.getElementById("add-profile-qr");
        if (!config || !config.enabled) {
            if (urlEl) urlEl.textContent = "No sync configured yet — go to Settings → Mobile Sync and generate a pairing code first.";
            if (qrEl) qrEl.innerHTML = "";
            return;
        }
        const hostUrl = (res.lt_pwa_host || DEFAULT_PWA_HOST).replace(/\/+$/, "");
        const params = new URLSearchParams({
            key: config.pairingKey,
            bin: config.binId,
            join: "1",
            from: res.lt_profile_label || "Dashboard Admin"
        });
        if (config.provider) params.set("provider", config.provider);
        const fullUrl = `${hostUrl}/index.html?${params.toString()}`;
        if (urlEl) urlEl.textContent = fullUrl;
        if (qrEl) qrEl.innerHTML = pairingQrSvg(fullUrl);
    });
}

function getAddProfileInviteLink() {
    const urlEl = document.getElementById("add-profile-url");
    const inviteUrl = urlEl ? urlEl.textContent.trim() : "";
    if (!inviteUrl || !/^https?:\/\//i.test(inviteUrl)) return "";
    return inviteUrl;
}

function copyAddProfileInviteLink(successMessage) {
    const inviteUrl = getAddProfileInviteLink();
    if (!inviteUrl) {
        showToast(`<i class="fa-solid fa-circle-exclamation"></i> Generate a pairing code first.`);
        return;
    }
    navigator.clipboard.writeText(inviteUrl)
        .then(() => showToast(successMessage))
        .catch(() => showToast(`<i class="fa-solid fa-circle-exclamation"></i> Could not copy invite link.`));
}

function closeAddProfilePanel() {
    const panel = document.getElementById("add-profile-panel");
    if (panel) panel.style.display = "none";
}

function deleteCloudProfile(profileId) {
    DB.get(["lt_sync_config"], (res) => {
        const config = res.lt_sync_config;
        if (!config || !config.enabled || !config.binId || !config.pairingKey) {
            showToast(`<i class="fa-solid fa-circle-exclamation"></i> No sync configured.`);
            return;
        }
        const label = (state.cloudProfiles && state.cloudProfiles[profileId] && state.cloudProfiles[profileId].label) || profileId;
        const afterRemove = () => {
            // Lokale state bijwerken
            if (state.cloudProfiles) delete state.cloudProfiles[profileId];
            if (state.selectedProfileId === profileId) state.selectedProfileId = null;
            delete _archiveCache[profileId];
            showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Profile "${escapeHtmlSafe(label)}" removed.`);
            renderProfileBar();
            renderDashboardProgress();
        };

        // V2 (Firebase): verwijder de status- én archive-node van dit profiel (+ legacy blob).
        if (cs2IsFirebase(config)) {
            const dels = [
                fetch(cs2Url(config.binId, `status/${profileId}`), { method: "DELETE" }).catch(() => {}),
                fetch(cs2Url(config.binId, `archive/${profileId}`), { method: "DELETE" }).catch(() => {})
            ];
            if (CS2_WRITE_LEGACY) {
                dels.push(cs2UpdateEnc(config, "data", (d) => { if (d.profiles) delete d.profiles[profileId]; return d; }).catch(() => {}));
            }
            Promise.all(dels).then(afterRemove).catch(() => {
                showToast(`<i class="fa-solid fa-circle-exclamation"></i> Could not remove profile — sync error.`);
            });
            return;
        }

        // Legacy (npoint): enkel-blob RMW.
        const relay = syncRelay(config);
        relay.read(config.binId).then(data => {
            if (!data || !data.data) return;
            let cloudDoc = {};
            try { cloudDoc = JSON.parse(CryptoSync.decrypt(data.data, config.pairingKey)); } catch (e) {}
            if (!cloudDoc.profiles) cloudDoc.profiles = {};
            delete cloudDoc.profiles[profileId];
            const encrypted = CryptoSync.encrypt(JSON.stringify(cloudDoc), config.pairingKey);
            return relay.write(config.binId, { data: encrypted }).then(afterRemove);
        }).catch(() => {
            showToast(`<i class="fa-solid fa-circle-exclamation"></i> Could not remove profile — sync error.`);
        });
    });
}

function saveDashboardProfileName() {
    const input = document.getElementById("dashboard-profile-name");
    if (!input || !input.value.trim()) return;
    const label = input.value.trim();

    // Sync alle label-inputs zodat ze allemaal hetzelfde tonen
    ["sync-profile-label", "sync-profile-label-active", "dashboard-profile-name"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = label;
    });

    // Directe opslag — geen indirecte koppeling via settings-input meer
    DB.set({ lt_profile_label: label }, () => {
        if (DB.isExtension && state.currentUser && state.currentUser !== label) {
            DB.get(["lt_users"], (res) => {
                const users = res.lt_users || {};
                if (users[state.currentUser] && !users[label]) {
                    users[label] = users[state.currentUser];
                    delete users[state.currentUser];
                } else if (!users[label]) {
                    users[label] = createDefaultUserProfile(null);
                }
                DB.set({ lt_users: users, lt_current_user: label }, () => {
                    state.currentUser = label;
                    document.getElementById("display-username") && (document.getElementById("display-username").innerText = label);
                    showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Profile name saved: "${escapeHtmlSafe(label)}"`);
                    renderProfileBar();
                    renderMobileSyncSettings();
                    renderGettingStartedBanner();
                });
            });
        } else {
            document.getElementById("display-username") && (document.getElementById("display-username").innerText = label);
            showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Profile name saved: "${escapeHtmlSafe(label)}"`);
            renderProfileBar();
            renderMobileSyncSettings();
            renderGettingStartedBanner();
        }
    });
}

// Verwerk een volledig (onversleuteld) cloud-document in de PWA-state.
// Wordt aangeroepen vanuit loadCloudUserData én vanuit de SSE-callback.
function processNormalizedCloudDoc(doc, syncClient, isManual) {
    const btnSyncAll    = document.getElementById("btn-sync-all");
    const btnMobRefresh = document.getElementById("btn-mobile-refresh");
    const stopSpinners  = () => {
        if (btnSyncAll)    { const i = btnSyncAll.querySelector("i");    if (i) i.classList.remove("fa-spin"); }
        if (btnMobRefresh) { const i = btnMobRefresh.querySelector("i"); if (i) i.classList.remove("fa-spin"); }
    };
    if (!doc) {
        stopSpinners();
        updateMobileSyncIndicator(false);
        if (isManual) showToast(`<i class="fa-solid fa-circle-exclamation" style="color: var(--accent-red);"></i> Sync failed: geen data`);
        return;
    }
    try {
        state.userSettings  = normalizeUserSettings(doc.settings || state.userSettings);
        state.dashboardConfig = normalizeDashboardConfig(doc.dashboardConfig);
        migrateLocalConfigOnce();
        state.loginRequests = doc.loginRequests || {};
        state.loginLinks    = doc.loginLinks || {};
        state.addRequests   = doc.addRequests || {};
        state.addResults    = doc.addResults || {};
        state.chromeInlog   = doc.chromeInlog === true;
        state.cloudClients  = doc.clients || {};
        inlogVerwerk(doc);
        if (syncClient.kluis) kluisTeken(); else kluisAanbod(doc);
        if (doc.profiles && Object.keys(doc.profiles).length > 0) {
            state.cloudProfiles = mergeNewerProfiles(state.cloudProfiles, doc.profiles);
            state.syncStatus    = aggregateProfileSyncStatus(state.cloudProfiles);
        } else {
            state.cloudProfiles = {};
            state.syncStatus    = doc.syncStatus || { claude: null, chatgpt: null };
        }
        // logs/threads: legacy/npoint → meegeleverd; V2 → lui via archive (hieronder).
        if (Array.isArray(doc.logs)) {
            state.userLogs    = doc.logs;
            state.userThreads = doc.threads || [];
        }
        if (!Array.isArray(doc.logs)) refreshPwaArchives(updateUI);
        lastSyncTime = Date.now();
        retryCount   = 0;
        updateUI();
        updateMobileSyncIndicator(true);
        stopSpinners();
        if (isManual) showToast(`<i class="fa-solid fa-circle-check" style="color: var(--accent-green);"></i> Data synced!`);
        // First data on this page: now the "opened" refresh can compare against it.
        if (openRefreshWaitingForData) { openRefreshWaitingForData = false; refreshOnOpen(); }
    } catch (err) {
        console.error("[Cloud Sync] processNormalizedCloudDoc error:", err);
        stopSpinners();
        updateMobileSyncIndicator(false);
        if (isManual) showToast(`<i class="fa-solid fa-circle-exclamation" style="color: var(--accent-red);"></i> Sync failed: ${escapeHtmlSafe(err.message || err)}`);
        triggerSyncRetry();
    }
}

/* ---- Lui laden van archive (logs/threads) op de PWA (Fase 3) ----
   De hot-stream (meta+status) bevat geen logs meer; die halen we per profiel
   uit archive/<pid> en cachen ze (vervuiling op lastSeen). */
let _archiveCache = {};   // pid -> { lastSeen, logs, threads }
function _aggregateArchives(ids) {
    let logs = [], threads = [];
    ids.forEach(pid => { const c = _archiveCache[pid]; if (c) { logs = logs.concat(c.logs); threads = threads.concat(c.threads); } });
    state.userLogs = logs;
    state.userThreads = threads;
}
function refreshPwaArchives(cb) {
    const cfg = isSyncClient();
    if (!cfg || !cs2IsFirebase(cfg)) { return; }
    const profiles = state.cloudProfiles || {};
    const ids = Object.keys(profiles);
    if (cfg.kluis) { _aggregateArchives(ids); return; }        // kluisHaalArchief reads them
    if (ids.length === 0) { state.userLogs = []; state.userThreads = []; return; }
    // Alleen profielen herladen waarvan de lastSeen veranderd is (of nog niet gecached).
    const need = ids.filter(pid => {
        const c = _archiveCache[pid];
        return !c || c.lastSeen !== (profiles[pid].lastSeen || 0);
    });
    if (need.length === 0) { _aggregateArchives(ids); return; }
    Promise.all(need.map(pid =>
        cs2ReadArchive(cfg, pid).then(a => {
            _archiveCache[pid] = { lastSeen: profiles[pid].lastSeen || 0, logs: a.logs, threads: a.threads };
        }).catch(() => {})
    )).then(() => { _aggregateArchives(ids); if (cb) cb(); });
}

// 2. Fetch and Render cloud sync data on Mobile clients
function loadCloudUserData(isManual = false, metaRead) {
    const syncClient = isSyncClient();
    if (!syncClient || !syncClient.binId || !syncClient.pairingKey) return;
    if (syncClient.kluis && !inlogSleutel()) return kluisTeken();
    
    // Clear eventuele lopende retry timers
    if (retryTimeoutId) clearTimeout(retryTimeoutId);
    
    if (isManual) {
        showToast(`<i class="fa-solid fa-cloud-arrow-down fa-spin"></i> Refreshing data...`);
    }
    
    // Toon spinner-animaties op verversknoppen
    const btnSyncAll = document.getElementById("btn-sync-all");
    const btnMobRefresh = document.getElementById("btn-mobile-refresh");
    
    if (btnSyncAll) {
        const icon = btnSyncAll.querySelector("i");
        if (icon) icon.classList.add("fa-spin");
    }
    if (btnMobRefresh) {
        const icon = btnMobRefresh.querySelector("i");
        if (icon) icon.classList.add("fa-spin");
    }
    
    cs2ReadState(syncClient, metaRead)
        .then(doc => { processNormalizedCloudDoc(doc, syncClient, isManual); })
        .catch(err => {
            console.error("[USAGE DASHBOARD] Cloud sync error:", err);
            const btnSyncAll    = document.getElementById("btn-sync-all");
            const btnMobRefresh = document.getElementById("btn-mobile-refresh");
            if (btnSyncAll)    { const i = btnSyncAll.querySelector("i");    if (i) i.classList.remove("fa-spin"); }
            if (btnMobRefresh) { const i = btnMobRefresh.querySelector("i"); if (i) i.classList.remove("fa-spin"); }
            updateMobileSyncIndicator(false);
            if (isManual) showToast(`<i class="fa-solid fa-circle-exclamation" style="color: var(--accent-red);"></i> Sync failed: ${escapeHtmlSafe(err.message || err)}`);
            triggerSyncRetry();
        });
}

function triggerSyncRetry() {
    if (retryTimeoutId) clearTimeout(retryTimeoutId);
    
    // Maximaal 5 retries met toenemende wachttijden
    if (retryCount < 5) {
        retryCount++;
        const backoffMs = Math.min(60000, Math.pow(2, retryCount) * 2500);
        console.log(`[USAGE DASHBOARD] Cloud sync mislukt. Retry in ${backoffMs / 1000}s (Poging ${retryCount}/5)...`);
        retryTimeoutId = setTimeout(() => {
            loadCloudUserData(false);
        }, backoffMs);
    }
}

// Phone client: request PC to execute scraping remotely by writing trigger flag to Cloud Bin
let remoteRefreshInFlight = false;
// The meters on the server measure for the button only: opening the app never starts one.
const meterTileShown = () => Object.values(state.cloudProfiles || {}).some(p => p && p.meters);
const chromeSyncedAt = sync => (sync && sync.source !== "meter" && sync.lastSynced) || 0;
// asked: called when the server will answer. With all meters off nobody does, so then there is nothing to wait for.
function askMeters(m, at, fromButton, asked) {
    if (fromButton && m.meterKnop === true) {
        m.meterRefreshAt = at;
        if (meterTileShown()) asked();
    }
    return m;
}

function requestRemoteRefresh(metaRead, fromButton) {
    const syncClient = isSyncClient();
    if (!syncClient || !syncClient.binId || !syncClient.pairingKey || (syncClient.kluis && !inlogSleutel())) return;

    // Voorkom een burst: negeer extra klikken zolang een trigger nog loopt
    // (de "Ververs"- en "Sync"-knoppen doen hetzelfde — dubbel klikken
    // overbelaadt anders de relay en veroorzaakt "geen gecodeerde data").
    if (remoteRefreshInFlight) {
        showToast(`<i class="fa-solid fa-hourglass-half"></i> Sync already in progress…`);
        return;
    }
    remoteRefreshInFlight = true;
    setRefreshStatus("requesting");
    const askedAt = Date.now();
    showToast(`<i class="fa-solid fa-signal fa-fade"></i> Requesting remote PC sync...`);

    // Baseline: laatste sync-timestamps uit de huidige (geaggregeerde) state.
    // De fast-poll gebruikt deze om écht-verse data te detecteren i.p.v. te
    // vertrouwen op de refreshRequested-vlag (immuun voor caching/read-after-write).
    const baseline = {
        claude:  state.syncStatus?.claude?.lastSynced  || 0,
        chatgpt: chromeSyncedAt(state.syncStatus?.chatgpt),
        newest:  newestProfileSync(state.cloudProfiles),
        // With the tile of a meter on the screen, the button is done when the server has answered too.
        meterAskedAt: 0
    };

    const proceed = () => {
        setRefreshStatus("pc-seen");
        showToast(`<i class="fa-solid fa-spinner fa-spin"></i> PC received the request — scraping in progress…`);
        remoteRefreshInFlight = false; // trigger-fase klaar; fast-poll mag opnieuw getriggerd worden
        // Versie van dit apparaat meteen meepubliceren: als de sync straks mislukt, is op
        // de PC te zien welk apparaat het vroeg en op welke versie het draait.
        if (!syncClient.kluis) publishPwaPresence(true);       // there it goes along with every request
        startFastPollingForRemoteSync(baseline);
    };
    const failed = (err) => {
        remoteRefreshInFlight = false;
        setRefreshStatus("error");
        console.error("[USAGE DASHBOARD Remote Scrape] Failed:", err);
        showToast(`<i class="fa-solid fa-triangle-exclamation" style="color: var(--accent-red);"></i> Remote trigger failed.`);
    };

    if (syncClient.kluis) { kluisVervers(baseline, fromButton).then(proceed).catch(failed); return; }

    // V2 (Firebase): refresh-vlag in de meta-node (ETag) + legacy blob. ETag maakt
    // de write betrouwbaar, dus de aparte verificatie-read is niet meer nodig.
    if (cs2IsFirebase(syncClient)) {
        const writes = [
            cs2UpdateEnc(syncClient, "meta", (m) => {
                m.schema = CS2_SCHEMA; m.refreshRequested = true; m.refreshRequestedAt = askedAt;
                m.refreshClaimedBy = null; m.refreshClaimedAt = null; return askMeters(m, askedAt, fromButton, () => { baseline.meterAskedAt = askedAt; });
            }, 5, metaRead)
        ];
        if (CS2_WRITE_LEGACY) {
            writes.push(cs2UpdateEnc(syncClient, "data", (d) => { d.refreshRequested = true; d.refreshRequestedAt = Date.now(); return d; }));
        }
        Promise.all(writes).then(proceed).catch(failed);
        return;
    }

    // Legacy (npoint): enkel-blob read-modify-write.
    syncRelay(syncClient).read(syncClient.binId)
    .then(data => {
        if (!data || !data.data) throw new Error("Geen gecodeerde data gevonden.");
        const decryptedData = JSON.parse(CryptoSync.decrypt(data.data, syncClient.pairingKey));
        decryptedData.refreshRequested = true;
        decryptedData.refreshRequestedAt = Date.now();
        const encryptedStr = CryptoSync.encrypt(JSON.stringify(decryptedData), syncClient.pairingKey);
        return syncRelay(syncClient).write(syncClient.binId, { data: encryptedStr });
    })
    .then(proceed)
    .catch(failed);
}

// Refresh button on a PC: the overview also shows the cards of other PCs, so ask them to
// measure as well. This PC just measured itself, so it marks the request as already handled.
function requestRefreshFromOtherPcs(fromButton) {
    DB.get(["lt_sync_config"], (res) => {
        const config = res.lt_sync_config;
        if (!config || !config.enabled || !config.binId || !config.pairingKey || !cs2IsFirebase(config)) return;
        const reqTime = Date.now();
        DB.set({ lt_last_handled_refresh_at: reqTime });
        let asked = false;
        cs2UpdateEnc(config, "meta", (m) => {
            m.schema = CS2_SCHEMA; m.refreshRequested = true; m.refreshRequestedAt = reqTime;
            m.refreshClaimedBy = null; m.refreshClaimedAt = null; return askMeters(m, reqTime, fromButton, () => { asked = true; });
        }).then(() => {
            // The stream brings the new figures; one look after the wait tells whether the server answered at all.
            if (!asked) return;
            setTimeout(() => cs2ReadEnc(config, "meta").then(({ obj }) => {
                if (!((meterNumber(obj.meterAntwoordAt) || 0) >= reqTime)) showToast(NO_ANSWER_TOAST);
            }).catch(() => showToast(NO_ANSWER_TOAST)), NO_ANSWER_MS);
        }).catch(err => console.error("[USAGE DASHBOARD] Refresh request to other PCs failed:", err));
    });
}

/* ==========================================================================
   AANWEZIGHEID VAN KIJK-APPARATEN (PWA) — v0.27.2
   De extensie publiceert zijn versie in zijn eigen status-node, maar de PWA schreef
   nergens iets over zichzelf. Daardoor was op de PC niet te zien dat de telefoon nog op
   een oude versie draaide. Elke PWA schrijft nu een klein regeltje in de gedeelde
   meta-node: welk apparaat, welke versie, wanneer voor het laatst gezien.
   Bewust piepklein gehouden — meta wordt door de telefoon continu gestreamd.
   ========================================================================== */
const PWA_PRESENCE_INTERVAL_MS = 5 * 60 * 1000;
let _lastPresencePublish = 0;

function pwaDeviceId() {
    try {
        let id = localStorage.getItem("lt_pwa_device_id");
        if (!id) {
            id = "dev-" + Math.random().toString(36).slice(2, 8);
            localStorage.setItem("lt_pwa_device_id", id);
        }
        return id;
    } catch (e) { return "dev-unknown"; }
}

// Name is set only on the device itself (Settings → Sync → Device name).
function pwaDeviceName() {
    try { return (localStorage.getItem("lt_pwa_device_name") || "").trim().slice(0, 40); } catch (e) { return ""; }
}

function pwaDeviceLabel() {
    const ua = navigator.userAgent || "";
    if (/Android/i.test(ua))          return "Phone (Android)";
    if (/iPhone|iPad|iPod/i.test(ua)) return "Phone (iOS)";
    if (/Windows/i.test(ua))          return "PC (Windows)";
    if (/Macintosh/i.test(ua))        return "Mac";
    return "Browser";
}

function publishPwaPresence(force = false) {
    const cfg = isSyncClient();
    if (!cfg || !cs2IsFirebase(cfg)) return;
    const now = Date.now();
    if (!force && now - _lastPresencePublish < PWA_PRESENCE_INTERVAL_MS) return;
    _lastPresencePublish = now;
    if (cfg.kluis) { if (inlogSleutel()) kluisStuur().catch(() => {}); return; }

    cs2UpdateEnc(cfg, "meta", (m) => {
        if (!m.clients) m.clients = {};
        // Keep a name given in Settings → Sync.
        const own = { label: pwaDeviceLabel(), appVersion: APP_VERSION, lastSeen: now };
        const ownName = pwaDeviceName();
        if (ownName) own.name = ownName;
        m.clients[pwaDeviceId()] = own;
        // Apparaten die een week niet gezien zijn opruimen, anders groeit meta ongemerkt.
        Object.keys(m.clients).forEach((id) => {
            if (now - (m.clients[id].lastSeen || 0) > 7 * 24 * 60 * 60 * 1000) delete m.clients[id];
        });
        return m;
    }).catch(() => { /* aanwezigheid is nooit belangrijk genoeg om iets te laten falen */ });
}

const NO_ANSWER_TOAST = `<i class="fa-solid fa-triangle-exclamation" style="color: var(--accent-yellow);"></i> No answer. Showing older figures`;
const NO_ANSWER_MS = 90 * 1000;
let fastPollIntervalId = null;
let fastPollAttempts = 0;

function startFastPollingForRemoteSync(baseline) {
    if (fastPollIntervalId) clearInterval(fastPollIntervalId);
    fastPollAttempts = 0;
    // Baseline = timestamps van syncStatus *vóór* het verzoek; alleen wanneer
    // de cloud een nieuwere timestamp toont weten we dat de PC écht heeft
    // gescraped en gepusht (immuun voor caching / read-after-write races).
    const baselineClaude = (baseline && baseline.claude) || 0;
    const baselineChatgpt = (baseline && baseline.chatgpt) || 0;

    const btnSyncAll = document.getElementById("btn-sync-all");
    const btnMobRefresh = document.getElementById("btn-mobile-refresh");
    if (btnSyncAll) {
        const icon = btnSyncAll.querySelector("i");
        if (icon) icon.classList.add("fa-spin");
    }
    if (btnMobRefresh) {
        const icon = btnMobRefresh.querySelector("i");
        if (icon) icon.classList.add("fa-spin");
    }

    let meterAnswered = false;
    // Interne helper: verwerk een cloud-lees-resultaat en retourneer true als sync klaar is.
    function processPollResult(doc) {
        if (!doc) return false;
        const aggregated = (doc.profiles && Object.keys(doc.profiles).length)
            ? aggregateProfileSyncStatus(doc.profiles)
            : (doc.syncStatus || { claude: null, chatgpt: null });
        const cloudClaude  = aggregated.claude?.lastSynced  || 0;
        const cloudChatgpt = chromeSyncedAt(aggregated.chatgpt);
        const flagCleared  = !doc.refreshRequested;
        // Any PC with a newer measurement counts (v0.27.7): with two PCs on the same account the
        // card may show the other PC's figure, which made the phone wait for the slow path.
        const freshScrape  = cloudClaude > baselineClaude || cloudChatgpt > baselineChatgpt
            || newestProfileSync(doc.profiles) > ((baseline && baseline.newest) || 0);

        // Update status op basis van claim-veld zodat de gebruiker "PC seen it" ziet.
        if (doc.refreshClaimedBy && doc.refreshRequested) {
            setRefreshStatus("scraping");
        }

        const meterAskedAt = (baseline && baseline.meterAskedAt) || 0;
        // Both when both are on the screen. Nothing but meters: then there is no pc to wait for.
        const onlyMeters = meterTileShown() && !newestProfileSync(doc.profiles);
        meterAnswered = !meterAskedAt || doc.meterAnsweredAt >= meterAskedAt;
        if (meterAnswered && (onlyMeters || (flagCleared && freshScrape))) {
            state.cloudClients = doc.clients || {};
            if (doc.profiles && Object.keys(doc.profiles).length) {
                state.cloudProfiles = mergeNewerProfiles(state.cloudProfiles, doc.profiles);
                state.syncStatus   = aggregateProfileSyncStatus(state.cloudProfiles);
            } else {
                state.cloudProfiles = {};
                state.syncStatus = aggregated;
            }
            state.userSettings = normalizeUserSettings(doc.settings || state.userSettings);
            if (doc.dashboardConfig) state.dashboardConfig = normalizeDashboardConfig(doc.dashboardConfig);
            if (Array.isArray(doc.logs)) { state.userLogs = doc.logs; state.userThreads = doc.threads || []; }

            if (!Array.isArray(doc.logs)) refreshPwaArchives(updateUI);
            if (kluisAlleen()) kluisArchief(true);
            lastSyncTime = Date.now();
            updateUI();
            updateMobileSyncIndicator(true);
            setRefreshStatus("done");
            showToast(`<i class="fa-solid fa-circle-check" style="color: var(--accent-green);"></i> ${meterTileShown() ? "Data synced!" : "Data synced live from your PC!"}`);
            return true;
        }
        return false;
    }

    function stopSpinners() {
        if (btnSyncAll)   { const i = btnSyncAll.querySelector("i");   if (i) i.classList.remove("fa-spin"); }
        if (btnMobRefresh){ const i = btnMobRefresh.querySelector("i"); if (i) i.classList.remove("fa-spin"); }
    }

    fastPollIntervalId = setInterval(() => {
        fastPollAttempts++;

        // Na 36 pogingen (90s): schakel over naar trage poll (15s, max 5x) in plaats van stil stoppen.
        if (fastPollAttempts > 36) {
            clearInterval(fastPollIntervalId);
            fastPollIntervalId = null;
            stopSpinners();
            if (baseline && baseline.meterAskedAt && !meterAnswered) {        // no slow retries: the button asks again
                setRefreshStatus("idle");
                showToast(NO_ANSWER_TOAST);
                return;
            }
            setRefreshStatus("timeout");
            showToast(`<i class="fa-solid fa-triangle-exclamation" style="color: var(--accent-yellow);"></i> PC not responding yet — retrying slowly…`);

            let slowAttempts = 0;
            fastPollIntervalId = setInterval(() => {
                slowAttempts++;
                if (slowAttempts > 5) {
                    clearInterval(fastPollIntervalId);
                    fastPollIntervalId = null;
                    setRefreshStatus("error");
                    /* "PC not responding" alleen is niet te gebruiken: je weet niet of de PC
                       stil is of dat het verzoek nooit is aangekomen. Vertel daarom wanneer
                       de PC voor het laatst iets naar de cloud schreef. Recent = het verzoek
                       komt niet aan; lang geleden = de extensie ligt stil. */
                    cs2ReadState(isSyncClient())
                        .then((doc) => {
                            const profiles = (doc && doc.profiles) || {};
                            const newest = Object.values(profiles)
                                .reduce((max, p) => Math.max(max, (p && p.lastSeen) || 0), 0);
                            const detail = newest
                                ? `PC last wrote data ${formatTimeAgo(newest)}.`
                                : `No PC has ever written to this pairing.`;
                            showToast(`<i class="fa-solid fa-circle-xmark" style="color: var(--accent-red);"></i> PC not responding. ${detail}`);
                        })
                        .catch(() => showToast(`<i class="fa-solid fa-circle-xmark" style="color: var(--accent-red);"></i> PC not responding, and the cloud could not be read.`));
                    return;
                }
                setRefreshStatus("slow-polling");
                const syncClient = isSyncClient();
                cs2ReadState(syncClient)
                .then(doc => { if (processPollResult(doc)) { clearInterval(fastPollIntervalId); fastPollIntervalId = null; } })
                .catch(err => console.warn("[Remote Poll Slow] error:", err));
            }, 15000);
            return;
        }

        const syncClient = isSyncClient();
        cs2ReadState(syncClient)
        .then(doc => {
            if (processPollResult(doc)) {
                clearInterval(fastPollIntervalId);
                fastPollIntervalId = null;
            }
        })
        .catch(err => console.warn("[Remote Poll Wait] error:", err));
    }, 2500);
}


function updateMobileSyncIndicator(isSuccess) {
    const liveSyncHeader = document.querySelector(".header-sync-status");
    const statusDesc = document.getElementById("settings-mobile-sync-desc");
    const pulseDot = liveSyncHeader ? liveSyncHeader.querySelector(".pulse-dot") : null;
    const textSpan = liveSyncHeader ? liveSyncHeader.querySelector("span:not(.pulse-dot)") : null;
    
    const formattedTime = lastSyncTime ? new Date(lastSyncTime).toLocaleTimeString("en-GB", { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : "never";

    // De sync-pil in de kopbalk brengt je bij een fout naar het blok waar je het kunt
    // oplossen (versies + Force update). Eén keer koppelen; de handler kijkt zelf of
    // er op dat moment iets mis is.
    if (liveSyncHeader && !liveSyncHeader.dataset.wired) {
        liveSyncHeader.dataset.wired = "1";
        liveSyncHeader.addEventListener("click", () => {
            if (liveSyncHeader.dataset.failed === "1") openVersionsAndUpdateBlock();
        });
    }
    if (liveSyncHeader) {
        liveSyncHeader.dataset.failed = isSuccess ? "0" : "1";
        liveSyncHeader.style.cursor = isSuccess ? "" : "pointer";
        liveSyncHeader.title = isSuccess ? `Synced ${formattedTime}` : "Tap for versions and the update button";
        // Calm header: when all is well only a green dot shows; text only on failure.
        liveSyncHeader.classList.toggle("sync-ok", !!isSuccess);
    }

    if (isSuccess) {
        if (liveSyncHeader) {
            liveSyncHeader.style.background = "rgba(99, 102, 241, 0.08)";
            liveSyncHeader.style.borderColor = "rgba(99, 102, 241, 0.26)";
            liveSyncHeader.style.color = "var(--color-gemini)";
            if (textSpan) textSpan.innerText = `Sync: ${formattedTime}`;
            if (pulseDot) {
                pulseDot.style.backgroundColor = "var(--color-gemini)";
                pulseDot.style.boxShadow = "0 0 6px var(--color-gemini)";
            }
        }
        if (statusDesc) {
            statusDesc.textContent = `Last sync: ${formattedTime}`;
        }
    } else {
        if (liveSyncHeader) {
            liveSyncHeader.style.background = "rgba(239, 68, 68, 0.08)";
            liveSyncHeader.style.borderColor = "rgba(239, 68, 68, 0.26)";
            liveSyncHeader.style.color = "var(--accent-red)";
            if (textSpan) textSpan.innerText = "Sync Failed ›";
            if (pulseDot) {
                pulseDot.style.backgroundColor = "var(--accent-red)";
                pulseDot.style.boxShadow = "0 0 6px var(--accent-red)";
            }
        }
        if (statusDesc) {
            statusDesc.innerHTML = `<strong style="color: var(--accent-red); display: inline-flex; align-items: center; gap: 4px; margin-top: 8px;"><i class="fa-solid fa-circle-exclamation"></i> Retrying. Last sync: ${formattedTime}</strong><br><button type="button" id="btn-sync-failed-help" class="btn-small" style="margin-top: 8px; font-size: 0.72rem; padding: 4px 8px;"><i class="fa-solid fa-wrench"></i> Check versions &amp; update</button>`;
            const helpBtn = document.getElementById("btn-sync-failed-help");
            if (helpBtn) helpBtn.addEventListener("click", openVersionsAndUpdateBlock);
        }
    }
}

function logSync(message) {
    console.log("[USAGE DASHBOARD App Sync Log]", message);
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get(["lt_sync_logs"], (res) => {
            const logs = res.lt_sync_logs || [];
            const timeStr = new Date().toLocaleTimeString("en-GB");
            logs.unshift(`[${timeStr}] ${message}`);
            if (logs.length > 50) logs.pop();
            chrome.storage.local.set({ lt_sync_logs: logs });
        });
    }
}

// 3. Upload desktop state to cloud sync bin
function pushUserDataToCloud() {
    if (isSyncClient()) return;

    DB.get(["lt_sync_config", "lt_profile_id", "lt_profile_label"], (res) => {
        const config = res.lt_sync_config;
        if (!config || !config.enabled || !config.binId || !config.pairingKey) {
            logSync("[Cloud Sync App] Overslaan: Geen actieve mobiele koppeling geconfigureerd.");
            return;
        }

        const profileId    = res.lt_profile_id    || "default";
        const profileLabel = res.lt_profile_label || "Profile";
        const syncStatus   = state.syncStatus || {};
        logSync(`[Cloud Sync App] Upload started (profile: ${profileLabel}, bin: ${config.binId})...`);

        // ---- V2 (Firebase): gesplitste nodes — status + archive + meta(refresh clear) + legacy ----
        if (cs2IsFirebase(config)) {
            const writes = [
                cs2UpdateEnc(config, `status/${profileId}`, (s) => {
                    s.label = profileLabel; s.syncStatus = syncStatus; s.lastSeen = Date.now();
                    s.pcOnline = true; delete s.lastError; return s;
                }),
                cs2PutEnc(config, `archive/${profileId}`, {
                    logs: cs2PruneLogs(state.userLogs || []), threads: state.userThreads || []
                }),
                cs2UpdateEnc(config, "meta", (m) => {
                    m.schema = CS2_SCHEMA; m.refreshRequested = false; return m;  // keep refreshRequestedAt (v0.28.0)
                })
            ];
            if (CS2_WRITE_LEGACY) {
                writes.push(cs2UpdateEnc(config, "data", cs2LegacyBlobMutator(profileId, profileLabel, syncStatus)));
            }
            Promise.all(writes)
                .then(() => logSync(`[Cloud Sync App] V2 upload ok (profile: ${profileLabel}).`))
                .catch(err => logSync(`[Cloud Sync App FOUT] V2 upload mislukt: ${err.message || err}`));
            return;
        }

        // ---- Legacy (npoint): enkel-blob read-modify-write ----
        const relay = syncRelay(config);
        relay.read(config.binId).then(existing => {
            let cloudDoc = {};
            if (existing && existing.data) {
                try {
                    cloudDoc = JSON.parse(CryptoSync.decrypt(existing.data, config.pairingKey));
                } catch (e) {
                    logSync(`[Cloud Sync App] Waarschuwing: bestaande data onleesbaar (${e.message}). Nieuw document.`);
                }
            }
            if (!cloudDoc.profiles) cloudDoc.profiles = {};
            cloudDoc.profiles[profileId] = { label: profileLabel, syncStatus: syncStatus, lastSeen: Date.now() };
            cloudDoc.logs               = state.userLogs     || [];
            cloudDoc.threads            = state.userThreads  || [];
            cloudDoc.settings           = state.userSettings || {};
            cloudDoc.syncStatus         = syncStatus;
            cloudDoc.refreshRequested   = false;
            cloudDoc.refreshRequestedAt = null;
            // cloudDoc.dashboardConfig blijft bewust ongemoeid (gedeelde config).
            const encryptedStr = CryptoSync.encrypt(JSON.stringify(cloudDoc), config.pairingKey);
            return relay.write(config.binId, { data: encryptedStr });
        })
        .then(() => {
            logSync(`[Cloud Sync App] Successfully uploaded (profile: ${profileLabel}).`);
        })
        .catch(err => {
            logSync(`[Cloud Sync App FOUT] Upload mislukt: ${err.message || err}`);
        });
    });
}

// 4. Render sync status inside Desktop Settings tab
function renderMobileSyncSettings() {
    if (isSyncClient()) return;
    
    const connectionStatus = document.getElementById("sync-connection-status");
    const setupActions = document.getElementById("sync-setup-actions");
    const activeInfo = document.getElementById("sync-active-info");
    const pairingKeyInput = document.getElementById("sync-pairing-key");
    const pwaLink = document.getElementById("sync-pwa-link");
    
    if (!connectionStatus) return;
    
    DB.get(["lt_sync_config", "lt_pwa_host", "lt_profile_id", "lt_profile_label"], (res) => {
        const config = res.lt_sync_config;
        const myProfileId    = res.lt_profile_id    || null;
        const myProfileLabel = res.lt_profile_label || "";

        // Vul profiel-naam velden (setup + active-state versie) altijd in
        ["sync-profile-label", "sync-profile-label-active"].forEach(id => {
            const el = document.getElementById(id);
            if (el && myProfileLabel) el.value = myProfileLabel;
        });

        if (config && config.enabled) {
            connectionStatus.className = "badge badge-success";
            connectionStatus.innerHTML = `<i class="fa-solid fa-cloud"></i> Active`;
            setupActions.style.display = "none";
            activeInfo.style.display = "block";

            pairingKeyInput.value = config.pairingKey;

            // Configureerbare host (default = publieke GitHub Pages). Strip trailing slashes.
            const hostUrl = (res.lt_pwa_host || DEFAULT_PWA_HOST).replace(/\/+$/, "");
            const providerParam = (config.provider && config.provider !== "npoint") ? `&provider=${config.provider}` : "";
            const fullPwaUrl = `${hostUrl}/index.html?key=${config.pairingKey}&bin=${config.binId}${providerParam}`;
            pwaLink.href = fullPwaUrl;
            const hostLabel = hostUrl.replace(/^https?:\/\//, "");
            pwaLink.innerHTML = `${escapeHtmlSafe(hostLabel)} <i class="fa-solid fa-up-right-from-square"></i>`;
            document.getElementById("sync-qrcode").innerHTML = pairingQrSvg(fullPwaUrl);

            // Vul het bewerkbare host-veld
            const hostInput = document.getElementById("sync-pwa-host");
            if (hostInput) hostInput.value = hostUrl;

            // Render actieve profielen-lijst
            const profilesContainer = document.getElementById("sync-active-profiles");
            if (profilesContainer) {
                const profiles = state.cloudProfiles || {};
                const ids = Object.keys(profiles);
                if (ids.length === 0) {
                    profilesContainer.innerHTML = `<p style="font-size:0.75rem; color:var(--text-muted);">No other profiles have synced yet.</p>`;
                } else {
                    const now = Date.now();
                    profilesContainer.innerHTML = ids.map(id => {
                        const p = profiles[id];
                        const isMe = id === myProfileId;
                        const label = p.label || id;
                        const timeAgo = formatTimeAgo(p.lastSeen);
                        const stale = (now - (p.lastSeen || 0)) > 6 * 60 * 60 * 1000;
                        const claudePct = p.syncStatus?.claude?.pctRemaining;
                        const chatgptPct = p.syncStatus?.chatgpt?.pctRemaining5h;
                        const dot = stale ? "⚫" : (claudePct !== undefined && claudePct < 20 ? "🔴" : claudePct !== undefined && claudePct < 50 ? "🟡" : "🟢");
                        return `<div class="profile-list-item${isMe ? " this-device" : ""}">
                            <div>
                                <div class="profile-name">${dot} ${escapeHtmlSafe(label)}${isMe ? " <span style='font-size:0.65rem;color:var(--color-gemini);font-weight:400;'>(this device)</span>" : ""}</div>
                                <div class="profile-meta">
                                    Last seen: ${timeAgo}
                                    ${claudePct !== undefined ? ` · Claude: ${escapeHtmlSafe(claudePct)}%` : ""}
                                    ${chatgptPct !== undefined ? ` · ChatGPT: ${escapeHtmlSafe(chatgptPct)}%` : ""}
                                </div>
                            </div>
                        </div>`;
                    }).join("");
                }
            }
        } else {
            connectionStatus.className = "badge";
            connectionStatus.innerText = "Not Paired";
            setupActions.style.display = "block";
            activeInfo.style.display = "none";
            pairingKeyInput.value = "";
        }
    });
}

// 5. Generate secure Cloud pairing bin
function generateMobileSync() {
    const btn = document.getElementById("btn-generate-sync");
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Koppelcode genereren...`;
    
    const pairingKey = "LT-" + Math.random().toString(36).substring(2, 8).toUpperCase();
    
    const initialData = {
        logs: state.userLogs,
        threads: state.userThreads,
        settings: state.userSettings,
        syncStatus: state.syncStatus
    };
    
    const encryptedStr = CryptoSync.encrypt(JSON.stringify(initialData), pairingKey);

    // Lees de gekozen provider uit de selector (default = npoint).
    const providerSelect = document.getElementById("sync-provider-select");
    const providerId = (providerSelect && SYNC_PROVIDERS[providerSelect.value]) ? providerSelect.value : "npoint";

    SYNC_PROVIDERS[providerId].createBin({ data: encryptedStr })
    .then(binId => {
        const syncConfig = {
            enabled: true,
            pairingKey: pairingKey,
            binId: binId,
            provider: providerId
        };

        DB.set({ lt_sync_config: syncConfig }, () => {
            btn.disabled = false;
            btn.innerHTML = `<i class="fa-solid fa-key"></i> Genereer Koppelcode`;
            showToast(`<i class="fa-solid fa-circle-check" style="color: var(--accent-green);"></i> Pairing code generated!`);
            renderMobileSyncSettings();
        });
    })
    .catch(err => {
        console.error("[USAGE DASHBOARD] Genereren sync mislukt:", err);
        btn.disabled = false;
        btn.innerHTML = `<i class="fa-solid fa-key"></i> Genereer Koppelcode`;
        alert("Could not generate a pairing code. Check your internet connection and try again.");
    });
}

// 5b. Save profile label (stored in chrome.storage.local for extension, localStorage for PWA)
function saveProfileLabel() {
    // Beide inputs (setup-state en active-state) kunnen triggeren
    const input = document.getElementById("sync-profile-label") || document.getElementById("sync-profile-label-active");
    if (!input) return;
    const label = input.value.trim() || "Profile";

    // In extensiemodus: hernoem ook de huidige dashboardgebruiker zodat
    // display-username en lt_current_user synchroon lopen met het profiellabel.
    const doSave = () => {
        DB.set({ lt_profile_label: label }, () => {
            showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Profile name saved: "${escapeHtmlSafe(label)}"`);
            renderMobileSyncSettings();
            renderProfileBar();
            const usernameEl = document.getElementById("display-username");
            if (usernameEl) usernameEl.innerText = label;
            // Push nieuwe naam naar Firebase zodat andere profielen hem meteen zien
            pushUserDataToCloud();
        });
    };

    if (DB.isExtension && state.currentUser && state.currentUser !== label) {
        // Hernoem de gebruiker in lt_users en update lt_current_user
        DB.get(["lt_users"], (res) => {
            const users = res.lt_users || {};
            if (users[state.currentUser] && !users[label]) {
                users[label] = users[state.currentUser];
                delete users[state.currentUser];
            } else if (!users[label]) {
                users[label] = createDefaultUserProfile(null);
            }
            DB.set({ lt_users: users, lt_current_user: label }, () => {
                state.currentUser = label;
                doSave();
            });
        });
    } else {
        doSave();
    }
}

// 5c. Join an existing sync bin from a second Chrome profile
// Werkt hetzelfde als mobile pairing: sla config op en herlaad.
function joinExistingSync(urlOrCode) {
    try {
        let key = null, bin = null, provider = "npoint";
        if (urlOrCode.startsWith("http://") || urlOrCode.startsWith("https://")) {
            const url = new URL(urlOrCode);
            key = url.searchParams.get("key");
            bin = url.searchParams.get("bin");
            provider = url.searchParams.get("provider") || "npoint";
        } else {
            const params = new URLSearchParams(urlOrCode.includes("?") ? urlOrCode.split("?")[1] : urlOrCode);
            key = params.get("key");
            bin = params.get("bin");
            provider = params.get("provider") || "npoint";
        }
        if (!key || !bin) {
            alert("Invalid URL. Make sure it contains 'key' and 'bin' parameters.");
            return;
        }
        const config = { enabled: true, pairingKey: key, binId: bin, provider };
        DB.get(["lt_sync_config"], (res) => {
            if (!mayReplacePairing(res.lt_sync_config, config)) return;
            DB.set({ lt_sync_config: config }, () => {
                showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Joined sync! This Chrome profile will now push its data to the shared bin.`);
                renderMobileSyncSettings();
            });
        });
    } catch (e) {
        alert("Could not parse the URL. Please paste the full pairing URL.");
    }
}

// 6. Disable Mobile sync setup
function disableMobileSync() {
    if (confirm("Are you sure you want to disable mobile sync? All paired phones lose access immediately.")) {
        DB.set({ lt_sync_config: null }, () => {
            showToast(`<i class="fa-solid fa-link-slash"></i> Sync disabled.`);
            renderMobileSyncSettings();
        });
    }
}

// 7. Render tailored responsive dashboard interface for mobile client
function applyMobileSyncUI() {
    const syncActions = document.querySelector(".header-sync-actions");
    if (syncActions) {
        syncActions.style.display = "flex";
        // Verberg de directe scrape links op mobiel
        syncActions.querySelectorAll(".sync-shortcut-icon").forEach(el => el.style.display = "none");
    }
    const siteLinks = document.querySelector(".psm-site-links");
    if (siteLinks) siteLinks.style.display = "none";
    
    const refreshAllBtn = document.getElementById("btn-sync-all");
    if (refreshAllBtn) {
        refreshAllBtn.style.display = "flex";
        refreshAllBtn.title = "Refresh cloud data";
    }

    const settingsLimitsForm = document.getElementById("settings-limits-form");
    if (settingsLimitsForm) {
        settingsLimitsForm.querySelectorAll("input, button").forEach(el => el.disabled = true);
    }
    
    const clearAllBtn = document.getElementById("btn-clear-all");
    if (clearAllBtn) clearAllBtn.disabled = true;
    
    const importBtn = document.getElementById("btn-trigger-import");
    if (importBtn) importBtn.disabled = true;
    
    const clearRecentBtn = document.getElementById("btn-clear-recent");
    if (clearRecentBtn) clearRecentBtn.style.display = "none";
    
    const mobSyncPanel = document.getElementById("settings-mobile-sync-panel");
    if (mobSyncPanel) mobSyncPanel.style.display = "none";
    
    const usernameEl = document.getElementById("display-username");
    if (usernameEl) usernameEl.innerText = "Mobile";
    
    const logoutBtn = document.getElementById("btn-logout");
    if (logoutBtn) {
        logoutBtn.innerHTML = `<i class="fa-solid fa-link-slash"></i> Unpair`;
        logoutBtn.replaceWith(logoutBtn.cloneNode(true)); // verwijder oude listeners
        document.getElementById("btn-logout").addEventListener("click", (e) => {
            e.preventDefault();
            if (confirm("Are you sure you want to unpair this mobile device?")) {
                localStorage.removeItem("lt_sync_client_config");
                localStorage.removeItem("lt_users");
                CookieStorage.remove("lt_sync_client_config");
                inlogVergeet();
                kluisVergeet();
                window.location.reload();
            }
        });
    }
    
    document.getElementById("settings-scraper").hidden = true;
    const clientPanel = document.getElementById("settings-client-sync");
    clientPanel.hidden = false;
    const nameInput = document.getElementById("client-device-name");
    const nameSave = document.getElementById("btn-save-device-name");
    if (nameInput && nameSave && !nameSave.dataset.bound) {
        nameSave.dataset.bound = "1";
        nameInput.value = pwaDeviceName();
        nameInput.placeholder = pwaDeviceLabel();
        // First run: fill in a default (phone model on Android, else the device type).
        if (!pwaDeviceName()) {
            const uad = navigator.userAgentData;
            const modelP = (uad && uad.getHighEntropyValues) ? uad.getHighEntropyValues(["model"]).then(v => v.model || "").catch(() => "") : Promise.resolve("");
            modelP.then((model) => {
                if (pwaDeviceName()) return;
                const def = (model ? `${model} (${pwaDeviceLabel().replace(/^Phone \(|\)$/g, "")})` : pwaDeviceLabel()).slice(0, 40);
                try { localStorage.setItem("lt_pwa_device_name", def); } catch (e) {}
                nameInput.value = def;
                publishPwaPresence(true);
            });
        }
        nameSave.addEventListener("click", () => {
            try { localStorage.setItem("lt_pwa_device_name", nameInput.value.trim().slice(0, 40)); } catch (e) {}
            publishPwaPresence(true);
            setTimeout(renderSyncDevices, 1500);
            showToast(`<i class="fa-solid fa-check"></i> Saved`);
        });
    }
    // Phone pairing from a paired PWA: same link as the extension's QR, built only when opened.
    const pairPhone = document.getElementById("client-pair-phone");
    if (pairPhone && !pairPhone.dataset.bound) {
        pairPhone.dataset.bound = "1";
        pairPhone.addEventListener("toggle", () => {
            const qrEl = document.getElementById("client-pair-qr");
            const cfg = isSyncClient();
            if (!pairPhone.open || !qrEl || !cfg?.pairingKey || !cfg?.binId) {
                if (qrEl) qrEl.innerHTML = "";
                document.getElementById("client-login-code").hidden = true;
                document.getElementById("client-login-qr").innerHTML = "";
                return;
            }
            const params = new URLSearchParams({ key: cfg.pairingKey, bin: cfg.binId });
            if (cfg.provider && cfg.provider !== "npoint") params.set("provider", cfg.provider);
            const loginKey = inlogSleutel();
            // The camera opens the first code as a page, so the login key is in its own code, for the scanner in the app.
            qrEl.innerHTML = pairingQrSvg(`${DEFAULT_PWA_HOST.replace(/\/+$/, "")}/index.html${cfg.kluis ? "" : `?${params}`}`);
            document.getElementById("client-login-code").hidden = !loginKey;
            if (cfg.kluis) document.querySelector("#client-login-code p").textContent = "Then scan this in the app";     // that is enough there
            document.getElementById("client-login-qr").innerHTML = loginKey ? pairingQrSvg(`usage-login:${cfg.kluis ? "" : `?${params}`}#lk=${loginKey}`) : "";
        });
    }
    const devicesBox = document.getElementById("sync-devices-box");
    if (devicesBox && devicesBox.parentElement !== clientPanel) {
        clientPanel.appendChild(devicesBox);
        renderBuildInfoStrip();
        renderSyncDevices();
    }

    const liveSyncHeader = document.querySelector(".header-sync-status");
    if (liveSyncHeader) {
        liveSyncHeader.style.background = "rgba(99, 102, 241, 0.08)";
        liveSyncHeader.style.borderColor = "rgba(99, 102, 241, 0.26)";
        liveSyncHeader.style.color = "var(--color-gemini)";
        liveSyncHeader.querySelector("span:not(.pulse-dot)").innerText = "Cloud Sync";
        liveSyncHeader.classList.add("sync-ok");
        liveSyncHeader.querySelector(".pulse-dot").style.backgroundColor = "var(--color-gemini)";
        liveSyncHeader.querySelector(".pulse-dot").style.boxShadow = "0 0 6px var(--color-gemini)";
    }
}

/* ==========================================================================
   QR CODE SCANNER (Mobiele koppeling via camera)
   Gebruikt BarcodeDetector API (Chrome Android) voor live scan.
   Valt terug op file-input + BarcodeDetector voor iOS / andere browsers.
   ========================================================================== */
let _qrStream = null;
let _qrAnimFrame = null;
let _qrOpening = 0;       // number of this opening; closing takes the next one, so a camera that comes later is stopped

function initQRScanner() {
    const btnOpen = document.getElementById("btn-open-qr-scanner");
    const btnClose = document.getElementById("btn-close-qr-scanner");
    const fileInput = document.getElementById("qr-file-input");

    if (btnOpen) btnOpen.addEventListener("click", openQRScanner);
    if (btnClose) btnClose.addEventListener("click", closeQRScanner);
    window.addEventListener("popstate", closeQRScanner);
    window.addEventListener("pagehide", closeQRScanner);
    document.addEventListener("visibilitychange", () => {
        // Taking a photo hides the page as well; the camera is off then and the window waits for the photo.
        if (document.visibilityState === "hidden" && document.getElementById("qr-file-fallback").style.display !== "block") closeQRScanner();
    });
    if (fileInput) fileInput.addEventListener("change", handleQRFileInput);

    // Draai chevron-icoon van <details> open/dicht
    const details = document.querySelector("#mobile-pairing-section details");
    const icon = document.getElementById("pairing-details-icon");
    if (details && icon) {
        details.addEventListener("toggle", () => {
            icon.style.transform = details.open ? "rotate(90deg)" : "rotate(0deg)";
        });
    }
}

// Reads the QR code in a picture or a camera image: async source => text, or undefined without a code. The browser's own
// reader, or else (Safari on iPhone) lib/jsQR-1.4.0.js, loaded only then.
let _qrReader = null;
function qrReader() {
    return _qrReader || (_qrReader = (async () => {
        const own = typeof BarcodeDetector !== "undefined" && await BarcodeDetector.getSupportedFormats().catch(() => []);
        if (own && own.includes("qr_code")) {
            const detector = new BarcodeDetector({ formats: ["qr_code"] });
            return async source => {
                const texts = (await detector.detect(source)).map(c => c.rawValue);
                return texts.find(t => inlogUitLink(t)) || texts[0];      // "Add a phone" shows two codes close together
            };
        }
        await new Promise((ok, fail) => {
            const script = document.createElement("script");
            script.src = "lib/jsQR-1.4.0.js";
            script.onload = ok;
            script.onerror = () => { script.remove(); fail(new Error("reader")); };
            document.head.appendChild(script);
        });
        const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
        // jsQR misses a code at one size and reads it at another (measured), so a photo is tried at every size and the
        // camera takes the next size with each image.
        const sizes = [1000, 800, 1280, 640];
        let turn = 0;
        return async source => {
            const video = !!source.videoWidth, w = source.videoWidth || source.naturalWidth, h = source.videoHeight || source.naturalHeight;
            if (!w || !h) return;
            for (const size of video ? [sizes[turn++ % sizes.length]] : [...sizes, 2000]) {
                const scale = size / Math.max(w, h);
                canvas.width = Math.round(w * scale);
                canvas.height = Math.round(h * scale);
                ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
                const code = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" });
                if (code && code.data) return code.data;
            }
        };
    })().catch(e => { _qrReader = null; throw e; }));
}

// The first code of "Add a phone" does nothing on a device that already has that pairing.
function qrIsOwnPairing(text) {
    const paired = isSyncClient();
    if (!paired || paired.kluis || inlogUitLink(text)) return false;
    const params = new URLSearchParams(text.split("#")[0].split("?").pop());
    if (!samePairing(paired, { pairingKey: params.get("key"), binId: params.get("bin"), provider: params.get("provider") })) return false;
    setQRScannerMsg("Scan the other code", true);
    return true;
}

function openQRScanner() {
    const modal = document.getElementById("qr-scanner-modal");
    if (!modal) return;
    closeQRScanner();
    const opening = _qrOpening;
    modal.style.display = "flex";
    document.getElementById("qr-file-fallback").style.display = "none";

    setQRScannerMsg("Point your camera at the QR code shown on your PC.");

    // Probeer camera te openen
    (navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }) : Promise.reject(new Error("camera")))
        .then(stream => {
            if (_qrOpening !== opening) { stream.getTracks().forEach(t => t.stop()); return; }
            _qrStream = stream;
            const video = document.getElementById("qr-video");
            video.srcObject = stream;
            video.style.display = "block";
            video.addEventListener("loadedmetadata", () => startLiveQRScan(video, stream), { once: true });
        })
        .catch(() => {
            if (_qrOpening !== opening) return;
            // Camera geweigerd of niet beschikbaar — toon file-fallback
            closeQRScanner();
            modal.style.display = "flex";
            document.getElementById("qr-video").style.display = "none";
            document.getElementById("qr-file-fallback").style.display = "block";
            document.getElementById("qr-scanner-msg").textContent = "Camera access denied. Take a photo instead:";
        });
}

function startLiveQRScan(video, stream) {
    const next = () => { if (_qrStream === stream) _qrAnimFrame = requestAnimationFrame(scan); };
    const scan = () => {
        if (_qrStream !== stream) return; // Scanner gesloten
        qrReader().then(read => read(video)).then(text => {
            if (_qrStream !== stream) return;
            if (text && !qrIsOwnPairing(text)) handleQRResult(text);
            else next();
        }).catch(e => {
            if (_qrStream !== stream) return;
            if (e.message !== "reader") return next();
            closeQRScanner();
            showToast(`<i class="fa-solid fa-circle-exclamation" style="color:var(--accent-red)"></i> No connection. Try again`);
        });
    };
    next();
}

function handleQRFileInput(e) {
    const file = e.target.files[0];
    if (!file) return;
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
        qrReader().then(read => read(img)).then(text => {
            if (!text) setQRScannerMsg("⚠️ No QR code found in the photo. Try again with better lighting.", true);
            else if (!qrIsOwnPairing(text)) handleQRResult(text);
        }).catch(() => setQRScannerMsg("⚠️ Could not read the photo. Try again.", true)).finally(() => URL.revokeObjectURL(url));
    };
    img.onerror = () => { URL.revokeObjectURL(url); setQRScannerMsg("⚠️ Could not read the photo. Try again.", true); };
    img.src = url;
    e.target.value = "";    // the same photo can be chosen again
}

function handleQRResult(rawUrl) {
    closeQRScanner();
    if (kluisAlleen()) {
        const sleutel = inlogUitLink(rawUrl);
        if (sleutel) kluisNieuweSleutel(sleutel);
        else showToast(`<i class="fa-solid fa-circle-exclamation" style="color:var(--accent-red)"></i> Paste the login link`);
        return;
    }

    try {
        let key = null, bin = null, provider = "npoint";

        if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
            const url = new URL(rawUrl);
            key = url.searchParams.get("key");
            bin = url.searchParams.get("bin");
            provider = url.searchParams.get("provider") || "npoint";
        } else {
            const params = new URLSearchParams(rawUrl.split("#")[0].split("?").pop());
            key = params.get("key");
            bin = params.get("bin");
            provider = params.get("provider") || "npoint";
        }

        // Only the login key is new: no reload.
        const paired = isSyncClient();
        if (inlogUitLink(rawUrl) && (paired ? !key || samePairing(paired, { pairingKey: key, binId: bin, provider }) : !key)) {
            if (paired) { inlogNeemSleutel(rawUrl); loadCloudUserData(); }
            else kluisNieuweSleutel(inlogUitLink(rawUrl), "Pair this device first.");
            return;
        }

        if (!key || !bin) {
            showToast(`<i class="fa-solid fa-circle-exclamation" style="color:var(--accent-red)"></i> Invalid QR code — not a pairing link.`);
            return;
        }

        const config = { pairingKey: key, binId: bin, provider, enabled: true };
        const current = isSyncClient();
        if (!mayReplacePairing(current, config)) return;
        inlogNeemSleutel(rawUrl, otherPairing(current, config), true);
        localStorage.setItem("lt_sync_client_config", JSON.stringify(config));
        CookieStorage.set("lt_sync_client_config", config);

        showToast(`<i class="fa-solid fa-circle-check" style="color:var(--accent-green)"></i> Pairing…`);
        setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
        showToast(`<i class="fa-solid fa-circle-exclamation" style="color:var(--accent-red)"></i> Could not process QR code.`);
    }
}

// Every way out of the window comes here: Cancel, a code, an error, back and hiding the page.
function closeQRScanner() {
    _qrOpening++;
    const modal = document.getElementById("qr-scanner-modal");
    if (modal) modal.style.display = "none";

    // Stop camera stream
    if (_qrStream) {
        _qrStream.getTracks().forEach(t => t.stop());
        _qrStream = null;
    }
    if (_qrAnimFrame) {
        cancelAnimationFrame(_qrAnimFrame);
        _qrAnimFrame = null;
    }

    const video = document.getElementById("qr-video");
    if (video) { video.srcObject = null; }

    // Reset file input zodat dezelfde foto opnieuw gekozen kan worden
    const fileInput = document.getElementById("qr-file-input");
    if (fileInput) fileInput.value = "";
}

function setQRScannerMsg(text, isError = false) {
    const msg = document.getElementById("qr-scanner-msg");
    if (msg) {
        msg.textContent = text;
        msg.style.color = isError ? "var(--accent-red)" : "rgba(var(--fg-rgb), 0.55)";
    }
}
