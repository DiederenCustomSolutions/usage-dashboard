#!/bin/bash
# Test of usage-api-update.sh (Linux, no real service): throwaway repos, a fake systemctl and a
# mini server. The test folder stays in /tmp.
set -euo pipefail
SCRIPT="$(cd "$(dirname "$0")/.." && pwd)/usage-api-update.sh"
T=$(mktemp -d); export HOME="$T/home" T
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
trap '[ ! -f "$T/pid" ] || kill "$(cat "$T/pid")" 2>/dev/null || true' EXIT
mkdir -p "$HOME/.config/usage-api" "$T/bin"
export USAGE_API_REPO="$T/live" USAGE_API_TRIES=4 PORT=18799 PATH="$T/bin:$PATH"
unset USAGE_API_CONFIG
CONF="$HOME/.config/usage-api"; DB="$CONF/historie.sqlite"
echo "{\"poort\":$PORT}" > "$CONF/config.json"; echo testtoken > "$CONF/token"
cat > "$T/bin/systemctl" <<'S'
#!/bin/bash
echo "$2" >> "$T/calls"
case "$2" in
  stop) [ ! -f "$T/pid" ] || { kill "$(cat "$T/pid")" 2>/dev/null || true; : > "$T/pid"; sleep 0.3; } ;;
  start) python3 "$T/live/agent-api/server.py" >/dev/null 2>&1 9>&- & echo $! > "$T/pid" ;;
esac
S
chmod +x "$T/bin/systemctl"
server() {   # server <name> <schema> <ok|broken>
    cat > "$T/src/agent-api/server.py" <<P
import http.server, json, os, sqlite3
c = sqlite3.connect(os.path.expanduser("~/.config/usage-api/historie.sqlite"))
v = c.execute("pragma user_version").fetchone()[0]
if v > $2: raise SystemExit("schema too new")
c.execute("create table if not exists t(x)"); c.execute("pragma user_version=$2"); c.commit()
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        ok = "$3" == "ok" and self.headers["Authorization"] == "Bearer testtoken"
        self.send_response(200 if ok else 503); self.end_headers(); self.wfile.write(json.dumps({"name": "$1"}).encode())
http.server.HTTPServer(("127.0.0.1", $PORT), H).serve_forever()
P
}
push() { git -C "$T/src" add -A; git -C "$T/src" commit -qm "$1"; git -C "$T/src" push -q origin HEAD:main; }
name() { curl -s -H 'Authorization: Bearer testtoken' "http://127.0.0.1:$PORT/v1/usage"; }
schema() { python3 -c 'import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute("pragma user_version").fetchone()[0])' "$DB"; }
run() { : > "$T/calls"; rc=0; out=$(bash "$SCRIPT" 2>&1) || rc=$?; all="${all:-}$out"; }
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1: rc=$rc $out"; exit 1; fi; }

git init -q --bare -b main "$T/origin.git"; git clone -q "$T/origin.git" "$T/src" 2>/dev/null
mkdir "$T/src/agent-api"; server een 1 ok; push een
git clone -q "$T/origin.git" "$T/live"; systemctl --user start x; sleep 1

run; check "up to date: service untouched" '[ $rc = 0 ] && [ ! -s "$T/calls" ]'
echo x > "$T/src/README.md"; push docs
run; check "only other files: merged, service untouched" '[ $rc = 0 ] && [ ! -s "$T/calls" ] && [ -f "$T/live/README.md" ]'
server twee 2 ok; push twee
run; check "new version runs, schema migrated" '[ $rc = 0 ] && [[ "$(name)" == *twee* ]] && [ "$(schema)" = 2 ]'
server drie 3 broken; push drie
run; check "bad version: old code and database back" '[ $rc = 1 ] && [[ "$(name)" == *twee* ]] && [ "$(schema)" = 2 ] && [ -f "$DB.mislukt" ]'
server vier 2 ok; push vier; echo "# local" >> "$T/live/agent-api/server.py"
run; check "local changes: refused, service untouched" '[ $rc = 1 ] && [ ! -s "$T/calls" ] && [[ "$(name)" == *twee* ]]'
git -C "$T/live" checkout -q -- .
run; check "next good version after a rollback" '[ $rc = 0 ] && [[ "$(name)" == *vier* ]]'
check "token never printed" '[[ "$all" != *testtoken* ]]'
echo "all ok"
