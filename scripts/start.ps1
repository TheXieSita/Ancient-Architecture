$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path -LiteralPath '.venv\Scripts\python.exe')) { throw '请先执行 scripts\setup.ps1。' }
if (-not (Test-Path -LiteralPath 'frontend\dist\index.html') -or -not (Select-String -LiteralPath 'frontend\dist\index.html' -Pattern 'gujian-agent-ui' -Quiet)) { throw '请先执行 npm --prefix frontend run build。' }
Write-Host '古建修缮局：http://127.0.0.1:8000 （仅本机访问，Ctrl+C 停止）'
& .\.venv\Scripts\python.exe -m backend.local_server
