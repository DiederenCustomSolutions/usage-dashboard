/* Only in the trial: v2/server.mjs puts this file in front of app.js, in the same answer. So it holds from the first line,
   also when the app stops halfway. */
(() => {
    // Nothing but reading goes to another address, whatever asks for it. With "inloggen" on at the server (V2_INLOGGEN, set by
    // v2/server.mjs in front of this) one exception: one login message in meta, checked here on what it says.
    // And what a person with an own key asks, or a device that opens an invite, at an address of its own (keurEigen).
    const echt = window.fetch.bind(window), nee = () => { throw new Error("Trial: read only"); };
    const META = /^\/profiles\/([^/]+)\/meta\.json$/, gelezen = new Map();      // version: what the database said, the last few
    const isMeta = url => V2_INLOGGEN && url.origin === new URL(FIREBASE_DB_URL).origin && META.test(url.pathname);
    async function lees(vraag, opties) {
        const r = await echt(vraag, opties), versie = r.headers.get("etag");
        if (r.ok && versie) {
            gelezen.delete(versie);
            gelezen.set(versie, r.clone().text().catch(() => ""));
            if (gelezen.size > 5) gelezen.delete(gelezen.keys().next().value);
        }
        return r;
    }

    const isObject = x => x !== null && typeof x === "object" && !Array.isArray(x), gelijk = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const heeft = (o, ...velden) => isObject(o) && gelijk(Object.keys(o).sort(), velden.sort());
    const isStart = i => i.type === "start" && (heeft(i, "type", "account") || heeft(i, "type", "naam", "soort"));
    const isInlog = i => isObject(i) && Object.values(i).every(v => typeof v === "string") && (isStart(i) || (i.type === "code" && heeft(i, "type", "code")) || (i.type === "stop" && heeft(i, "type")));
    // The new meta is the one that was read plus one new message that opens with the login key of this device. Anything else throws.
    async function keur(url, vraag, opties) {
        const wie = isSyncClient(), versie = new Headers(opties.headers).get("if-match"), ruw = opties.body;
        if (vraag instanceof Request || url.search || typeof ruw !== "string" || !gelezen.has(versie) || META.exec(url.pathname)[1] !== wie.binId) nee();
        const open = tekst => { const d = JSON.parse(tekst); return heeft(d, "data") ? JSON.parse(CryptoSync.decrypt(d.data, wie.pairingKey)) : nee(); };
        const { inlogVraag: oud = {}, ...voor } = open(await gelezen.get(versie)), { inlogVraag: nieuw, ...na } = open(ruw);
        if (!isObject(oud) || !isObject(nieuw) || !gelijk(voor, na) || Object.keys(oud).some(id => !Object.hasOwn(nieuw, id))) nee();
        const anders = Object.keys(nieuw).filter(id => !Object.hasOwn(oud, id) || !gelijk(oud[id], nieuw[id])), [id] = anders, b = nieuw[id];
        if (anders.length !== 1 || !/^[\w-]{22}$/.test(id) || !heeft(b, "n", "iv", "d") || !Number.isSafeInteger(b.n) || (oud[id] && !(b.n > oud[id].n))) nee();
        if (!isInlog(await inlogOntsleutel(id, "app", b))) nee();
        return { method: "PUT", headers: { "Content-Type": "application/json", "if-match": versie }, body: ruw };
    }

    // The address of one person, or of an invite (lib/toegang.js): this device has a branch of its own there. Only when the server
    // itself says, at that address and now, that it is one of those. So never the old address, nor the new one that all share.
    const VERZOEK = /^\/profiles\/([\w-]{32})\/verzoek\/([\w-]{8,64})\.json$/, deuren = new Map(), deurVan = window.kluisDeur;
    window.kluisDeur = async sleutel => { const d = await deurVan(sleutel); deuren.set(d.adres, d); return d; };
    const isEigen = url => url.origin === new URL(FIREBASE_DB_URL).origin && VERZOEK.test(url.pathname);
    async function keurEigen(url, vraag, opties) {
        const [, adres, toestel] = VERZOEK.exec(url.pathname), deur = deuren.get(adres), b = typeof opties.body === "string" ? JSON.parse(opties.body) : null;
        if (!deur || vraag instanceof Request || url.search !== "?print=silent" || !heeft(b, "v", "s", "n", "iv", "d")) nee();
        const inhoud = await deur.open(`verzoek/${toestel}`, toestel, b), r = await echt(deur.url("server/meta"), { cache: "no-store" });
        const daar = r.ok && await deur.open("server/meta", "server", await r.json());
        if (!inhoud || !daar) nee();
        if (isObject(daar.toegang) ? inhoud.inlogVraag && !V2_INLOGGEN : !["open", "gebruikt"].includes(daar.stand) || !(heeft(inhoud, "pub") || heeft(inhoud, "pub", "klaar"))) nee();
        return { method: "PUT", headers: { "Content-Type": "application/json" }, body: opties.body };
    }

    // Whatever goes wrong while checking is the same no; an error of the network itself stays what it is.
    const schrijf = async (url, vraag, opties, kijk) => echt(url.href, await kijk(url, vraag, opties).catch(nee));

    window.fetch = async (vraag, opties = {}) => {
        const wijze = (opties.method || (vraag instanceof Request ? vraag.method : "GET")).toUpperCase();
        const url = new URL(vraag instanceof Request ? vraag.url : vraag, location.href);
        if (url.origin === location.origin) return echt(vraag, opties);
        if (["GET", "HEAD"].includes(wijze)) return wijze === "GET" && isMeta(url) ? lees(vraag, opties) : echt(vraag, opties);
        return wijze === "PUT" && isMeta(url) ? schrijf(url, vraag, opties, keur) : wijze === "PUT" && isEigen(url) ? schrijf(url, vraag, opties, keurEigen) : nee();
    };
    // A cookie belongs to the host name, not to the port: the browser would hand the pairing key to every other service on
    // this server. So no cookie is set or read here, and one that is already there goes. localStorage does keep to the port.
    for (const naam of ["lt_sync_client_config", "lt_kluis_alleen"]) document.cookie = naam + "=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;SameSite=Strict;Secure";
    Object.defineProperty(document, "cookie", { get: () => "", set() {} });
})();
