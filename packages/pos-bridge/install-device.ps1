param([string]$InstallDir = (Join-Path $env:LOCALAPPDATA "MGLStore\pos-bridge"))
$ErrorActionPreference = "Stop"
if (-not [Environment]::Is64BitOperatingSystem -or [Environment]::OSVersion.Version.Build -lt 22000) {
  throw "This device package targets Windows 11 x64. Compatibility exceptions require a separate tested release."
}
$Source = [IO.Path]::GetFullPath($PSScriptRoot)
$Destination = [IO.Path]::GetFullPath($InstallDir)
$Node = Join-Path $Source "runtime\node.exe"
if (-not (Test-Path $Node) -or -not (Test-Path (Join-Path $Source "dist\enroll-device.js"))) {
  throw "Use a complete Windows-built package including runtime and compiled source."
}
if (Test-Path $Destination) {
  Push-Location $Destination
  try {
    & $Node (Join-Path $Source "dist\pair.js") --check-safe
    if ($LASTEXITCODE -ne 0) { throw "Pending terminal operation: reconcile before upgrade." }
  } finally { Pop-Location }
}
if (-not $Source.Equals($Destination, [StringComparison]::OrdinalIgnoreCase)) {
  if (Test-Path $Destination) {
    & (Join-Path $Source "stop-installed-bridge.ps1") -BridgeDir $Destination
  }
  New-Item -ItemType Directory -Path $Destination -Force | Out-Null
  # Never mirror/delete the target: preserve local config, logs, credentials and financial evidence.
  & robocopy.exe $Source $Destination /E /XD .git .turbo logs release /XF bridge.env device-credentials.json bridge-credentials.json /R:2 /W:1 /NP
  if ($LASTEXITCODE -ge 8) { throw "Device package copy failed." }
}
$EnvPath = Join-Path $Destination "bridge.env"
if (-not (Test-Path $EnvPath)) {
  "BRIDGE_PROVIDER=none`r`nBRIDGE_PORT=7420" | Set-Content -LiteralPath $EnvPath -Encoding ASCII
}
# Same host and task as PGW. Enrollment is neutral and does not alter payment provider settings.
& $env:ComSpec /d /c "`"$(Join-Path $Destination 'enroll-device.cmd')`""
if ($LASTEXITCODE -ne 0) { throw "Enrollment did not complete." }
