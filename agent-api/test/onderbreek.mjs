// node --import: kills the service just before change number USAGE_PROEF_STAP to the profile folders or the config, like a power cut.
import fs from "node:fs";
const stap = Number(process.env.USAGE_PROEF_STAP), wortel = process.env.USAGE_PROEF_MAP;
let nr = 0;
for (const naam of ["mkdirSync", "writeFileSync", "fsyncSync", "renameSync", "rmSync"]) {
    const echt = fs[naam];
    fs[naam] = (doel, ...rest) => {
        const telt = typeof doel === "number" || String(doel).startsWith(`${wortel}/profielen/`) || String(doel).startsWith(`${wortel}/config.json`);
        if (telt && ++nr === stap) {
            fs.writeSync(2, `onderbroken voor ${naam}\n`);
            process.kill(process.pid, "SIGKILL");
        }
        return echt(doel, ...rest);
    };
}
