# Adds Keel and Keel Widget to the Desktop and Start menu, like installed apps.
# Usage:  powershell -ExecutionPolicy Bypass -File desktop\install.ps1 [-StartAtLogin] [-StartWidgetAtLogin] [-Remove]
#   -StartAtLogin        also start Keel's background server when you sign in to Windows (no window opens)
#   -StartWidgetAtLogin  also start the floating Clock / Stopwatch widget at sign-in
#   -Remove              take the shortcuts away again (Keel's files and data are not touched)
param([switch]$StartAtLogin, [switch]$StartWidgetAtLogin, [switch]$Remove)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$icon = Join-Path $here "keel.ico"
$widgetIcon = if (Test-Path (Join-Path $here "keel-widget.ico")) { Join-Path $here "keel-widget.ico" } else { $icon }
$desktop = [Environment]::GetFolderPath("Desktop")
$programs = [Environment]::GetFolderPath("Programs")
$startup = [Environment]::GetFolderPath("Startup")
$wscript = Join-Path $env:WINDIR "System32\wscript.exe"
$shell = New-Object -ComObject WScript.Shell

function New-KeelShortcut($path, $script, $description, $arguments = "", $icoPath = $icon) {
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = $wscript
  $lnk.Arguments = ('"{0}" {1}' -f (Join-Path $here $script), $arguments).Trim()
  $lnk.WorkingDirectory = $root
  $lnk.IconLocation = "$icoPath,0"
  $lnk.Description = $description
  $lnk.Save()
  Write-Host "  $path"
}

$paths = @(
  (Join-Path $desktop "Keel.lnk"),
  (Join-Path $desktop "Keel Widget.lnk"),
  (Join-Path $programs "Keel.lnk"),
  (Join-Path $programs "Keel Widget.lnk"),
  (Join-Path $programs "Stop Keel.lnk"),
  (Join-Path $startup "Keel (background).lnk"),
  (Join-Path $startup "Keel Widget.lnk")
)

if ($Remove) {
  foreach ($p in $paths) { if (Test-Path $p) { Remove-Item $p -Force; Write-Host "Removed $p" } }
  exit 0
}

Write-Host "Building native Keel Widget..."
& (Join-Path $here "widget\build.ps1") | Out-Null

Write-Host "Adding Keel shortcuts:"
New-KeelShortcut $paths[0] "Keel.vbs" "Open Keel" "" $icon
New-KeelShortcut $paths[1] "Keel Widget.vbs" "Open Keel floating Clock / Stopwatch Widget" "" $widgetIcon
New-KeelShortcut $paths[2] "Keel.vbs" "Open Keel" "" $icon
New-KeelShortcut $paths[3] "Keel Widget.vbs" "Open Keel floating Clock / Stopwatch Widget" "" $widgetIcon
New-KeelShortcut $paths[4] "Stop Keel.vbs" "Save and stop Keel's background server" "" $icon
if ($StartAtLogin) {
  New-KeelShortcut $paths[5] "Start Keel quietly.vbs" "Start Keel's background server at sign-in" "" $icon
} elseif (Test-Path $paths[5]) {
  Remove-Item $paths[5] -Force
}
if ($StartWidgetAtLogin) {
  New-KeelShortcut $paths[6] "Keel Widget.vbs" "Start Keel Clock / Stopwatch Widget at sign-in" "" $widgetIcon
} elseif (Test-Path $paths[6]) {
  Remove-Item $paths[6] -Force
}
Write-Host "Done. Open Keel or Keel Widget from the Desktop or Start menu; right-click Keel on the taskbar to pin it."
