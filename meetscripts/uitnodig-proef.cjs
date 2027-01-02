// The real server part of access per person (agent-api) with made-up people, accounts, database and login programs, and the app
// in front of it: the trial (v2) and the website. Nothing leaves this pc. Used by test-uitnodigen.cjs;
// `node meetscripts/uitnodig-proef.cjs` keeps it running to click through.
const http = require('node:http');
const { maakWereld } = require('./onboarding-proef.cjs');

async function maakUitnodigWereld({ inloggen = true, dicht = true, groep = 'Samen' } = {}) {
    const { TOEGANG, beide, dienst } = await import('../agent-api/test/nep-dienst.mjs'), { createKluis } = await import('../agent-api/kluis.mjs');
    const na = [], t = { after: fn => na.unshift(fn) }, regels = structuredClone(TOEGANG);
    regels.groepen[0].naam = 'Studio'; regels.groepen[1].naam = groep;
    const f = await dienst(t, { toegang: regels }), { lees } = f.d;
    f.extra = { oude_adres_dicht: dicht };
    if (dicht) f.d.lees = pad => (pad === 'profiles/oud' ? null : lees(pad));      // the old address counts as empty
    await f.start();
    const { anna, bram } = await beide(f);
    // A browser asks for permission first; Firebase gives it, the made-up database does not. uit: no connection.
    const deur = http.createServer((req, res) => {
        for (const k of ['origin', 'headers', 'methods']) res.setHeader('access-control-allow-' + k, '*');
        res.setHeader('access-control-expose-headers', 'etag');
        if (w.uit) return req.socket.destroy();
        if (req.method === 'OPTIONS') return res.end();
        const op = http.request(f.d.url + req.url, { method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); res.flushHeaders(); r.pipe(res); });
        op.on('error', () => res.destroy()); res.on('close', () => op.destroy()); req.pipe(op);
    });
    await new Promise(r => deur.listen(0, '127.0.0.1', r));
    const w = { f, anna, bram, uit: false, gedeeld: Buffer.alloc(32, 7).toString('base64url'), createKluis, inlogLink: id => `usage-login:#lk=${f.sleutel(id)}` };
    const app = await maakWereld({ inloggen, uitnodigen: true, andereDb: `http://127.0.0.1:${deur.address().port}` });
    Object.assign(w, { v2: app.v2, site: app.site, db: `http://127.0.0.1:${deur.address().port}` });
    w.stop = async () => { app.stop(); deur.closeAllConnections(); deur.close(); for (const fn of na) await fn(); };
    return w;
}
module.exports = { maakUitnodigWereld };
if (require.main === module) maakUitnodigWereld().then(w => console.log(JSON.stringify({ v2: w.v2, site: w.site, beheerder: w.inlogLink('anna'), lid: w.inlogLink('bram') })));
