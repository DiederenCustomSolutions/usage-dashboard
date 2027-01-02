// Fake database for the tests of the encrypted addresses.
import http from "node:http";

// A database like Firebase: a tree, GET and PUT with ETag, and streams that send what is written below their path.
export async function database(t) {
    const d = { boom: {}, puts: [], gets: [], stromen: new Set(), stuk: false, bytes: 0 };
    const delen = u => decodeURIComponent(u.split("?")[0].replace(/\.json$/, "")).split("/").filter(Boolean);
    d.lees = pad => pad.split("/").filter(Boolean).reduce((n, k) => n?.[k], d.boom) ?? null;
    d.zet = (pad, waarde) => {
        const p = pad.split("/").filter(Boolean), laatste = p.pop();
        let n = d.boom; for (const k of p) n = n[k] ??= {};
        if (waarde === null) delete n[laatste]; else n[laatste] = waarde;
        for (const s of d.stromen) if (`${pad}/`.startsWith(`${s.pad}/`)) s.stuur(pad.slice(s.pad.length) || "/", waarde);
            else if (s.pad.startsWith(`${pad}/`)) s.stuur("/", d.lees(s.pad));
    };
    const server = http.createServer((req, res) => {
        const pad = delen(req.url).join("/"), etag = () => JSON.stringify(d.lees(pad)).length + "-" + d.puts.filter(p => p.pad === pad).length;
        if (d.stuk || d.weiger?.(pad, req.method)) return req.socket.destroy();
        if (req.headers.accept === "text/event-stream") {
            res.writeHead(200, { "content-type": "text/event-stream" });
            const s = { pad, res, stuur: (p, data) => res.write(`event: put\ndata: ${JSON.stringify({ path: p, data })}\n\n`) };
            d.stromen.add(s); req.on("close", () => d.stromen.delete(s));
            return s.stuur("/", d.lees(pad));
        }
        if (req.method === "GET") { d.gets.push(pad); res.writeHead(200, { etag: etag() }); return res.end(JSON.stringify(d.lees(pad))); }
        let b = ""; req.on("data", c => (b += c)).on("end", () => {
            if (req.headers["if-match"] && req.headers["if-match"] !== etag()) { res.writeHead(412); return res.end("{}"); }
            d.puts.push({ pad, inhoud: JSON.parse(b), lengte: b.length }); d.zet(pad, JSON.parse(b));
            if (req.url.includes("print=silent")) { res.writeHead(204); return res.end(); }
            res.end("{}");
        });
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    d.url = `http://127.0.0.1:${server.address().port}`;
    t.after(() => { server.closeAllConnections(); server.close(); });
    return d;
}
