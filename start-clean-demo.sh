#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
fail() { printf 'Organ AI clean-demo launcher: %s\n' "$1" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail 'Install Node.js 22.12 or newer and npm first.'
command -v npm >/dev/null 2>&1 || fail 'npm was not found; install Node.js with npm first.'
command -v lsof >/dev/null 2>&1 || fail 'lsof is required to check ports.'
command -v osascript >/dev/null 2>&1 || fail 'Terminal automation requires macOS osascript.'
command -v curl >/dev/null 2>&1 || fail 'curl is required for local readiness checks.'

node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22||(major===22&&minor<12)) process.exit(1)' || fail 'Node.js 22.12 or newer is required.'
[[ -f "$ROOT_DIR/node_modules/vite/package.json" ]] || fail 'Frontend dependencies are missing; run npm ci in the project root.'
[[ -f "$ROOT_DIR/server/node_modules/mysql2/package.json" ]] || fail 'Backend dependencies are missing; run npm ci in server/.'

for port in 5002 5175; do
    if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
        fail "Port $port is occupied. No process was stopped and no duplicate server was started."
    fi
done
lsof -nP -iTCP:3306 -sTCP:LISTEN >/dev/null 2>&1 || fail 'MySQL is not listening on port 3306.'

if ! (cd "$ROOT_DIR/server" && DB_NAME=obbs_demo_clean node --input-type=module -e '
import mysql from "mysql2/promise";
import { config } from "./config.js";
let connection;
try {
  if (process.env.DB_NAME !== "obbs_demo_clean" || config.db.database !== "obbs_demo_clean" || config.production) throw new Error();
  connection = await mysql.createConnection(config.db);
  const [[row]] = await connection.query("SELECT DATABASE() AS name");
  if (row.name !== "obbs_demo_clean") throw new Error();
  console.log("Read-only database check passed: obbs_demo_clean");
} catch {
  console.error("Database safety check failed. No server was started.");
  process.exitCode = 1;
} finally {
  await connection?.end();
}
'); then
    fail 'Could not verify obbs_demo_clean. No server was started.'
fi

escape_applescript() { local text="$1"; text="${text//\\/\\\\}"; text="${text//\"/\\\"}"; printf '%s' "$text"; }
open_terminal() { local escaped; escaped="$(escape_applescript "$1")"; osascript -e "tell application \"Terminal\" to do script \"$escaped\"" >/dev/null; }

server_dir="$(printf '%q' "$ROOT_DIR/server")"
project_dir="$(printf '%q' "$ROOT_DIR")"
api_command="cd $server_dir && export DB_NAME=obbs_demo_clean HOST=127.0.0.1 PORT=5002 CLIENT_ORIGIN=http://127.0.0.1:5175 SMTP_HOST= SMTP_USER= SMTP_PASSWORD= SMTP_FROM= && npm run start:clean-demo"
web_command="cd $project_dir && export OBBS_WEB_PORT=5175 OBBS_API_PORT=5002 && npm run dev"
open_terminal "$api_command" || fail 'Could not open a Terminal session for the clean-demo API.'
open_terminal "$web_command" || fail 'Could not open a Terminal session for the frontend; the API Terminal remains open.'

api_ready=0
for ((attempt = 0; attempt < 60; attempt += 1)); do
    if curl -fsS --max-time 1 'http://127.0.0.1:5002/api/demo-health' | node -e '
let body = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", (chunk) => body += chunk);
process.stdin.on("end", () => { try { const result = JSON.parse(body); process.exit(result.status === "ok" && result.service === "organ-ai-demo" && result.database === "obbs_demo_clean" ? 0 : 1); } catch { process.exit(1); } });'; then api_ready=1; break; fi
    sleep 1
done
[[ "$api_ready" == 1 ]] || fail 'The clean-demo API did not verify its obbs_demo_clean connection.'
web_ready=0
for ((attempt = 0; attempt < 60; attempt += 1)); do
    if curl -fsS --max-time 1 'http://127.0.0.1:5175/' >/dev/null; then web_ready=1; break; fi
    sleep 1
done
[[ "$web_ready" == 1 ]] || fail 'The clean-demo frontend did not become available.'
open 'http://127.0.0.1:5175'
printf 'Organ AI clean demo is ready at http://127.0.0.1:5175\nThe API uses obbs_demo_clean; server/.env was not changed.\n'
