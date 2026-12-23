param([string]$BridgeDir = (Join-Path $env:LOCALAPPDATA "MGLStore\pos-bridge"))
$ErrorActionPreference = "Stop"
$Payload = Join-Path $PSScriptRoot "operation-journal.js"
$Target = Join-Path $BridgeDir "dist\operation-journal.js"
$StopScript = Join-Path $BridgeDir "stop-installed-bridge.ps1"
$StartScript = Join-Path $BridgeDir "start-windows.cmd"
if (!(Test-Path -LiteralPath $Payload) -or !(Test-Path -LiteralPath $Target) -or !(Test-Path -LiteralPath $StopScript) -or !(Test-Path -LiteralPath $StartScript)) {
  throw "Expected installed bridge files were not found. Supply the correct -BridgeDir; no files were changed."
}
$Backup = Join-Path $BridgeDir ("backups\pending-lock-fix-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory -Path $Backup -Force | Out-Null
Copy-Item -LiteralPath $Target -Destination (Join-Path $Backup "operation-journal.js")
# Only stop this bridge. Preserve bridge.env, pairing credentials and every journal entry.
& $StopScript -BridgeDir $BridgeDir
try {
  Copy-Item -LiteralPath $Payload -Destination $Target -Force
} catch {
  Copy-Item -LiteralPath (Join-Path $Backup "operation-journal.js") -Destination $Target -Force
  throw
} finally {
  Start-Process -FilePath $env:ComSpec -ArgumentList @("/c", ('"' + $StartScript + '"')) -WorkingDirectory $BridgeDir -WindowStyle Hidden | Out-Null
}
Write-Host "Bridge updated and restarted. Previous payment records are retained for review."
Write-Host "Refresh the cashier page before the next transaction."
