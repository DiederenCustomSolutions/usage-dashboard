#!/bin/bash
# Brings the running usage-api on agents-pc up to date with GitHub main. Called by release.ps1 over
# ssh, no timer. By hand: ssh agents-controller 'bash ~/usage-dashboard-proef/agent-api/usage-api-update.sh'
# The service runs from its own clone (~/usage-api-centraal), so updating ~/usage-dashboard-proef
# does not reach it: until 24-12-2026 it kept running v0.37.0 and counted reasoning tokens twice.
# After the restart it must answer; if not, the previous code (and a migrated database) come back.
# Everything is in functions: bash has read all of it before git replaces this file.
set -euo pipefail
REPO="${USAGE_API_REPO:-$HOME/usage-api-centraal}"
CONFIG="${USAGE_API_CONFIG:-$HOME/.config/usage-api/config.json}"
TRIES="${USAGE_API_TRIES:-20}"
BACKUP="$HOME/.cache/usage-api-voor-update.sqlite"

# Never prints the token.
helper() {
    python3 - "$CONFIG" "$@" <<'PY'
import json, os, sqlite3, sys, urllib.request
config, wat, *rest = sys.argv[1:]
c = json.load(open(config, encoding="utf-8"))
pad = lambda p: os.path.join(os.path.dirname(config), p)
db = pad(c.get("historie_bestand") or "historie.sqlite")
versie = lambda p: sqlite3.connect(p).execute("PRAGMA user_version").fetchone()[0]
if wat == "db":
    print(db)
elif wat == "backup":
    if os.path.exists(rest[0]):
        os.remove(rest[0])
    if os.path.exists(db):
        doel = sqlite3.connect(rest[0])
        sqlite3.connect(db, timeout=30).backup(doel)
        if doel.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            sys.exit("backup is not ok")
elif wat == "migrated":
    sys.exit(0 if os.path.exists(rest[0]) and versie(rest[0]) != versie(db) else 1)
elif wat == "health":
    token = open(pad(c.get("token_bestand") or "token"), encoding="utf-8").read().strip()
    for u in ("/v1/usage", "/v1/verbruik?groep=account"):
        r = urllib.request.Request(f"http://127.0.0.1:{c.get('poort', 8787)}{u}", headers={"Authorization": "Bearer " + token})
        if json.load(urllib.request.urlopen(r, timeout=10)).get("fout"):
            sys.exit(1)
PY
}

healthy() {
    local i
    for ((i = 0; i < TRIES; i++)); do
        sleep 1
        helper health 2>/dev/null && return 0
    done
    return 1
}

main() {
    mkdir -p "$HOME/.cache"
    exec 9>"$HOME/.cache/usage-api-update.lock"
    flock -n 9 || { echo "usage-api: another update is still running"; return 1; }

    cd "$REPO"
    git fetch --quiet origin main
    local before target db f
    before=$(git rev-parse HEAD)
    target=$(git rev-parse origin/main)
    if [ "$before" = "$target" ]; then
        echo "usage-api: already up to date ($(git rev-parse --short HEAD))"
        return 0
    fi
    if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
        echo "usage-api: local changes in $REPO, not updating:"; git status --short --untracked-files=no
        return 1
    fi
    if git diff --quiet "$before" "$target" -- agent-api; then
        git merge --ff-only --quiet origin/main
        echo "usage-api: no changes in agent-api, service left running"
        return 0
    fi

    db=$(helper db)
    systemctl --user stop usage-api.service
    if ! (umask 077; helper backup "$BACKUP") || ! git merge --ff-only --quiet origin/main; then
        systemctl --user start usage-api.service
        echo "usage-api: backup or merge failed, old version started again"
        return 1
    fi
    if systemctl --user start usage-api.service && healthy; then
        echo "usage-api: updated ${before:0:7} -> ${target:0:7} and answering"
        return 0
    fi

    echo "usage-api: no good answer from ${target:0:7}, going back to ${before:0:7}"
    systemctl --user stop usage-api.service || true
    git reset --hard --quiet "$before"   # safe: no local changes, checked above
    if helper migrated "$BACKUP"; then
        # The old code may refuse a newer schema. The migrated file is kept.
        for f in "$db" "$db-wal" "$db-shm"; do [ ! -e "$f" ] || mv "$f" "$f.mislukt"; done
        cp -p "$BACKUP" "$db"
        echo "usage-api: database restored; migrated one kept as $db.mislukt"
    fi
    systemctl --user reset-failed usage-api.service 2>/dev/null || true
    systemctl --user start usage-api.service || true
    if healthy; then echo "usage-api: previous version answers again"
    else echo "usage-api: PREVIOUS VERSION DOES NOT ANSWER EITHER, check: journalctl --user -u usage-api"; fi
    return 1
}
main "$@"
exit $?
