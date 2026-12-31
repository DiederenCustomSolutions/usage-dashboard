// Event-driven only: no timers, polling or Firebase access. SQLite failures
// disable history; the main thread continues serving usage independently.
import { parentPort, workerData } from "node:worker_threads";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { utcTijd } from "./utc-tijd.mjs";
import { pace, quota, resets, terugkijk, trend } from "./stand.mjs";
import { METERBRONNEN, zichtOp } from "./bronnen.mjs";

// The order is also the canonical fingerprint order for a job snapshot.
const columns = {
    berichten: ["id", "tijd", "tijd_eind", "bron", "sessie_id", "titel", "project", "model", "input", "output", "cache_lees", "cache_schrijf_5m", "cache_schrijf_1u", "koud", "subagent", "prijs"],
    codex: ["id", "tijd", "account", "sessie_id", "werkmap", "model", "input", "cached_input", "output", "reasoning", "usd", "vijf_uur_pct", "week_pct"],
    klussen: ["id", "klusmap", "account", "model", "start", "eind", "week_voor", "week_na", "vijf_uur_voor", "vijf_uur_na", "input", "output", "usd", "pr", "exitcode", "gelukt", "status", "effort"],
    klus_rondes: ["klus_id", "ronde", "account", "model", "effort", "sessie_id", "start", "eind", "vijf_uur_voor", "vijf_uur_na", "week_voor", "week_na", "week_reset", "exitcode"]
};
const backupMap = workerData.backupMap ?? path.join(os.homedir(), ".local", "share", "usage-api", "backup");
const backupPattern = /^usage-(\d{4}-\d{2}-\d{2})\.sqlite$/;
const sqlValue = value => typeof value === "boolean" ? Number(value) : value ?? null;
let backup = null, attemptedDay = null;

function dailyBackup() {
    const now = new Date(), day = now.toISOString().slice(0, 10);
    if (attemptedDay === day) return;
    attemptedDay = day;
    try {
        fs.mkdirSync(backupMap, { recursive: true, mode: 0o700 });
        const target = path.join(backupMap, `usage-${day}.sqlite`);
        if (!fs.existsSync(target)) db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
        backup = day;
        for (const entry of fs.readdirSync(backupMap, { withFileTypes: true })) {
            if (!entry.isFile() || !backupPattern.test(entry.name)) continue;
            const file = path.join(backupMap, entry.name);
            if (fs.statSync(file).mtimeMs < now.getTime() - 14 * 86400e3) fs.unlinkSync(file);
        }
    } catch {
        // The HTTP worker forwards this fixed, single-line diagnostic. No payloads.
        parentPort.postMessage({ waarschuwing: "usage-api: dagelijkse back-up mislukt" });
    }
}

let db;
function fail() {
    parentPort.postMessage({ fout: "historieworker niet beschikbaar" });
    try { db?.close(); } catch { /* already unusable */ }
    parentPort.close();
}

try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(workerData.bestand, { timeout: 5000 });
    db.function("utc_tijd", { deterministic: true }, utcTijd);
    db.function("klusnaam", { deterministic: true }, werkmap => werkmap === null ? null
        : String(werkmap).replace(/[\\/]+$/, "").split(/[\\/]/).at(-1));
    // WAL: readers no longer block a delivery. Without it (file in use) everything still works.
    try { db.exec("PRAGMA journal_mode = WAL"); }
    catch (error) {
        if ((error.errcode & 0xff) !== 5) throw error;
        parentPort.postMessage({ waarschuwing: "usage-api: WAL niet ingeschakeld (SQLite bezet)" });
    }
    db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS metingen (
            id INTEGER PRIMARY KEY,
            gelezen_op TEXT,
            account TEXT,
            dienst TEXT,
            laatst_gezien TEXT,
            vijf_uur_pct REAL,
            vijf_uur_reset TEXT,
            week_pct REAL,
            week_reset TEXT,
            bron TEXT,
            reset_tegoeden INTEGER,
            reset_tegoeden_json TEXT,
            UNIQUE(account, laatst_gezien)
        );
        CREATE TABLE IF NOT EXISTS berichten (
            id TEXT PRIMARY KEY, pc TEXT, tijd TEXT, tijd_eind TEXT, bron TEXT,
            sessie_id TEXT, titel TEXT, project TEXT, model TEXT, input INTEGER,
            output INTEGER, cache_lees INTEGER, cache_schrijf_5m INTEGER,
            cache_schrijf_1u INTEGER, koud INTEGER, subagent INTEGER, prijs REAL,
            ontvangen_op TEXT
        );
        CREATE INDEX IF NOT EXISTS berichten_tijd ON berichten(tijd);
        CREATE TABLE IF NOT EXISTS codex (
            id TEXT PRIMARY KEY, pc TEXT, tijd TEXT, account TEXT, sessie_id TEXT,
            werkmap TEXT, model TEXT, input INTEGER, cached_input INTEGER,
            output INTEGER, reasoning INTEGER, usd REAL, vijf_uur_pct REAL,
            week_pct REAL, ontvangen_op TEXT
        );
        CREATE INDEX IF NOT EXISTS codex_account_tijd ON codex(account, tijd);
        CREATE INDEX IF NOT EXISTS codex_tijd ON codex(tijd);
        CREATE TABLE IF NOT EXISTS codex_verwijderd (
            pc TEXT NOT NULL, id TEXT NOT NULL, tijd TEXT NOT NULL, PRIMARY KEY (pc, id)
        );
        CREATE TABLE IF NOT EXISTS klussen (
            rij INTEGER PRIMARY KEY, vingerafdruk TEXT UNIQUE, pc TEXT, id TEXT,
            klusmap TEXT, account TEXT, model TEXT, start TEXT, eind TEXT,
            week_voor REAL, week_na REAL, vijf_uur_voor REAL, vijf_uur_na REAL,
            input INTEGER, output INTEGER, usd REAL, pr TEXT, exitcode INTEGER,
            gelukt INTEGER, status TEXT, ontvangen_op TEXT, effort TEXT
        );
        CREATE TABLE IF NOT EXISTS klus_rondes (
            pc TEXT NOT NULL, klus_id TEXT NOT NULL, ronde INTEGER NOT NULL,
            account TEXT, model TEXT, effort TEXT, sessie_id TEXT, start TEXT, eind TEXT,
            vijf_uur_voor REAL, vijf_uur_na REAL, week_voor REAL, week_na REAL,
            week_reset INTEGER, exitcode INTEGER, ontvangen_op TEXT,
            PRIMARY KEY (pc, klus_id, ronde)
        );
        CREATE TABLE IF NOT EXISTS inname_log (
            rij INTEGER PRIMARY KEY, pc TEXT, tabel TEXT, tijd TEXT,
            ontvangen INTEGER, nieuw INTEGER, positie INTEGER
        );
        CREATE TABLE IF NOT EXISTS accounts (
            id TEXT PRIMARY KEY, dienst TEXT, naam TEXT, persoon TEXT, abonnement TEXT,
            actief INTEGER NOT NULL DEFAULT 0, beeindigd_op TEXT
        );
        CREATE TABLE IF NOT EXISTS limieten (
            account TEXT NOT NULL, dienst TEXT, venster TEXT NOT NULL, gebruikt_pct REAL NOT NULL,
            reset_op TEXT, gemeten_op TEXT NOT NULL, ontvangen_op TEXT, pc TEXT, bron TEXT NOT NULL,
            PRIMARY KEY (account, venster, gemeten_op, bron)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS tegoeden (
            account TEXT NOT NULL, aantal INTEGER, items_json TEXT, gemeten_op TEXT NOT NULL,
            ontvangen_op TEXT, pc TEXT, bron TEXT NOT NULL,
            PRIMARY KEY (account, gemeten_op, bron)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS meterstand (
            pc TEXT NOT NULL, account TEXT NOT NULL, laatst_geprobeerd TEXT NOT NULL,
            laatst_gelukt TEXT, foutcode TEXT, PRIMARY KEY (pc, account)
        );
    `);
    if (!db.prepare("PRAGMA table_info(klussen)").all().some(column => column.name === "effort")) {
        db.exec("ALTER TABLE klussen ADD COLUMN effort TEXT");
    }
    // Fill the long tables from metingen. At every start: repeating adds nothing, and it also picks up
    // rows an older version wrote after a rollback. Unknown resets stay NULL; metingen is only read.
    for (const [venster, pct, reset] of [["5u", "vijf_uur_pct", "vijf_uur_reset"], ["week", "week_pct", "week_reset"]]) {
        db.exec(`INSERT OR IGNORE INTO limieten (account, dienst, venster, gebruikt_pct, reset_op, gemeten_op, ontvangen_op, bron)
            SELECT account, dienst, '${venster}', ${pct}, utc_tijd(${reset}), utc_tijd(laatst_gezien), gelezen_op, COALESCE(bron, 'onbekend')
            FROM metingen WHERE account IS NOT NULL AND ${pct} IS NOT NULL AND utc_tijd(laatst_gezien) IS NOT NULL ORDER BY id`);
    }
    db.exec(`INSERT OR IGNORE INTO tegoeden (account, aantal, items_json, gemeten_op, ontvangen_op, bron)
        SELECT account, reset_tegoeden, reset_tegoeden_json, utc_tijd(laatst_gezien), gelezen_op, COALESCE(bron, 'onbekend')
        FROM metingen WHERE account IS NOT NULL AND (reset_tegoeden IS NOT NULL OR reset_tegoeden_json IS NOT NULL)
            AND utc_tijd(laatst_gezien) IS NOT NULL ORDER BY id`);
    // actief = listed in the config. Accounts that left the config keep their history.
    db.exec("UPDATE accounts SET actief = 0");
    const configAccount = db.prepare(`INSERT INTO accounts (id, dienst, naam, persoon, abonnement, actief) VALUES (?, ?, ?, ?, ?, 1)
        ON CONFLICT (id) DO UPDATE SET dienst=excluded.dienst, naam=excluded.naam, persoon=excluded.persoon,
            abonnement=excluded.abonnement, actief=1`);
    for (const a of workerData.accounts ?? []) {
        configAccount.run(...[a.id, a.dienst, a.naam, a.eigenaar, a.abonnement].map(sqlValue));
    }
    db.exec("INSERT OR IGNORE INTO accounts (id, dienst) SELECT account, MAX(dienst) FROM limieten GROUP BY account");
    if (db.prepare("PRAGMA user_version").get().user_version < 6) db.exec("PRAGMA user_version = 6");
    db.exec("COMMIT");
    try {
        const dates = fs.readdirSync(backupMap, { withFileTypes: true })
            .filter(e => e.isFile()).map(e => backupPattern.exec(e.name)?.[1]).filter(Boolean).sort();
        backup = dates.at(-1) ?? null;
    } catch { /* No backups yet, or an unavailable backup directory. */ }
    const ingest = Object.fromEntries(Object.entries(columns).map(([table, fields]) => {
        const names = [...fields, "pc", "ontvangen_op", ...(table === "klussen" ? ["vingerafdruk"] : [])];
        if (table === "klus_rondes") {
            const measurements = fields.slice(2);
            const updates = [...measurements, "ontvangen_op"].map(field => `${field}=excluded.${field}`);
            const changed = measurements.map(field => `klus_rondes.${field} IS NOT excluded.${field}`);
            return [table, db.prepare(`INSERT INTO klus_rondes (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})
                ON CONFLICT (pc, klus_id, ronde) DO UPDATE SET ${updates.join(", ")} WHERE ${changed.join(" OR ")}`)];
        }
        return [table, db.prepare(`INSERT OR IGNORE INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`)];
    }));
    const selectRounds = db.prepare(`SELECT ${columns.klus_rondes.join(", ")} FROM klus_rondes
        WHERE pc = ? AND klus_id = ? ORDER BY ronde`);
    const deleteCodex = db.prepare("DELETE FROM codex WHERE id = ? AND pc = ?");
    const recordDeletion = db.prepare("INSERT OR IGNORE INTO codex_verwijderd (pc, id, tijd) VALUES (?, ?, ?)");
    const wasDeleted = db.prepare("SELECT 1 FROM codex_verwijderd WHERE pc = ? AND id = ?");
    const codexPriceMatch = db.prepare(`SELECT usd, usd IS ? AS zelfde_prijs,
        input IS ? AND cached_input IS ? AND output IS ? AS zelfde_tokens
        FROM codex WHERE id = ? AND pc = ? AND model IS ?`);
    const fillCodexPrice = db.prepare("UPDATE codex SET usd = ? WHERE id = ? AND pc = ? AND usd IS NULL");
    const correctLimitRow = db.prepare(`UPDATE codex SET input = 0, cached_input = 0, output = 0, reasoning = 0, usd = 0
        WHERE id = ? AND pc = ? AND model IS ? AND tijd IS ? AND account IS ? AND sessie_id IS ?
            AND werkmap IS ? AND vijf_uur_pct IS ? AND week_pct IS ?`);
    const audit = db.prepare("INSERT OR IGNORE INTO inname_log (pc, tabel, tijd, ontvangen, nieuw, positie) VALUES (?, ?, ?, ?, ?, ?)");
    const previousCodex = db.prepare("SELECT vijf_uur_pct, week_pct FROM metingen WHERE account = ? AND bron = 'codex' AND laatst_gezien < ? ORDER BY laatst_gezien DESC LIMIT 1");
    const nextCodex = db.prepare(`SELECT tijd, vijf_uur_pct, week_pct FROM codex
        WHERE account IS ? AND tijd > ? AND (vijf_uur_pct IS NOT NULL OR week_pct IS NOT NULL)
        ORDER BY tijd, rowid LIMIT 1`);
    const codexMeasurement = db.prepare(`INSERT OR IGNORE INTO metingen
        (gelezen_op, account, dienst, laatst_gezien, vijf_uur_pct, week_pct, bron)
        VALUES (?, ?, 'chatgpt', ?, ?, ?, 'codex')`);
    const insertLimit = db.prepare(`INSERT OR IGNORE INTO limieten
        (account, dienst, venster, gebruikt_pct, reset_op, gemeten_op, ontvangen_op, pc, bron)
        SELECT ?, ?, ?, ?, utc_tijd(?), t, ?, ?, ? FROM (SELECT utc_tijd(?) AS t) WHERE t IS NOT NULL`);
    const insertCredits = db.prepare(`INSERT OR IGNORE INTO tegoeden
        (account, aantal, items_json, gemeten_op, ontvangen_op, pc, bron)
        SELECT ?, ?, ?, t, ?, ?, ? FROM (SELECT utc_tijd(?) AS t) WHERE t IS NOT NULL`);
    const limitFields = "account, venster, gebruikt_pct, reset_op, gemeten_op, pc, bron";
    // By measurement time and not by receipt; stand.mjs judges the rows of the same moment together.
    // Every question about an account goes through a view (zichtOp): under which id, and rows of which source. Without a
    // choice of source (?meter IS NULL) nothing is left out.
    const vanBron = nr => `(?${nr} IS NULL OR (bron IN (${METERBRONNEN.map(b => `'${b}'`).join(", ")})) = ?${nr})`;
    const vlag = zicht => zicht.meter === null ? null : Number(zicht.meter);
    const rowsOf = (statement, zicht, account, ...rest) => statement.all(zicht.van, vlag(zicht), ...rest).map(row => ({ ...row, account }));
    const limitRange = db.prepare(`SELECT ${limitFields} FROM limieten WHERE account = ?1 AND ${vanBron(2)} AND venster = ?3
        AND gemeten_op >= ?4 AND gemeten_op < ?5 ORDER BY gemeten_op`);
    const limitBefore = db.prepare(`SELECT ${limitFields} FROM limieten WHERE account = ?1 AND ${vanBron(2)} AND venster = ?3 AND gemeten_op =
        (SELECT MAX(gemeten_op) FROM limieten WHERE account = ?1 AND ${vanBron(2)} AND venster = ?3 AND gemeten_op < ?4 AND reset_op IS NOT NULL)`);
    const newestLimit = db.prepare(`SELECT COALESCE(MAX(gemeten_op) FILTER (WHERE reset_op IS NOT NULL), MAX(gemeten_op)) AS op
        FROM limieten WHERE account = ?1 AND ${vanBron(2)} AND venster = ?3`);
    const newestCredits = db.prepare(`SELECT * FROM tegoeden WHERE account = ?1 AND ${vanBron(2)} ORDER BY gemeten_op DESC, bron LIMIT 1`);
    const koppelingen = workerData.koppelingen ?? [], eigenPc = os.hostname();
    // An attempt says nothing about its source, but only this service runs the meters of its own config.
    const attemptsOf = (rows, zicht, account) => rows.filter(row => row.account === zicht.van && (zicht.meter !== false || row.pc !== eigenPc))
        .map(row => ({ ...row, account }));
    // Windows that a subscription does not have (config), each with its last measurement from any source. Also from the
    // Codex lines themselves: one with the same figures as the line before it adds no row to limieten.
    const lastLimit = db.prepare(`SELECT MAX(gemeten_op) AS op FROM limieten WHERE account = ?1 AND ${vanBron(2)} AND venster = ?3`);
    const lastCodex = Object.fromEntries([["5u", "vijf_uur_pct"], ["week", "week_pct"]].map(([venster, pct]) => [venster,
        db.prepare(`SELECT utc_tijd(tijd) AS op FROM codex WHERE account = ? AND ${pct} IS NOT NULL AND tijd >= ? AND utc_tijd(tijd) IS NOT NULL ORDER BY tijd DESC LIMIT 1`)]));
    const withoutWindow = gevraagd => (workerData.zonder ?? []).map(z => {
        const zicht = zichtOp(koppelingen, z.account, gevraagd);
        return { ...z, laatst: [lastLimit.get(zicht.van, vlag(zicht), z.venster).op,
            zicht.meter ? null : lastCodex[z.venster]?.get(z.account, z.vastgesteld_op)?.op].filter(Boolean).sort().at(-1) ?? null };
    });
    const grens = ms => utcTijd(new Date(ms).toISOString()); // same form as in the table
    const currentRows = (account, venster, zicht) => {
        const { op } = newestLimit.get(zicht.van, vlag(zicht), venster);
        return op ? rowsOf(limitRange, zicht, account, venster, grens(Date.parse(op) - terugkijk(venster)), "9999") : [];
    };
    // The measurements of a meter in the form of metingen.
    const meterHistory = db.prepare(`SELECT NULL AS id, MIN(ontvangen_op) AS gelezen_op, ?1 AS account, MIN(dienst) AS dienst, gemeten_op AS laatst_gezien,
            MAX(gebruikt_pct) FILTER (WHERE venster IN ('5u', 'gemini:5u')) AS vijf_uur_pct, MAX(reset_op) FILTER (WHERE venster IN ('5u', 'gemini:5u')) AS vijf_uur_reset,
            MAX(gebruikt_pct) FILTER (WHERE venster IN ('week', 'gemini:week')) AS week_pct, MAX(reset_op) FILTER (WHERE venster IN ('week', 'gemini:week')) AS week_reset,
            bron, NULL AS reset_tegoeden, NULL AS reset_tegoeden_json
        FROM limieten WHERE account = ?2 AND bron IN (${METERBRONNEN.map(b => `'${b}'`).join(", ")}) AND (?3 IS NULL OR bron = ?3)
            AND (?4 IS NULL OR gemeten_op >= ?4)
        GROUP BY gemeten_op, bron ORDER BY gemeten_op DESC LIMIT ?5`);
    const insertAccount = db.prepare("INSERT OR IGNORE INTO accounts (id, dienst) VALUES (?, ?)");
    const setEnded = db.prepare("UPDATE accounts SET beeindigd_op = ? WHERE id = ? AND beeindigd_op IS NOT ?");
    // The latest attempt (with its error) and the latest success are independent: deliveries may arrive late.
    const upsertMeter = db.prepare(`INSERT INTO meterstand (pc, account, laatst_geprobeerd, laatst_gelukt, foutcode)
        VALUES (?, ?, utc_tijd(?), utc_tijd(?), ?)
        ON CONFLICT (pc, account) DO UPDATE SET
            foutcode=CASE WHEN excluded.laatst_geprobeerd > meterstand.laatst_geprobeerd THEN excluded.foutcode ELSE meterstand.foutcode END,
            laatst_geprobeerd=MAX(excluded.laatst_geprobeerd, meterstand.laatst_geprobeerd),
            laatst_gelukt=MAX(COALESCE(excluded.laatst_gelukt, meterstand.laatst_gelukt), COALESCE(meterstand.laatst_gelukt, excluded.laatst_gelukt))
        WHERE excluded.laatst_geprobeerd > meterstand.laatst_geprobeerd
            OR COALESCE(excluded.laatst_gelukt, '') > COALESCE(meterstand.laatst_gelukt, '')`);
    const saveLimit = (row, receivedAt, pc) => row.gebruikt_pct == null || row.account == null ? 0
        : Number(insertLimit.run(row.account, row.dienst ?? null, row.venster, row.gebruikt_pct, row.reset_op ?? null,
            receivedAt, pc, row.bron ?? "onbekend", row.gemeten_op).changes);
    const saveCredits = (row, receivedAt, pc) => row.aantal == null && row.items_json == null ? 0
        : Number(insertCredits.run(row.account, row.aantal ?? null, row.items_json ?? null,
            receivedAt, pc, row.bron ?? "onbekend", row.gemeten_op).changes);
    const newTables = {
        limieten: (row, receivedAt, pc) => { insertAccount.run(row.account, row.dienst); return saveLimit(row, receivedAt, pc); },
        tegoeden: (row, receivedAt, pc) => saveCredits({ ...row,
            items_json: row.items == null ? null : JSON.stringify(row.items) }, receivedAt, pc),
        meterstand: (row, receivedAt, pc) => Number(upsertMeter.run(pc, row.account, row.laatst_geprobeerd,
            row.laatst_gelukt ?? null, row.foutcode ?? null).changes)
    };
    function saveCodexMeasurement(receivedAt, account, time, five, week, pc) {
        const previous = previousCodex.get(account, time);
        if (!previous || previous.vijf_uur_pct !== five || previous.week_pct !== week) {
            codexMeasurement.run(receivedAt, account, time, five, week);
            const row = { account, dienst: "chatgpt", gemeten_op: time, bron: "codex" };
            saveLimit({ ...row, venster: "5u", gebruikt_pct: five }, receivedAt, pc);
            saveLimit({ ...row, venster: "week", gebruikt_pct: week }, receivedAt, pc);
        }
    }
    const insert = db.prepare(`
        INSERT OR IGNORE INTO metingen (
            gelezen_op, account, dienst, laatst_gezien, vijf_uur_pct,
            vijf_uur_reset, week_pct, week_reset, bron, reset_tegoeden, reset_tegoeden_json
        ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM metingen WHERE account = ? AND laatst_gezien >= ? AND bron IS NOT 'codex')
    `);
    parentPort.on("message", message => {
        try {
            if (message.type === "bewaar") {
                try {
                    db.exec("BEGIN IMMEDIATE");
                    for (const row of message.rows) {
                        insert.run(row.gelezen_op, row.account, row.dienst, row.laatst_gezien,
                            row.vijf_uur_pct, row.vijf_uur_reset, row.week_pct, row.week_reset,
                            row.bron, row.reset_tegoeden, row.reset_tegoeden_json, row.account, row.laatst_gezien);
                        // Also a reading that metingen refuses because a later one is already there.
                        const limit = { account: row.account, dienst: row.dienst, gemeten_op: row.laatst_gezien, bron: row.bron };
                        saveLimit({ ...limit, venster: "5u", gebruikt_pct: row.vijf_uur_pct, reset_op: row.vijf_uur_reset }, row.gelezen_op, null);
                        saveLimit({ ...limit, venster: "week", gebruikt_pct: row.week_pct, reset_op: row.week_reset }, row.gelezen_op, null);
                        saveCredits({ ...limit, aantal: row.reset_tegoeden, items_json: row.reset_tegoeden_json }, row.gelezen_op, null);
                    }
                    for (const { id, op } of message.beeindigd ?? []) setEnded.run(op, id, op);
                    db.exec("COMMIT");
                } catch (error) {
                    if (db.isTransaction) db.exec("ROLLBACK");
                    // SQLITE_BUSY: the next Firebase read can write once the other writer is done.
                    if ((error.errcode & 0xff) !== 5) throw error;
                    parentPort.postMessage({ waarschuwing: "usage-api: metingen niet opgeslagen (SQLite bezet)" });
                    return;
                }
                dailyBackup();
            } else if (message.type === "inname") {
                const { tabel, pc, positie = null, rijen, protocol } = message;
                if (Object.hasOwn(newTables, tabel)) {
                    const receivedAt = new Date().toISOString();
                    let nieuw = 0;
                    db.exec("BEGIN IMMEDIATE");
                    try {
                        for (const row of rijen) nieuw += newTables[tabel](row, receivedAt, pc);
                        audit.run(pc, tabel, receivedAt, rijen.length, nieuw, positie);
                        db.exec("COMMIT");
                    } catch (error) { db.exec("ROLLBACK"); throw error; }
                    dailyBackup();
                    parentPort.postMessage({ id: message.id, result: { nieuw, backup } });
                    return;
                }
                const fields = tabel === "codex_verwijderd" ? ["id"] : columns[tabel];
                const supportsLimitCorrection = tabel === "codex" && protocol >= 2;
                if (rijen.some(row => fields.some(key => row[key] !== null && typeof row[key] === "object")
                    || (supportsLimitCorrection && row.limietcorrectie === true
                        && ((row.week_pct == null && row.vijf_uur_pct == null)
                            || [row.input, row.cached_input, row.output, row.reasoning, row.usd].some(value => value !== 0))))) {
                    parentPort.postMessage({ id: message.id, result: { ongeldig: true } });
                    return;
                }
                const receivedAt = new Date().toISOString();
                // IMMEDIATE: in WAL a transaction that starts with a read cannot wait for another writer.
                const rows = tabel === "codex" ? [...rijen].sort((a, b) => String(a.tijd ?? "").localeCompare(String(b.tijd ?? ""))) : rijen;
                let nieuw = 0;
                const prijs_bevestigd = new Set(), prijs_tokenverschil = new Set();
                db.exec("BEGIN IMMEDIATE");
                try {
                    for (const row of rows) {
                        if (tabel === "codex_verwijderd") {
                            recordDeletion.run(pc, row.id, receivedAt);
                            nieuw += Number(deleteCodex.run(row.id, pc).changes);
                            continue;
                        }
                        if (tabel === "codex" && wasDeleted.get(pc, row.id)) continue;
                        const values = fields.map(key => row[key] ?? null);
                        const args = [...values.map(sqlValue), pc, receivedAt];
                        if (tabel === "klussen") {
                            // Keep the pre-effort fingerprint for snapshots without an effort value.
                            const fingerprint = values.at(-1) === null ? values.slice(0, -1) : values;
                            args.push(createHash("sha256").update(JSON.stringify(fingerprint)).digest("hex"));
                        }
                        const changes = Number(ingest[tabel].run(...args).changes);
                        nieuw += changes;
                        if (tabel !== "codex") continue;
                        // Explicit limit repairs preserve the measurement and correct the old token count.
                        const limitCorrection = supportsLimitCorrection && row.limietcorrectie === true;
                        let corrected = 0;
                        if (limitCorrection) {
                            if (!changes) {
                                const identity = [row.model, row.tijd, row.account, row.sessie_id,
                                    row.werkmap, row.vijf_uur_pct, row.week_pct].map(sqlValue);
                                corrected = Number(correctLimitRow.run(row.id, pc, ...identity).changes);
                            }
                        } else if (row.usd != null) {
                            const usd = sqlValue(row.usd);
                            if (changes) {
                                prijs_bevestigd.add(row.id);
                            } else {
                                const tokens = [row.input, row.cached_input, row.output].map(sqlValue);
                                const match = codexPriceMatch.get(usd, ...tokens, row.id, pc, sqlValue(row.model));
                                if (match && !match.zelfde_tokens) prijs_tokenverschil.add(row.id);
                                if (match?.zelfde_tokens && (match.zelfde_prijs || (match.usd === null
                                    && fillCodexPrice.run(usd, row.id, pc).changes))) prijs_bevestigd.add(row.id);
                            }
                        }
                        if ((changes || corrected) && (row.week_pct != null || row.vijf_uur_pct != null)) {
                            const [account, time, five, week] = [row.account, row.tijd, row.vijf_uur_pct, row.week_pct].map(sqlValue);
                            saveCodexMeasurement(receivedAt, account, time, five, week, pc);
                            if (limitCorrection) {
                                const next = nextCodex.get(account, time);
                                if (next) saveCodexMeasurement(receivedAt, account, next.tijd, next.vijf_uur_pct, next.week_pct, pc);
                            }
                        }
                    }
                    audit.run(pc, tabel, receivedAt, rijen.length, nieuw, positie);
                    db.exec("COMMIT");
                } catch (error) { db.exec("ROLLBACK"); throw error; }
                dailyBackup();
                parentPort.postMessage({ id: message.id, result: {
                    nieuw, backup, prijs_bevestigd: [...prijs_bevestigd], prijs_tokenverschil: [...prijs_tokenverschil]
                } });
            } else if (message.type === "meterstand") {
                const rijen = db.prepare("SELECT account, laatst_geprobeerd, laatst_gelukt, foutcode FROM meterstand WHERE pc = ?").all(message.pc);
                parentPort.postMessage({ id: message.id, result: { rijen } });
            } else if (message.type === "limieten") {
                // Calculated here: many rows must not hold up the main thread.
                const { soort, opties } = message, { account, venster, bron = null } = opties;
                let bereken;
                if (soort === "trend") {
                    // The run-up tells which window was running at the start of the period.
                    const zicht = zichtOp(koppelingen, account, bron);
                    const begin = grens(opties.begin - terugkijk(venster)), ervoor = rowsOf(limitBefore, zicht, account, venster, begin);
                    const data = {
                        rijen: [...ervoor, ...rowsOf(limitRange, zicht, account, venster, begin, grens(opties.eind))],
                        huidig: currentRows(account, venster, zicht), zonder: withoutWindow(bron), alleenMeter: zicht.meter === true,
                        meterstand: attemptsOf(db.prepare("SELECT * FROM meterstand WHERE account = ?").all(zicht.van), zicht, account)
                    };
                    bereken = () => trend(data, opties);
                } else {
                    const paren = db.prepare("SELECT DISTINCT account, venster FROM limieten ORDER BY account, venster").all();
                    const pogingen = db.prepare("SELECT * FROM meterstand").all();
                    // A meter that belongs to an account is not an account of its own, unless it is asked for by name.
                    const gekoppeld = new Set(koppelingen.filter(k => k.meter !== k.account && k.meter !== account).map(k => k.meter));
                    const accounts = db.prepare("SELECT * FROM accounts").all();
                    const ids = [...new Set([...accounts.map(a => a.id), ...pogingen.map(p => p.account),
                        ...db.prepare("SELECT DISTINCT account FROM tegoeden").all().map(t => t.account)])].filter(id => !gekoppeld.has(id));
                    const zichten = ids.map(id => [id, zichtOp(koppelingen, id, bron)]);
                    const alleenMeter = new Set(zichten.filter(([, zicht]) => zicht.meter === true).map(([id]) => id));
                    const data = {
                        zonder: withoutWindow(bron), alleenMeter,
                        vensters: zichten.filter(([id]) => account === null || id === account).flatMap(([id, zicht]) =>
                            paren.filter(p => p.account === zicht.van).map(p => currentRows(id, p.venster, zicht))).filter(rows => rows.length),
                        // Ended is something the measuring Chrome saw.
                        accounts: accounts.filter(a => !gekoppeld.has(a.id)).map(a => alleenMeter.has(a.id) ? { ...a, beeindigd_op: null } : a),
                        tegoeden: zichten.flatMap(([id, zicht]) => rowsOf(newestCredits, zicht, id)),
                        meterstand: zichten.flatMap(([id, zicht]) => attemptsOf(pogingen, zicht, id))
                    };
                    bereken = () => ({ quota, pace, resets })[soort](data, opties);
                }
                // A calculation error is not a broken database: it must not switch the history off.
                let result;
                try { result = bereken(); } catch { result = { rekenfout: true }; }
                parentPort.postMessage({ id: message.id, result });
            } else if (message.type === "verloop") {
                const { account = null, sinds = null, max = 500, bron = null } = message;
                const where = [], args = [];
                // Without a source: the leading one. With its name: all that source ever measured. metingen has no rows of a meter.
                const opMeter = bron === null ? koppelingen.filter(k => k.bron === "meter") : koppelingen;
                const meters = (account === null ? opMeter : opMeter.filter(k => k.account === account)).filter(() => bron === null || METERBRONNEN.includes(bron));
                if (bron === null && opMeter.length) { where.push(`account NOT IN (${opMeter.map(() => "?").join(", ")})`); args.push(...opMeter.map(k => k.account)); }
                if (account !== null) { where.push("account = ?"); args.push(account); }
                if (sinds !== null) { where.push("laatst_gezien >= ?"); args.push(sinds); }
                if (bron !== null) { where.push("bron = ?"); args.push(bron); }
                const rows = db.prepare(`SELECT * FROM metingen ${where.length ? "WHERE " + where.join(" AND ") : ""}
                    ORDER BY laatst_gezien DESC, id DESC LIMIT ?`).all(...args, max);
                for (const { account: id, meter } of meters) rows.push(...meterHistory.all(id, meter, bron, sinds, max));
                if (meters.length) {
                    rows.sort((a, b) => a.laatst_gezien < b.laatst_gezien ? 1 : a.laatst_gezien > b.laatst_gezien ? -1 : 0);
                    rows.splice(max);
                }
                parentPort.postMessage({ id: message.id, result: { metingen: rows } });
            } else if (message.type === "verbruik") {
                const { van, tot, groep, bron = null, uurstart = null } = message;
                // UTC date prefixes sort before every timestamp on that day, with or without fractions.
                // The terminal bound sorts after year 9999 without using the signed ISO year +010000.
                const nextDay = tot === "9999-12-31" ? "9999-12-32"
                    : new Date(Date.parse(tot) + 86400e3).toISOString().slice(0, 10);
                // Only fixed column names enter SQL; all filter values are bound.
                const fields = groep.filter(field => ["dag", "uur", "account", "model", "klus", "sessie"].includes(field));
                const group = [...fields, "bron"].join(", ");
                const extra = fields.includes("uur") || fields.includes("sessie");
                // uur: clock hour (UTC), or with uurstart the whole hours since that instant (an integer).
                const hour = uurstart === null ? "strftime('%Y-%m-%dT%H:00:00Z', tijd)"
                    : "((CAST(strftime('%s', tijd) AS INTEGER) - CAST(strftime('%s', ?) AS INTEGER) + 360000000) / 3600 - 100000)";
                const extras = [
                    ...(extra ? [["groot_usd", "context > 150000"], ["subagent_usd", "subagent"]].flatMap(([name, filter]) => {
                        const known = `ROUND(COALESCE(SUM(usd) FILTER (WHERE ${filter}), 0), 4)`;
                        return [`CASE WHEN COUNT(*) FILTER (WHERE (${filter}) AND usd IS NULL) = 0 THEN ${known} END AS ${name}`,
                            `${known} AS ${name}_bekend`];
                    }) : []),
                    ...(fields.includes("sessie") ? ["MAX(titel) AS titel", "MAX(project) AS project",
                        "MIN(tijd) AS eerste", "MAX(tijd) AS laatste"] : [])
                ];
                const rows = db.prepare(`WITH verbruik AS (
                    SELECT substr(tijd, 1, 10) AS dag, ${hour} AS uur, 'claude' AS account, model,
                        COALESCE(titel, project) AS klus, sessie_id AS sessie, titel, project, tijd, subagent,
                        COALESCE(input, 0) + COALESCE(cache_lees, 0) + COALESCE(cache_schrijf_5m, 0) + COALESCE(cache_schrijf_1u, 0) AS context,
                        'claude' AS bron, input, output, cache_lees,
                        COALESCE(cache_schrijf_5m, 0) + COALESCE(cache_schrijf_1u, 0) AS cache_schrijf, prijs AS usd
                    FROM berichten WHERE tijd >= ? AND tijd < ?
                    UNION ALL
                    SELECT substr(tijd, 1, 10) AS dag, ${hour} AS uur, account, model, klusnaam(werkmap) AS klus,
                        sessie_id AS sessie, NULL AS titel, NULL AS project, tijd, 0 AS subagent,
                        COALESCE(input, 0) AS context, 'codex' AS bron,
                        input, output, cached_input AS cache_lees,
                        0 AS cache_schrijf, usd
                    FROM codex WHERE tijd >= ? AND tijd < ?
                ) SELECT ${group}, COUNT(*) AS regels, COALESCE(SUM(input), 0) AS input,
                    COALESCE(SUM(output), 0) AS output, COALESCE(SUM(cache_lees), 0) AS cache_lees,
                    COALESCE(SUM(cache_schrijf), 0) AS cache_schrijf,
                    CASE WHEN COUNT(usd) = COUNT(*) THEN ROUND(SUM(usd), 4) END AS usd,
                    ROUND(COALESCE(SUM(usd), 0), 4) AS usd_bekend,
                    COUNT(*) - COUNT(usd) AS regels_zonder_prijs${extras.map(e => ", " + e).join("")}
                FROM verbruik ${bron === null ? "" : "WHERE bron = ?"}
                GROUP BY ${group} ORDER BY ${group}`).all(
                    ...(uurstart === null ? [] : [uurstart]), van, nextDay,
                    ...(uurstart === null ? [] : [uurstart]), van, nextDay, ...(bron === null ? [] : [bron]));
                parentPort.postMessage({ id: message.id, result: { rijen: rows } });
            } else if (message.type === "klussen") {
                const { sinds = null, max = 100 } = message;
                const rows = db.prepare(`SELECT id, pc, ${columns.klussen.slice(1).join(", ")} FROM klussen
                    WHERE rij IN (SELECT MAX(rij) FROM klussen GROUP BY id)
                    ${sinds === null ? "" : "AND julianday(start) >= julianday(?)"}
                    ORDER BY julianday(start) DESC, rij DESC LIMIT ?`).all(...(sinds === null ? [] : [sinds]), max);
                for (const row of rows) {
                    const rondes = selectRounds.all(row.pc, row.id);
                    if (rondes.length) row.rondes = rondes;
                }
                parentPort.postMessage({ id: message.id, result: { klussen: rows } });
            } else if (message.type === "close") {
                db.close();
                parentPort.postMessage({ id: message.id, result: null });
                parentPort.close();
            }
        } catch (error) { fail(error); }
    });
} catch (error) { fail(error); }
