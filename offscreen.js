/* Keeps one live connection (Server-Sent Events) to the shared meta node.
   A service worker cannot hold such a stream open, an offscreen document can.
   Every change to meta wakes the service worker, which decides whether a
   refresh was requested. The 30s alarm poll stays as a fallback. */
let source = null;
let watchedUrl = null;
let lastEventAt = 0;

// Firebase sends a keep-alive every ~30s. A stream that stays silent much longer is
// dead without being closed (seen 29-11-2026: open for hours, no events at all), so
// refresh requests only arrived on the 30s alarm. The alarm's META_WATCH checks this.
const STREAM_SILENT_MS = 75 * 1000;

function notifyChanged() {
    lastEventAt = Date.now();
    chrome.runtime.sendMessage({ type: "META_CHANGED" }).catch(() => {});
}

function openStream(url) {
    if (source) source.close();
    watchedUrl = url;
    lastEventAt = Date.now();
    source = new EventSource(watchedUrl);
    source.addEventListener("put", notifyChanged);
    source.addEventListener("patch", notifyChanged);
    source.addEventListener("keep-alive", () => { lastEventAt = Date.now(); });
    source.onopen = () => { lastEventAt = Date.now(); };
    source.onerror = () => {};  // EventSource reconnects by itself
}

chrome.runtime.onMessage.addListener((message) => {
    if (message.type !== "META_WATCH") return;
    const alive = source && source.readyState !== EventSource.CLOSED
        && Date.now() - lastEventAt < STREAM_SILENT_MS;
    if (message.url === watchedUrl && alive) return;
    openStream(message.url);
});
