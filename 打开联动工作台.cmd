@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
title 古建修缮局 V1.0
if not "%~2"=="" goto usageError
if "%~1"=="" goto home
if /i "%~1"=="--home" goto home
if /i "%~1"=="--agent" goto agent
if /i "%~1"=="--console" goto console
if /i "%~1"=="--dev" goto dev
if /i "%~1"=="--remote" goto remote
if /i "%~1"=="--help" goto help
if "%~1"=="/?" goto help
:usageError
echo 未识别的启动选项。请用 --help 查看可用方式。
exit /b 2

:help
echo 双击此文件直接打开本机工作台，可从顶栏进入 Agent 协作中心。
echo   --agent     直接进入协作中心
echo   --console   用命令行诊断本机启动
echo   --dev       启动前端开发环境
echo   --remote    使用已配置的 SSH 隧道连接远程工作台
exit /b 0

:home
set "target=--home"
set "mode="
goto window
:agent
set "target="
set "mode=-Agent"
:window
set "engine=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%engine%" goto local
if not exist "scripts\build-welcome.ps1" goto local
start "" /min "%engine%" -WindowStyle Hidden -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0scripts\build-welcome.ps1" -Mode Open %mode%
if errorlevel 1 goto local
exit /b 0
:console
set "target=--home"
:local
if not exist ".venv\Scripts\python.exe" goto setup
if not exist "frontend\dist\index.html" goto setup
".venv\Scripts\python.exe" -B -X utf8 "scripts\open_agent_center.py" %target%
if errorlevel 1 goto failed
exit /b 0

:remote
echo 请先在 SSH 配置中设置专用账号别名 gujian-tunnel，核对并保存服务器公钥。
echo 连接成功后，在浏览器打开 http://127.0.0.1:8008/ 并保持窗口开启。
ssh -o ExitOnForwardFailure=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o PasswordAuthentication=no -N -L 127.0.0.1:8008:127.0.0.1:18080 gujian-tunnel
set "status=%errorlevel%"
if not "%status%"=="0" pause
exit /b %status%

:dev
setlocal EnableDelayedExpansion
title 古建修缮局 - 前端开发
where npm.cmd >nul 2>nul || goto :setup
if not exist "frontend\node_modules\.bin\vite.cmd" goto :setup
if not exist "frontend\dist\index.html" goto :setup
findstr /L /C:"gujian-agent-ui" "frontend\dist\index.html" >nul || goto :setup

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-vision.ps1" -IfConfigured
if errorlevel 1 echo 本地视觉服务未就绪，请查看提示。仍可使用其他工作台功能。

echo 正在检查本机照片会勘接口……
powershell.exe -NoProfile -Command ^
  "function Ready { try { $raw = curl.exe --noproxy '*' -fsS --max-time 2 http://127.0.0.1:8000/openapi.json 2>$null; if ($LASTEXITCODE -ne 0) { return $false }; if (-not (($raw | ConvertFrom-Json).paths.'/api/repair/jobs/{jid}/workbench'.get)) {return $false}; $agent = curl.exe --noproxy '*' -fsS --max-time 2 http://127.0.0.1:8000/api/agent/instance 2>$null; if ($LASTEXITCODE -ne 0) { return $false }; $info = $agent | ConvertFrom-Json; return ($info.integrated -and $info.instance -and ($info.instance -ceq (Get-Content -Raw -LiteralPath 'work/agent-center/instance.txt' -ErrorAction Stop))) } catch { return $false } };" ^
  "if (Ready) { exit 0 }; if (Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue) { exit 3 }; if (-not (Test-Path '.venv\Scripts\python.exe')) { exit 2 };" ^
  "$service = Start-Process -FilePath '.venv\Scripts\python.exe' -ArgumentList '-m','backend.local_server' -WorkingDirectory (Get-Location).Path -WindowStyle Hidden -PassThru;" ^
  "for ($i=0; $i -lt 65; $i++) { Start-Sleep -Milliseconds 350; if (Ready) { exit 0 }; if ($service.HasExited) { break } }; exit 1"
if errorlevel 3 goto :outdated
if errorlevel 2 goto :setup
if errorlevel 1 (
  echo 后端未能在 8000 端口启动。请检查端口占用，或运行 scripts\start.ps1 查看错误。
  goto :failed
)

curl.exe --noproxy "*" -fsS --max-time 2 http://127.0.0.1:5173/src/features/desk/PhotoDesk.tsx 2>nul | findstr /L /C:"function PhotoDesk(" >nul
if not errorlevel 1 (
  echo 前端已在运行，正在打开首页。
  if /i not "!BROWSER!"=="none" start "" "http://127.0.0.1:5173/"
  exit /b 0
)

echo 正在启动前端，浏览器将自动打开。请保留本窗口，按 Ctrl+C 可停止前端。
call npm.cmd --prefix frontend run dev -- --port 5173 --strictPort --open
if errorlevel 1 goto :failed
exit /b 0

:outdated
echo 8000 端口上的后端版本过旧或不是本项目，无法使用最新 3D 修缮工作台。
echo 请关闭旧后端并重新运行 scripts\start.ps1，再启动前端。刷新浏览器不能更新后端进程。
goto :failed

:setup
echo 缺少运行环境或依赖。请先按 README 安装 Node.js、Python，并运行 scripts\setup.ps1。
:failed
pause
exit /b 1
