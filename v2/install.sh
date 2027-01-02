#!/usr/bin/env bash
# Trial of Usage Dashboard v2 next to the old app. Run from its own checkout, never from the one of usage-api.
#   v2/install.sh <tailscale login> [<login> ...]
# Touches only usage-v2; https and the door to the tailnet are a separate step (see README.md).
set -euo pipefail
[ $# -ge 1 ] || { echo "Gebruik: v2/install.sh <tailscale-login> [...]" >&2; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
CONF="$HOME/.config/usage-v2"
# The only name v2 answers to.
HOST="$(tailscale status --json | node -e 'let t = ""; process.stdin.on("data", d => t += d).on("end", () => console.log(JSON.parse(t).Self.DNSName.replace(/\.$/, "")))')"
[ -n "$HOST" ] || { echo "Tailscale geeft geen naam voor deze server" >&2; exit 1; }
mkdir -p "$CONF" "$HOME/.config/systemd/user"; chmod 700 "$CONF"
# What else is in there stays: inloggen, uitnodigen, groepen, accounts.
(umask 077; node -e 'const fs = require("fs"), [pad, host, ...gebruikers] = process.argv.slice(1), oud = fs.existsSync(pad) ? JSON.parse(fs.readFileSync(pad, "utf8")) : {}; fs.writeFileSync(pad, JSON.stringify({ ...oud, host, gebruikers }, null, 2) + "\n")' "$CONF/config.json" "$HOST" "$@")
cat > "$HOME/.config/systemd/user/usage-v2.service" <<EOF
[Unit]
Description=Usage Dashboard v2 (trial, own socket only)

[Service]
ExecStart=$(command -v node) --max-old-space-size=64 $HERE/server.mjs
RuntimeDirectory=usage-v2
RuntimeDirectoryMode=0700
UMask=0077
Restart=on-failure
NoNewPrivileges=yes
MemoryMax=150M

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable usage-v2.service
systemctl --user restart usage-v2.service
