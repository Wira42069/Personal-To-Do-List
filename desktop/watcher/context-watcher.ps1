# Runs Keel's native Windows SetWinEventHook + UIAutomation context watcher in-memory.
param([int]$IgnorePid = 0)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$cs = Get-Content -LiteralPath (Join-Path $here "ContextWatcher.cs") -Raw -Encoding UTF8

Add-Type -TypeDefinition $cs -ReferencedAssemblies @(
  "System.Windows.Forms",
  "UIAutomationClient",
  "UIAutomationTypes",
  "WindowsBase"
)

[KeelWatcher.Runner]::Run($IgnorePid)
