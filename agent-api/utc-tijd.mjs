// The only form of a time in the limit tables: YYYY-MM-DDTHH:MM:SS.ffffffZ, so text order is time order.
// Shorter fractions are padded; anything else gives null. Never rounded or shifted.
export function utcTijd(value) {
    const m = typeof value === "string" ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(value) : null;
    const ms = m ? Date.parse(`${m[1]}Z`) : NaN;
    // Round trip: refuses hour 24 and dates that do not exist.
    return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(m[1]) ? `${m[1]}.${(m[2] ?? "").padEnd(6, "0")}Z` : null;
}
