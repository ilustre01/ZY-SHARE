param([switch]$NoElevation)
$ErrorActionPreference = 'Stop'
$appDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$service = Get-Service -Name 'ZYSharePrivateMediaServer' -ErrorAction SilentlyContinue
if ($service) {
  $serviceExe = Join-Path $appDir 'service\ZYShareService.exe'
  if ($NoElevation) {
    & $serviceExe stop
  } else {
    Start-Process -FilePath $serviceExe -ArgumentList 'stop' -WorkingDirectory (Split-Path $serviceExe) -Verb RunAs -Wait
  }
  exit 0
}
$configDir = Join-Path $env:ProgramData 'ZY SHARE'
$envFile = Join-Path $configDir '.env'
$dataDir = Join-Path $configDir 'data'
if (Test-Path -LiteralPath $envFile) {
  $line = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^\s*ZY_DATA_DIR\s*=' } | Select-Object -First 1
  if ($line -and $line -match '^\s*ZY_DATA_DIR\s*=\s*"?([^"\r\n]+)') { $dataDir = $Matches[1] -replace '/', '\' }
}
$pidFile = Join-Path $dataDir 'zy-share.pid'
if (Test-Path -LiteralPath $pidFile) {
  $serverPid = 0
  [void][int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$serverPid)
  if ($serverPid -gt 0) { & taskkill.exe /PID $serverPid /T /F 2>$null | Out-Null }
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
}
Write-Host 'ZY SHARE detenido.'
