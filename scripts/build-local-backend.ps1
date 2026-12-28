param([string]$Python = '.venv\Scripts\python.exe')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
& npm.cmd --prefix frontend run build
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }

$resources = @(
    'backend/data;backend/data'
    'backend/capture_model.json;backend'
    'frontend/dist;frontend/dist'
    'frontend/public/examples;frontend/public/examples'
    'clients/deployment.json;clients'
    'AGENTS.md;.'
    'backend/collab/blender_build.py;backend/collab'
    'backend/collab/blender_parts.py;backend/collab'
    'backend/collab/blender_verify.py;backend/collab'
)
$arguments = @(
    '--noconfirm', '--clean', '--name', 'gujian-service', '--distpath', 'work/backend-dist',
    '--workpath', 'work/pyinstaller', '--specpath', 'work', '--paths', '.',
    '--collect-submodules', 'uvicorn', '--copy-metadata', 'mcp'
)
foreach ($item in $resources) { $arguments += @('--add-data', "$PWD/$item") }
& $Python -m PyInstaller @arguments clients/backend_entry.py
if ($LASTEXITCODE -ne 0) { throw 'Desktop service build failed' }
