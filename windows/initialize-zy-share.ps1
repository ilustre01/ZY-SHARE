param(
  [Parameter(Mandatory = $true)][string]$ConfigDir,
  [Parameter(Mandatory = $true)][string]$DataDir,
  [string]$MediaRoot = ''
)

$ErrorActionPreference = 'Stop'
$ConfigDir = [System.IO.Path]::GetFullPath($ConfigDir)
$DataDir = [System.IO.Path]::GetFullPath($DataDir)
New-Item -ItemType Directory -Force -Path $ConfigDir, $DataDir, (Join-Path $DataDir 'backups'), (Join-Path $DataDir 'thumbnails'), (Join-Path $DataDir 'logs') | Out-Null

$envFile = Join-Path $ConfigDir '.env'
if (-not (Test-Path -LiteralPath $envFile)) {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $sessionSecret = ([BitConverter]::ToString($bytes)).Replace('-', '')
  $normalizedMediaRoot = ''
  if (-not [string]::IsNullOrWhiteSpace($MediaRoot)) {
    $candidate = [System.IO.Path]::GetFullPath($MediaRoot)
    if (-not (Test-Path -LiteralPath $candidate -PathType Container)) {
      throw "La carpeta multimedia seleccionada no existe: $candidate"
    }
    $normalizedMediaRoot = $candidate -replace '\\', '/'
  }
  $normalizedDataDir = $DataDir -replace '\\', '/'
  $content = @(
    '# ZY SHARE - configuración local; no compartir este archivo',
    'PORT=8787',
    'HOST=0.0.0.0',
    "ZY_SESSION_SECRET=$sessionSecret",
    "ZY_DATA_DIR=`"$normalizedDataDir`"",
    'ZY_ADMIN_PASSCODE=',
    "ZY_ALLOWED_MEDIA_ROOT=`"$normalizedMediaRoot`"",
    ''
  ) -join "`r`n"
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($envFile, $content, $utf8NoBom)
} elseif (-not [string]::IsNullOrWhiteSpace($MediaRoot)) {
  $candidate = [System.IO.Path]::GetFullPath($MediaRoot)
  if (-not (Test-Path -LiteralPath $candidate -PathType Container)) {
    throw "La carpeta multimedia seleccionada no existe: $candidate"
  }
  $normalizedMediaRoot = $candidate -replace '\\', '/'
  $existingContent = [System.IO.File]::ReadAllText($envFile)
  $replacement = 'ZY_ALLOWED_MEDIA_ROOT="' + $normalizedMediaRoot + '"'
  $lines = New-Object 'System.Collections.Generic.List[string]'
  $updated = $false
  foreach ($line in [System.IO.File]::ReadAllLines($envFile)) {
    if ($line -match '^\s*ZY_ALLOWED_MEDIA_ROOT\s*=') {
      $lines.Add($replacement)
      $updated = $true
    } else {
      $lines.Add($line)
    }
  }
  if (-not $updated) { $lines.Add($replacement) }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllLines($envFile, $lines.ToArray(), $utf8NoBom)
}

# Restrict configuration and app data to SYSTEM, local administrators, the
# installing account, and LocalService (read-only access to the .env file).
try {
  $currentSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
  $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
  $acl = New-Object System.Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true, $false)
  $systemSid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-18')
  $adminSid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-544')
  $localServiceSid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-19')
  $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($systemSid, 'FullControl', $inherit, 'None', 'Allow'))
  $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($adminSid, 'FullControl', $inherit, 'None', 'Allow'))
  $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($localServiceSid, 'Modify', $inherit, 'None', 'Allow'))
  $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($currentSid, 'Modify', $inherit, 'None', 'Allow'))
  Set-Acl -LiteralPath $ConfigDir -AclObject $acl
  Get-ChildItem -LiteralPath $ConfigDir -Directory -Force -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
    Set-Acl -LiteralPath $_.FullName -AclObject $acl
  }
  if (Test-Path -LiteralPath $envFile) {
    $fileAcl = New-Object System.Security.AccessControl.FileSecurity
    $fileAcl.SetAccessRuleProtection($true, $false)
    $fileAcl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($systemSid, 'FullControl', 'Allow'))
    $fileAcl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($adminSid, 'FullControl', 'Allow'))
    $fileAcl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($localServiceSid, 'Read', 'Allow'))
    $fileAcl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($currentSid, 'Modify', 'Allow'))
    Set-Acl -LiteralPath $envFile -AclObject $fileAcl
  }
} catch {
  Write-Warning "No se pudo aplicar ACL personalizada a los datos: $($_.Exception.Message)"
}

Write-Host "Configuración local preparada: $envFile"
Write-Host "Directorio persistente: $DataDir"
