param(
  [Parameter(Mandatory = $true)][string]$AppDir,
  [Parameter(Mandatory = $true)][string]$ConfigFile,
  [Parameter(Mandatory = $true)][string]$DataDir
)
$ErrorActionPreference = 'Stop'
$AppDir = [System.IO.Path]::GetFullPath($AppDir)
$serviceDir = Join-Path $AppDir 'service'
$serviceExe = Join-Path $serviceDir 'ZYShareService.exe'
$template = Join-Path $serviceDir 'ZYShareService.xml.template'
$configPath = [System.IO.Path]::GetFullPath($ConfigFile)
$logPath = Join-Path ([System.IO.Path]::GetFullPath($DataDir)) 'logs'
New-Item -ItemType Directory -Force -Path $logPath | Out-Null
if (-not (Test-Path -LiteralPath $serviceExe)) { throw "No se encuentra WinSW: $serviceExe" }
if (-not (Test-Path -LiteralPath $template)) { throw "No se encuentra la plantilla del servicio: $template" }
function Escape-Xml([string]$Value) { return [System.Security.SecurityElement]::Escape($Value) }
$xml = Get-Content -LiteralPath $template -Raw
$xml = $xml.Replace('@@APPDIR@@', (Escape-Xml $AppDir))
$xml = $xml.Replace('@@CONFIGFILE@@', (Escape-Xml $configPath))
$xml = $xml.Replace('@@LOGDIR@@', (Escape-Xml $logPath))
$xml | Set-Content -LiteralPath (Join-Path $serviceDir 'ZYShareService.xml') -Encoding UTF8

# Grant the restricted LocalService account read access to the selected media root.
# NT AUTHORITY\LocalService is used instead of LocalSystem to reduce service privileges.
$envContent = Get-Content -LiteralPath $configPath
$mediaLine = $envContent | Where-Object { $_ -match '^\s*ZY_ALLOWED_MEDIA_ROOT\s*=' } | Select-Object -First 1
if ($mediaLine -and $mediaLine -match '^\s*ZY_ALLOWED_MEDIA_ROOT\s*=\s*"?([^"\r\n]+)') {
  $mediaRoot = ($Matches[1] -replace '/', '\').Trim()
  if (-not [string]::IsNullOrWhiteSpace($mediaRoot) -and (Test-Path -LiteralPath $mediaRoot -PathType Container)) {
    & icacls.exe $mediaRoot /grant '*S-1-5-19:(OI)(CI)(RX)' /C | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "No se pudo conceder lectura al servicio en $mediaRoot." }
  }
}

$existing = Get-Service -Name 'ZYSharePrivateMediaServer' -ErrorAction SilentlyContinue
if ($existing) {
  & $serviceExe stop 2>$null
  & $serviceExe refresh
  if ($LASTEXITCODE -ne 0) { throw "WinSW no pudo actualizar el servicio (código $LASTEXITCODE)." }
} else {
  & $serviceExe install
  if ($LASTEXITCODE -ne 0) { throw "WinSW no pudo instalar el servicio (código $LASTEXITCODE)." }
}
& $serviceExe start
if ($LASTEXITCODE -ne 0) { throw "WinSW no pudo iniciar el servicio (código $LASTEXITCODE)." }
Write-Host 'Servicio ZY SHARE instalado e iniciado con arranque automático.'
