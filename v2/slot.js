/* Only in the trial: v2/server.mjs puts this file in front of app.js, in the same answer. So it holds from the first line,
   also when the app stops halfway. */
(() => {
    // Nothing but reading goes to another address, whatever asks for it.
    const echt = window.fetch.bind(window);
    window.fetch = (vraag, opties = {}) => {
        const wijze = (opties.method || (vraag instanceof Request ? vraag.method : "GET")).toUpperCase();
        const elders = new URL(vraag instanceof Request ? vraag.url : vraag, location.href).origin !== location.origin;
        return elders && !["GET", "HEAD"].includes(wijze) ? Promise.reject(new Error("Trial: read only")) : echt(vraag, opties);
    };
    // A cookie belongs to the host name, not to the port: the browser would hand the pairing key to every other service on
    // this server. So no cookie is set or read here, and one that is already there goes. localStorage does keep to the port.
    for (const naam of ["lt_sync_client_config", "lt_kluis_alleen"]) document.cookie = naam + "=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;SameSite=Strict;Secure";
    Object.defineProperty(document, "cookie", { get: () => "", set() {} });
})();
