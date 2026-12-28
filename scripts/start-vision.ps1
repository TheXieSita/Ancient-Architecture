# 启动项目内已准备的 Qwen3-VL 模型（仅本机访问）。
param([switch]$IfConfigured)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root 'work\vision-runtime'
if ($IfConfigured) {
    $selected = $env:VISION_BASE_URL
    $config = Join-Path $root '.env'
    if (-not $selected -and (Test-Path -LiteralPath $config)) {
        $setting = Get-Content -LiteralPath $config | Where-Object { $_ -match '^\s*VISION_BASE_URL\s*=' } | Select-Object -Last 1
        if ($setting) { $selected = ($setting -split '=',2)[1].Trim().Trim([char]39,[char]34) }
    }
    if ($selected -ne 'http://127.0.0.1:18196/v1') { return }
}
$exe = Join-Path $dir 'bin\llama-server.exe'
foreach ($file in @($exe,(Join-Path $dir 'language.gguf'),(Join-Path $dir 'vision.gguf'),(Join-Path $dir 'local.key'))) {
    if (-not (Test-Path -LiteralPath $file)) { throw "缺少本地模型文件，请查看 docs/vision-review.md。 $file" }
}
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -eq 18196 })
if ($listeners.Count) {
    $owner = Get-Process -Id $listeners[0].OwningProcess -ErrorAction Stop
    if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1' -or $owner.Path -ne $exe) {
        throw '本地模型端口已由其他服务占用，请先确认进程。'
    }
    Write-Host '本地视觉模型进程已在监听。'
    return
}
$service = Start-Process -FilePath $exe -ArgumentList '-m','language.gguf','--mmproj','vision.gguf','--alias','qwen3vl-2b-local','--host','127.0.0.1','--port','18196','--api-key-file','local.key','-ngl','99','-c','8192','-np','1','--image-max-tokens','768','--no-webui' -WorkingDirectory $dir -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $dir 'server.err.log') -RedirectStandardOutput (Join-Path $dir 'server.out.log')
for ($i=0;$i -lt 40;$i++) {
    Start-Sleep -Milliseconds 750
    if ($service.HasExited) { throw '模型服务启动失败，请检查 work\vision-runtime\server.err.log。' }
    $probe = [Net.WebClient]::new()
    $probe.Proxy = $null
    try {
        $ping = $probe.DownloadString('http://127.0.0.1:18196/health') | ConvertFrom-Json
        if ($ping.status -eq 'ok') { Write-Host '本地视觉模型已就绪。'; return }
    } catch {} finally { $probe.Dispose() }
}
throw '模型仍未就绪，请检查本地日志。'
