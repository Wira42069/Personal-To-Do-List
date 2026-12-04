# Adds Keel to the Desktop and Start menu, like an installed app.
# Usage:  powershell -ExecutionPolicy Bypass -File desktop\install.ps1 [-StartAtLogin] [-Remove]
#   -StartAtLogin  also start Keel's background server when you sign in to Windows (no window opens)
#   -Remove        take the shortcuts away again (Keel's files and data are not touched)
param([switch]$StartAtLogin, [switch]$Remove)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$icon = Join-Path $here "keel.ico"
$desktop = [Environment]::GetFolderPath("Desktop")
$programs = [Environment]::GetFolderPath("Programs")
$startup = [Environment]::GetFolderPath("Startup")
$wscript = Join-Path $env:WINDIR "System32\wscript.exe"
$shell = New-Object -ComObject WScript.Shell

function New-KeelShortcut($path, $script, $description, $arguments = "") {
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = $wscript
  $lnk.Arguments = ('"{0}" {1}' -f (Join-Path $here $script), $arguments).Trim()
  $lnk.WorkingDirectory = $root
  $lnk.IconLocation = "$icon,0"
  $lnk.Description = $description
  $lnk.Save()
  Write-Host "  $path"
}

$paths = @(
  (Join-Path $desktop "Keel.lnk"),
  (Join-Path $programs "Keel.lnk"),
  (Join-Path $programs "Stop Keel.lnk"),
  (Join-Path $startup "Keel (background).lnk")
)

if ($Remove) {
  foreach ($p in $paths) { if (Test-Path $p) { Remove-Item $p -Force; Write-Host "Removed $p" } }
  exit 0
}

Write-Host "Adding Keel shortcuts:"
New-KeelShortcut $paths[0] "Keel.vbs" "Open Keel"
New-KeelShortcut $paths[1] "Keel.vbs" "Open Keel"
New-KeelShortcut $paths[2] "Stop Keel.vbs" "Save and stop Keel's background server"
if ($StartAtLogin) {
  New-KeelShortcut $paths[3] "Start Keel quietly.vbs" "Start Keel's background server at sign-in"
} elseif (Test-Path $paths[3]) {
  Remove-Item $paths[3] -Force
}
Write-Host "Done. Open Keel from the Desktop or the Start menu; right-click it on the taskbar to pin it."
