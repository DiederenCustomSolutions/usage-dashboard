#!/usr/bin/env bash
# Trial of Usage Dashboard v2 next to the old app. Run from its own checkout, never from the one of usage-api.
#   v2/install.sh <tailscale login> [<login> ...]
# Touches only usage-v2; https and the door to the tailnet are a separate step (see README.md).
set -euo pipefail
[ $# -ge 1 ] || { echo "Gebruik: v2/install.sh <tailscale-login> [...]" >&2; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
CONF="$HOME/.config/usage-v2"
mkdir -p "$CONF" "$HOME/.config/systemd/user"; chmod 700 "$CONF"
(umask 077; node -e 'process.stdout.write(JSON.stringify({ poort: 8790, gebruikers: process.argv.slice(1) }, null, 2) + "\n")' "$@" > "$CONF/config.json")
cat > "$HOME/.config/systemd/user/usage-v2.service" <<EOF
[Unit]
Description=Usage Dashboard v2 (trial, loopback only)

[Service]
ExecStart=$(command -v node) --max-old-space-size=64 $HERE/server.mjs
Restart=on-failure
NoNewPrivileges=yes
MemoryMax=150M

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable usage-v2.service
systemctl --user restart usage-v2.service
