/* Only in the trial: v2/server.mjs puts this file in front of app.js, in the same answer. So it holds from the first line,
   also when the app stops halfway. */
(() => {
    // Nothing but reading goes to another address, whatever asks for it. With "inloggen" on at the server (V2_INLOGGEN, set by
    // v2/server.mjs in front of this) one exception: the encrypted login message in meta, never without the version it was
    // read at. proef.js sees to it that nothing else in meta changes.
    const echt = window.fetch.bind(window);
    window.fetch = (vraag, opties = {}) => {
        const wijze = (opties.method || (vraag instanceof Request ? vraag.method : "GET")).toUpperCase();
        const url = new URL(vraag instanceof Request ? vraag.url : vraag, location.href), elders = url.origin !== location.origin;
        const login = V2_INLOGGEN && wijze === "PUT" && url.origin === new URL(FIREBASE_DB_URL).origin && /^\/profiles\/[^/]+\/meta\.json$/.test(url.pathname) && new Headers(opties.headers).has("if-match");
        return elders && !login && !["GET", "HEAD"].includes(wijze) ? Promise.reject(new Error("Trial: read only")) : echt(vraag, opties);
    };
    // A cookie belongs to the host name, not to the port: the browser would hand the pairing key to every other service on
    // this server. So no cookie is set or read here, and one that is already there goes. localStorage does keep to the port.
    for (const naam of ["lt_sync_client_config", "lt_kluis_alleen"]) document.cookie = naam + "=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;SameSite=Strict;Secure";
    Object.defineProperty(document, "cookie", { get: () => "", set() {} });
})();
