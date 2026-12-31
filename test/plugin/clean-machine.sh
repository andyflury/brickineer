#!/bin/bash
# Runs inside the clean-machine image as the user `parent`: serves the repository as a git remote over smart HTTP, adds it as a marketplace, installs the plugin, runs its SessionStart hook as Claude Code does, then the setup and a check of a small model.
set -euo pipefail
step() { printf '\n=== %s\n' "$*"; }

step "serve the repository as a git remote"
mkdir -p /tmp/src /tmp/git
tar -xf /srv/app.tar -C /tmp/src
git -C /tmp/src init -q -b main && git -C /tmp/src add -A && git -C /tmp/src -c user.name=test -c user.email=test@example.com commit -qm app
git clone -q --bare /tmp/src /tmp/git/brickineer.git
mkdir -p /tmp/www/cgi-bin
printf '#!/bin/sh\nGIT_PROJECT_ROOT=/tmp/git GIT_HTTP_EXPORT_ALL=1 exec git http-backend\n' > /tmp/www/cgi-bin/git
chmod +x /tmp/www/cgi-bin/git
(cd /tmp/www && python3 -m http.server --cgi 8000 > /tmp/http.log 2>&1 &)
sleep 1
git ls-remote http://localhost:8000/cgi-bin/git/brickineer.git

step "Playwright's download host"
if curl -sI -m 15 -o /dev/null https://cdn.playwright.dev/; then echo "cdn.playwright.dev answers"; else
  # Test-only: where Docker cannot reach cdn.playwright.dev, redirect Playwright's downloads to the hosts behind it.
  cat > /tmp/mirror.py <<'PY'
import http.server
class Redirect(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        p = self.path
        to = "https://storage.googleapis.com/chrome-for-testing-public/" + p[len("/builds/cft/"):] if p.startswith("/builds/cft/") else "https://playwright.download.prss.microsoft.com/dbazure/download/playwright" + p
        self.send_response(302); self.send_header("Location", to); self.end_headers()
http.server.HTTPServer(("127.0.0.1", 8001), Redirect).serve_forever()
PY
  (python3 /tmp/mirror.py > /dev/null 2>&1 &)
  export PLAYWRIGHT_DOWNLOAD_HOST=http://127.0.0.1:8001
  echo "cdn.playwright.dev does not answer from this container; Playwright downloads through a redirect to storage.googleapis.com and playwright.download.prss.microsoft.com"
fi

step "claude plugin validate"
claude plugin validate /tmp/src

step "add the marketplace and install the plugin"
claude plugin marketplace add http://localhost:8000/cgi-bin/git/brickineer.git
claude plugin install brickineer@brickineer
claude plugin list
root=$(ls -d ~/.claude/plugins/cache/brickineer/brickineer/*/ | head -1)
root=${root%/}
echo "CLAUDE_PLUGIN_ROOT=$root"
if [ -d "$root/node_modules" ]; then echo "Claude Code installed node_modules: $(ls "$root/node_modules" | wc -l) entries"; else echo "Claude Code installed no node_modules"; fi

step "the SessionStart hook through claude --init-only"
if claude --debug-file /tmp/init.log --init-only; then echo "claude --init-only exited 0"; else echo "claude --init-only failed"; fi
grep -i -m5 "sessionstart\|session-start" /tmp/init.log || true
envfile=$(ls ~/.claude/session-env/*/* 2> /dev/null | head -1 || true)

step "the SessionStart hook as Claude Code runs it"
data=$HOME/.claude/plugins/data/brickineer-brickineer
if [ -n "$envfile" ] && grep -q CLAUDE_PLUGIN_DATA "$envfile"; then
  echo "using the environment file written by claude --init-only: $envfile"
else
  envfile=/tmp/session-env.sh
  : > "$envfile"
  CLAUDE_ENV_FILE=$envfile CLAUDE_PLUGIN_ROOT=$root CLAUDE_PLUGIN_DATA=$data "$root/hooks/session-start.sh"
fi
sed 's/\(APIKEY=\).*/\1<hidden>/' "$envfile"

# Every following command runs as the Bash tool does: the environment file sourced and the plugin's bin/ on PATH.
set +u
. "$envfile"
set -u
export PATH="$root/bin:$PATH"

step "brickineer doctor (before setup)"
brickineer doctor || true

step "brickineer doctor --fix"
brickineer doctor --fix || true

step "Chromium's system libraries, as the doctor's fix says, then doctor --fix again"
sudo "$(command -v node)" "$root/node_modules/playwright-core/cli.js" install-deps chromium > /tmp/install-deps.log 2>&1 && echo "installed Chromium's system libraries" || { echo "install-deps failed"; tail -5 /tmp/install-deps.log; }
brickineer doctor --fix || true

step "brickineer init, then the parts and a small model of the tests"
brickineer init > /tmp/init.json
node -e 'const r=JSON.parse(require("fs").readFileSync("/tmp/init.json","utf8")); console.log(r.workspace, r.partTypes, "part types")'
cp /tmp/src/test/fixtures/workspace/inventory/inventory.csv ~/my-brickineer/inventory/
cp -r /tmp/src/test/fixtures/workspace/models/rolling-chassis ~/my-brickineer/models/
brickineer inventory rebuild

step "brickineer doctor --fix (builds the workspace's catalog)"
brickineer doctor --fix

step "brickineer doctor (after setup)"
brickineer doctor

step "brickineer check rolling-chassis"
cd ~/my-brickineer
brickineer check rolling-chassis
node -e 'for (const r of JSON.parse(require("fs").readFileSync("out/rolling-chassis/report.json","utf8"))) console.log(r.model, r.pose ?? "", "ok:", r.ok, "errors:", r.errors, "warnings:", r.warnings)'

step "brickineer viewer and library"
brickineer viewer rolling-chassis --out /tmp/chassis.html && ls -la /tmp/chassis.html
brickineer library && ls ~/my-brickineer/out/library ~/my-brickineer/out/library/models

step "done"
