@echo off
setlocal
cd /d "%~dp0"
title Organ AI demo launcher

where node >nul 2>nul || goto :node_missing
where npm >nul 2>nul || goto :node_missing
node -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major>22||(major===22&&minor>=12)?0:1)"
if errorlevel 1 goto :node_version
if not exist "%~dp0node_modules\vite\package.json" goto :dependencies_missing
if not exist "%~dp0server\node_modules\mysql2\package.json" goto :dependencies_missing

for %%P in (5001 5174) do (
    netstat -ano -p tcp | findstr /R /C:":%%P .*LISTENING" >nul
    if not errorlevel 1 (
        echo Port %%P is already in use. No server was started and no process was stopped.
        goto :blocked
    )
)

netstat -ano -p tcp | findstr /R /C:":3306 .*LISTENING" >nul
if errorlevel 1 goto :mysql_missing

pushd "%~dp0server"
set "DB_NAME=obbs_demo"
node --input-type=module -e "import mysql from 'mysql2/promise'; import {config} from './config.js'; let c; try { if(process.env.DB_NAME!=='obbs_demo'||config.db.database!=='obbs_demo'||config.production) throw 0; c=await mysql.createConnection(config.db); const [[r]]=await c.query('SELECT DATABASE() AS name'); if(r.name!=='obbs_demo') throw 0; console.log('Read-only database check passed: obbs_demo'); } catch { console.error('Database safety check failed. No server was started.'); process.exitCode=1; } finally { await c?.end(); }"
set "DB_CHECK=%ERRORLEVEL%"
popd
if not "%DB_CHECK%"=="0" goto :database_missing

start "Organ AI API — obbs_demo" /D "%~dp0server" cmd /k "set DB_NAME=obbs_demo&&set HOST=127.0.0.1&&set PORT=5001&&set CLIENT_ORIGIN=http://127.0.0.1:5174&&set SMTP_HOST=&&set SMTP_USER=&&set SMTP_PASSWORD=&&set SMTP_FROM=&&npm run start:demo"
start "Organ AI Frontend" /D "%~dp0" cmd /k "set OBBS_WEB_PORT=5174&&set OBBS_API_PORT=5001&&npm run dev"

powershell -NoProfile -Command "$until=(Get-Date).AddSeconds(60); do { try { $api=Invoke-RestMethod 'http://127.0.0.1:5001/api/demo-health' -TimeoutSec 1; $ui=Invoke-WebRequest 'http://127.0.0.1:5174/' -TimeoutSec 1 -UseBasicParsing; if($api.status -eq 'ok' -and $api.service -eq 'organ-ai-demo' -and $api.database -eq 'obbs_demo' -and $ui.StatusCode -eq 200){exit 0} } catch {}; Start-Sleep -Milliseconds 500 } while((Get-Date) -lt $until); exit 1"
if errorlevel 1 goto :startup_failed

start "" "http://127.0.0.1:5174"
echo Organ AI demo is ready at http://127.0.0.1:5174
echo The API uses obbs_demo. The existing server/.env was not changed.
echo Keep the API and Frontend terminal windows open while presenting.
pause
exit /b 0

:node_missing
echo Node.js and npm are required. Install Node.js 22.12 or newer, then try again.
goto :blocked
:node_version
echo Node.js 22.12 or newer is required.
goto :blocked
:dependencies_missing
echo Dependencies are missing. Run npm ci in the project root and in server, then try again.
goto :blocked
:mysql_missing
echo MySQL is not listening on port 3306. Start MySQL manually in the XAMPP Control Panel, then rerun this launcher.
goto :blocked
:database_missing
echo Could not verify the obbs_demo database using the process-local DB_NAME override. No API was started.
goto :blocked
:startup_failed
echo The API or frontend did not become ready. Check both terminal windows; no browser was opened.
:blocked
pause
exit /b 1
