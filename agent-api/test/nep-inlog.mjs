// Made-up programs, links and codes for the login tests.
export const CODE = "AAAA-BBBBB", PLAKCODE = "verzonnen/plakcode";
export const LINK = { codex: "https://auth.openai.com/verzonnen", antigravity: "https://accounts.google.com/verzonnen?proef=1" };

// Fake codex and agy in one. Behaviour in gedrag.json next to the program; the login is a file in the profile folder.
export const NEP = `#!${process.execPath}
const fs = require("fs"), path = require("path"), [a, b] = process.argv.slice(2);
const g = JSON.parse(fs.readFileSync(path.join(__dirname, "gedrag.json"), "utf8")), codex = !!process.env.CODEX_HOME;
const wie = () => { try { return fs.readFileSync("login", "utf8"); } catch { return null; } };
if (a === "login" && b !== "--status") {
    fs.appendFileSync(path.join(__dirname, "log"), "start\\n");
    if (codex) {
        if (!fs.readFileSync("config.toml", "utf8").includes('"file"')) process.exit(9);
        if (g.uit) { console.error("Error: device code login is not enabled for this Codex server."); process.exit(1); }
        console.log("Open this link\\n   \\x1b[94m${LINK.codex}\\x1b[0m\\n\\nEnter this code\\n   \\x1b[94m${CODE}\\x1b[0m");
        const kijk = setInterval(() => { if (fs.existsSync(path.join(__dirname, "akkoord"))) { clearInterval(kijk); fs.writeFileSync("login", g.wie); } }, 20);
    } else {
        if (process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE !== "1" || !process.env.DBUS_SESSION_BUS_ADDRESS.endsWith("/dev/null")) process.exit(9);
        console.log("Open this URL\\n\\n  ${LINK.antigravity}\\n\\nPaste the code:");
        require("readline").createInterface({ input: process.stdin }).once("line", r => {
            if (r !== "${PLAKCODE}") { console.error("Error: token exchange failed"); process.exit(1); }
            fs.writeFileSync("login", g.wie); process.exit(0);
        });
    }
} else if (a === "login") { console.log("Signed in as " + wie() + " (Google OAuth)."); process.exit(wie() ? 0 : 1); }
else if (a === "usage") console.log(JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [{ buckets: ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"].map(id => ({ id, remaining_fraction: 1 })) }] } } }));
else require("readline").createInterface({ input: process.stdin }).on("line", r => {
    const { id } = JSON.parse(r);
    if (id === 1) console.log('{"id":1,"result":{}}');
    if (id === 2) console.log(JSON.stringify({ id, result: { account: wie() ? { type: "chatgpt" } : null } }));
    if (id === 3) console.log(JSON.stringify({ id, result: { accountId: wie(), rateLimitResetCredits: null, rateLimits: { primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: null }, secondary: null } } }));
});
`;
