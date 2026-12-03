param([switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$appDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$configDir = Join-Path $env:ProgramData 'ZY SHARE'
$envFile = Join-Path $configDir '.env'
$nodeExe = Join-Path $appDir 'runtime\node.exe'
$serverFile = Join-Path $appDir 'server.mjs'

if (-not (Test-Path -LiteralPath $nodeExe)) { throw "No se encuentra el runtime incluido: $nodeExe" }
if (-not (Test-Path -LiteralPath $serverFile)) { throw "No se encuentra el servidor compilado: $serverFile" }
if (-not (Test-Path -LiteralPath $envFile)) { throw "No existe la configuración. Repara o reinstala ZY SHARE." }

# If the Windows service is installed, delegate to it to avoid a second server instance.
$service = Get-Service -Name 'ZYSharePrivateMediaServer' -ErrorAction SilentlyContinue
if ($service) {
  $serviceExe = Join-Path $appDir 'service\ZYShareService.exe'
  if ($service.Status -ne 'Running') {
    Start-Process -FilePath $serviceExe -ArgumentList 'start' -WorkingDirectory (Split-Path $serviceExe) -Verb RunAs -Wait
  }
  if ($OpenBrowser) { Start-Process 'http://localhost:8787' }
  exit 0
}

$env:ZY_ENV_FILE = $envFile
$env:NODE_ENV = 'production'
$port = 8787
$portLine = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^\s*PORT\s*=' } | Select-Object -First 1
if ($portLine -and $portLine -match '^\s*PORT\s*=\s*([0-9]+)') { $port = [int]$Matches[1] }
$dataLine = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^\s*ZY_DATA_DIR\s*=' } | Select-Object -First 1
$dataDir = Join-Path $configDir 'data'
if ($dataLine -and $dataLine -match '^\s*ZY_DATA_DIR\s*=\s*"?([^"\r\n]+)') { $dataDir = $Matches[1] -replace '/', '\' }
New-Item -ItemType Directory -Force -Path $dataDir, (Join-Path $dataDir 'logs') | Out-Null
$pidFile = Join-Path $dataDir 'zy-share.pid'
if (Test-Path -LiteralPath $pidFile) {
  $oldPid = 0
  [void][int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$oldPid)
  if ($oldPid -gt 0 -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
    if ($OpenBrowser) { Start-Process "http://localhost:$port" }
    exit 0
  }
}
$logOut = Join-Path $dataDir 'logs\server-out.log'
$logErr = Join-Path $dataDir 'logs\server-error.log'
$process = Start-Process -FilePath $nodeExe -ArgumentList @('server.mjs') -WorkingDirectory $appDir -WindowStyle Hidden -PassThru -RedirectStandardOutput $logOut -RedirectStandardError $logErr
$process.Id | Set-Content -LiteralPath $pidFile -Encoding ASCII
Start-Sleep -Seconds 2
if ($process.HasExited) { throw "ZY SHARE no pudo iniciarse. Revisa: $logErr" }
if ($OpenBrowser) { Start-Process "http://localhost:$port" }
Write-Host "ZY SHARE iniciado (PID $($process.Id)) en http://localhost:$port"
