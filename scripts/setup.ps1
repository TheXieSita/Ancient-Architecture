$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
if (-not (Get-Command python -ErrorAction SilentlyContinue)) { throw '请先安装 Python 3.11 或更高版本。' }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw '请先安装 Node.js 22 与 npm。' }
if (-not (Test-Path -LiteralPath '.venv\Scripts\python.exe')) {
    python -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw '创建虚拟环境失败。' }
}
& .\.venv\Scripts\python.exe -m pip install -r requirements.lock.txt
if ($LASTEXITCODE -ne 0) { throw 'Python 依赖安装失败，请检查网络与 Python 版本。' }
npm --prefix frontend ci --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw '前端依赖安装失败。' }
npm --prefix frontend run build
if ($LASTEXITCODE -ne 0) { throw '前端构建失败。' }
Write-Host '环境准备完成。运行 .\scripts\start.ps1，打开 http://127.0.0.1:8000'
