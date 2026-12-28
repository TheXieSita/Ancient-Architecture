$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
& .\.venv\Scripts\python.exe -m pytest -q
if ($LASTEXITCODE -ne 0) { throw '后端测试失败。' }
npm --prefix frontend run build
if ($LASTEXITCODE -ne 0) { throw '前端构建失败。' }
Write-Host '后端与构建检查通过。启动服务后，运行 npm --prefix frontend test 进行浏览器测试。'
