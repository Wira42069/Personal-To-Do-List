# Starts Keel quietly every time you sign in to Windows, so reminders, Obsidian sync and the
# MCP tools are always available. Run once:  powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1
# Remove it again with:                      powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1 -Remove
param([switch]$Remove)

$root = Split-Path -Parent $PSScriptRoot
$startup = [Environment]::GetFolderPath("Startup")
$link = Join-Path $startup "Keel.lnk"

if ($Remove) {
  if (Test-Path $link) { Remove-Item $link -Confirm:$false; "Removed Keel from startup." } else { "Keel wasn't set to start with Windows." }
  return
}

$node = (Get-Command node -ErrorAction Stop).Source
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = $node
$shortcut.Arguments = "`"$(Join-Path $root 'server\index.js')`""
$shortcut.WorkingDirectory = $root
$shortcut.WindowStyle = 7  # minimized
$shortcut.Description = "Keel"
$shortcut.Save()
"Keel will start when you sign in. Open http://localhost:5335 any time."
