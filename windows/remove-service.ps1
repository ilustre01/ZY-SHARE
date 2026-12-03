$ErrorActionPreference = 'SilentlyContinue'
$appDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$service = Get-Service -Name 'ZYSharePrivateMediaServer' -ErrorAction SilentlyContinue
if ($service) {
  $serviceExe = Join-Path $appDir 'service\ZYShareService.exe'
  if (Test-Path $serviceExe) {
    & $serviceExe stop
    & $serviceExe uninstall
  }
}
