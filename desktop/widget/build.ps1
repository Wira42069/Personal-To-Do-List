# Compiles desktop\widget\KeelWidget.cs into data\KeelWidget.exe using Windows' built-in .NET Framework 4.x csc.exe.
# Pure Win32 UpdateLayeredWindow + GDI+ + WinForms (~20 MB RAM, 0% idle CPU, zero DirectX/Electron bloat).
param([switch]$Force)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent (Split-Path -Parent $here)
$src = Join-Path $here "KeelWidget.cs"
$ico = Join-Path $root "desktop\keel-widget.ico"
$dataDir = if ($env:KEEL_DATA_DIR) { [System.IO.Path]::GetFullPath($env:KEEL_DATA_DIR) } else { Join-Path $root "data" }
$outExe = Join-Path $dataDir "KeelWidget.exe"

New-Item -ItemType Directory -Path $dataDir -Force | Out-Null

$needsBuild = $Force -or (-not (Test-Path $outExe)) -or ((Get-Item $src).LastWriteTimeUtc -gt (Get-Item $outExe).LastWriteTimeUtc)
if (-not $needsBuild) {
  Write-Output $outExe
  exit 0
}

$fxCandidates = @(
  (Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319"),
  (Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319")
)
$fx = $fxCandidates | Where-Object { Test-Path (Join-Path $_ "csc.exe") } | Select-Object -First 1
if (-not $fx) { throw "Windows .NET Framework 4.x compiler (csc.exe) not found." }

$csc = Join-Path $fx "csc.exe"
$wpf = Join-Path $fx "WPF"

$argsList = @(
  "/nologo",
  "/optimize+",
  "/target:winexe",
  "/out:$outExe",
  "/r:System.Windows.Forms.dll",
  "/r:System.Drawing.dll",
  "/r:System.Web.Extensions.dll",
  "/r:$wpf\UIAutomationClient.dll",
  "/r:$wpf\UIAutomationTypes.dll",
  "/r:$wpf\WindowsBase.dll"
)
if (Test-Path $ico) { $argsList += "/win32icon:$ico" }
$argsList += $src

& $csc @argsList
if ($LASTEXITCODE -ne 0) { throw "KeelWidget.cs compilation failed (exit $LASTEXITCODE)." }

Write-Output $outExe
