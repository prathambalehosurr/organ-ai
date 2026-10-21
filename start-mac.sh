#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

fail() { printf 'Organ AI demo launcher: %s\n' "$1" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail 'Install Node.js 22.12 or newer and npm first.'
command -v npm >/dev/null 2>&1 || fail 'npm was not found; install Node.js with npm first.'
command -v lsof >/dev/null 2>&1 || fail 'lsof is required to check ports.'
command -v osascript >/dev/null 2>&1 || fail 'Terminal automation requires macOS osascript.'
command -v curl >/dev/null 2>&1 || fail 'curl is required for local readiness checks.'

node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22||(major===22&&minor<12)) process.exit(1)' || fail 'Node.js 22.12 or newer is required.'
[[ -f "$ROOT_DIR/node_modules/vite/package.json" ]] || fail 'Frontend dependencies are missing; run npm ci in the project root.'
[[ -f "$ROOT_DIR/server/node_modules/mysql2/package.json" ]] || fail 'Backend dependencies are missing; run npm ci in server/.'

for port in 5001 5174; do
    if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
        fail "Port $port is occupied. No process was stopped and no duplicate server was started."
    fi
done

if ! lsof -nP -iTCP:3306 -sTCP:LISTEN >/dev/null 2>&1; then
    fail 'MySQL is not listening on port 3306. Start your configured MySQL service manually, then rerun.'
fi

if ! (cd "$ROOT_DIR/server" && DB_NAME=obbs_demo node --input-type=module -e '
import mysql from "mysql2/promise";
import { config } from "./config.js";
let connection;
try {
  if (process.env.DB_NAME !== "obbs_demo" || config.db.database !== "obbs_demo" || config.production) throw new Error();
  connection = await mysql.createConnection(config.db);
  const [[row]] = await connection.query("SELECT DATABASE() AS name");
  if (row.name !== "obbs_demo") throw new Error();
  console.log("Read-only database check passed: obbs_demo");
} catch {
  console.error("Database safety check failed. No server was started.");
  process.exitCode = 1;
} finally {
  await connection?.end();
}
'); then
    fail 'Could not verify obbs_demo. Check the local server/.env connection settings and that the demo database exists.'
fi

escape_applescript() {
    local text="$1"
    text="${text//\\/\\\\}"
    text="${text//\"/\\\"}"
    printf '%s' "$text"
}

open_terminal() {
    local command escaped
    command="$1"
    escaped="$(escape_applescript "$command")"
    osascript -e "tell application \"Terminal\" to do script \"$escaped\"" >/dev/null
}

server_dir="$(printf '%q' "$ROOT_DIR/server")"
project_dir="$(printf '%q' "$ROOT_DIR")"
api_command="cd $server_dir && export DB_NAME=obbs_demo HOST=127.0.0.1 PORT=5001 CLIENT_ORIGIN=http://127.0.0.1:5174 SMTP_HOST= SMTP_USER= SMTP_PASSWORD= SMTP_FROM= && npm run start:demo"
web_command="cd $project_dir && export OBBS_WEB_PORT=5174 OBBS_API_PORT=5001 && npm run dev"

open_terminal "$api_command" || fail 'Could not open a Terminal session for the demo API.'
open_terminal "$web_command" || fail 'Could not open a Terminal session for the frontend; the API Terminal remains open.'

wait_for_url() {
    local url="$1"
    for ((attempt = 0; attempt < 60; attempt += 1)); do
        if curl -fsS --max-time 1 "$url" >/dev/null 2>&1; then return 0; fi
        sleep 1
    done
    return 1
}

wait_for_demo_api() {
    for ((attempt = 0; attempt < 60; attempt += 1)); do
        if curl -fsS --max-time 1 'http://127.0.0.1:5001/api/demo-health' | node -e '
let body = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => body += chunk);
process.stdin.on("end", () => {
    try {
        const result = JSON.parse(body);
        process.exit(result.status === "ok" && result.service === "organ-ai-demo" && result.database === "obbs_demo" ? 0 : 1);
    } catch { process.exit(1); }
});'; then return 0; fi
        sleep 1
    done
    return 1
}

wait_for_demo_api || fail 'The Organ AI demo API did not verify its obbs_demo connection; check its Terminal window.'
wait_for_url 'http://127.0.0.1:5174/' || fail 'The frontend did not become available; check its Terminal window.'
open 'http://127.0.0.1:5174'
printf 'Organ AI demo is ready at http://127.0.0.1:5174\nThe API uses obbs_demo; server/.env was not changed.\n'
