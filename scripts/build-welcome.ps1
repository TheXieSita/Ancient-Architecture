# Windows PowerShell 5.1 or PowerShell 7. Use the .NET Framework already supplied by Windows.
[CmdletBinding()]
param(
  [ValidateSet('Open','Launcher','Setup','PreviewSetup','PreviewLauncher')][string]$Mode='Launcher',
  [switch]$Agent,
  [string]$OutputDirectory,
  [string]$PackageDirectory
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$ui=Join-Path $root 'clients\welcome'
$fx=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$compiler=Join-Path $fx 'csc.exe'
$active=$Mode -eq 'Open'
$setup=$Mode -like '*Setup'
$preview=$Mode -like 'Preview*'
if (!$OutputDirectory) { $OutputDirectory=Join-Path $root 'work\welcome' }
if (!$PackageDirectory) { $PackageDirectory=Join-Path $root 'work\windows-package' }
if ($active) { $OutputDirectory=Join-Path ([IO.Path]::GetTempPath()) ('GujianLaunch-'+[guid]::NewGuid().ToString('N')) }
$utf8=[Text.UTF8Encoding]::new($false)
try {
  [void][IO.Directory]::CreateDirectory($OutputDirectory)
  $dest=(Resolve-Path -LiteralPath $OutputDirectory).Path
  $file=if ($setup) {'gujian-1.0.0-windows-x64.exe'} else {'Gujian.exe'}
  if ($preview) {$file='Preview-'+$file}
  $out=Join-Path $dest $file
  $defines=@()
  $kind='winexe'
  if ($preview) { $defines+='PREVIEW';$kind='exe' }
  if ($setup) { $defines+='SETUP' }
  $options=@('/nologo','/optimize+','/platform:x64','/codepage:65001',"/target:$kind","/out:$out",
     "/win32icon:$root\clients\assets\gujian.ico","/win32manifest:$ui\app.manifest",
     "/resource:$ui\Shell.xaml,layout","/resource:$root\frontend\public\launch\linlin.png,linlin",
     "/resource:$root\frontend\public\backgrounds\bg-desk.jpg,garden",
     "/resource:$root\frontend\public\gujian.png,badge",
     "/reference:$fx\WPF\PresentationCore.dll","/reference:$fx\WPF\PresentationFramework.dll",
     "/reference:$fx\WPF\WindowsBase.dll",'/reference:System.Xaml.dll','/reference:System.Windows.Forms.dll')
  if ($defines.Count) { $options+='/define:'+($defines -join ';') }
  if ($setup -and !$preview) {
    $source=Join-Path $PackageDirectory $file
    $tree=(Resolve-Path -LiteralPath (Join-Path $PackageDirectory 'win-unpacked')).Path
    if ((Test-Path -LiteralPath $out) -or !(Test-Path -LiteralPath $source -PathType Leaf)) {
      throw 'Choose a fresh output directory and a complete application package.'
    }
    $manifest=Join-Path $dest 'install-files.txt'
    $items=[Collections.Generic.List[string]]::new()
    $items.Add((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash)
    $checked=0
    foreach ($entry in (Get-ChildItem -LiteralPath $tree -File -Recurse -Force)) {
      $path=$entry.FullName.Substring($tree.Length+1)
      $sha='-'
      if ($path -match '^[^\\]+\.exe$|^resources\\app\.asar$|^resources\\service\\gujian-service\.exe$|\\frontend\\dist\\(index\.html|assets\\index-[^\\]+\.js|examples\\song-hall[^\\]*\.glb(?:\.br)?)$') {
        $sha=(Get-FileHash -LiteralPath $entry.FullName -Algorithm SHA256).Hash
        $checked++
      }
      if ($sha -ne '-' -or $entry.Length -ge 262144) {
        $items.Add(('{0}|{1}|{2}' -f $entry.Length,$sha,$path))
      }
    }
    if ($checked -lt 8) {throw 'The unpacked service or the web assets are missing.'}
    [IO.File]::WriteAllLines($manifest,$items,$utf8)
    $options+="/resource:$manifest,manifest"
    $options+="/resource:$source,package"
  }
  $options+=@("$ui\Shell.cs","$ui\Launcher.cs","$ui\Setup.cs")
  $diagnostics=& $compiler @options 2>&1
  if ($LASTEXITCODE -ne 0) {throw ($diagnostics -join [Environment]::NewLine)}
  if ($preview) {
    & $out $dest
    if ($LASTEXITCODE -ne 0) {throw 'Could not render the window preview.'}
  } elseif ($active) {
    $arg=@{FilePath=$out;WorkingDirectory=$root;PassThru=$true}
    if ($Agent) {$arg['ArgumentList']=@('--agent')}
    # This is the interactive main window opened by the user, not a background helper.
    $window=Start-Process @arg
    # Only wait for the window. The local service may stay alive for hours.
    $window.WaitForExit()
    if ($window.ExitCode -ne 0) {exit $window.ExitCode}
  } else { Write-Output $out }
} catch {
  if (!$active) {throw}
  Add-Type -AssemblyName PresentationFramework
  [void][Windows.MessageBox]::Show("未能启动图形界面。可用 --console 进入命令行。"+[Environment]::NewLine+$_.Exception.Message,'古建修缮局')
  exit 1
} finally {
  if ($active -and $out -and (Test-Path -LiteralPath $out -PathType Leaf)) {
    Remove-Item -LiteralPath $out -ErrorAction SilentlyContinue
    if ((Test-Path -LiteralPath $dest) -and ![IO.Directory]::EnumerateFileSystemEntries($dest).GetEnumerator().MoveNext()) {
      [IO.Directory]::Delete($dest,$false)
    }
  }
}
