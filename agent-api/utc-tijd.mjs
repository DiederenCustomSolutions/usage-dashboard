// One notation for every time in the limit tables: UTC, at least six decimals, extra source decimals kept.
// Same instant = same text, and different instants never collapse. The server validates with the same
// function the worker stores with, so an accepted time is always stored. Anything else gives null.
const ISO = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/i;

export function utcTijd(value) {
    const m = typeof value === "string" ? ISO.exec(value) : null;
    if (!m) return null;
    const [, day, time, fraction = "", zone] = m;
    // Date.parse may roll 30 February over to March: the day itself must exist.
    const midnight = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) return null;
    const ms = Date.parse(`${day}T${time}${zone.toUpperCase()}`);
    if (!Number.isFinite(ms)) return null;
    const utc = new Date(ms).toISOString();
    if (utc.length !== 24) return null; // outside the years 0000-9999
    return `${utc.slice(0, 19)}.${fraction.replace(/0+$/, "").padEnd(6, "0")}Z`;
}
