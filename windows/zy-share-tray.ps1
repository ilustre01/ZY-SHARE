# Bandeja de control de ZY SHARE. La configuración y los datos viven en ProgramData.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$appDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$startScript = Join-Path $PSScriptRoot 'start-zy-share.ps1'
$stopScript = Join-Path $PSScriptRoot 'stop-zy-share.ps1'
$port = 8787
$envFile = Join-Path $env:ProgramData 'ZY SHARE\.env'
if (Test-Path $envFile) {
  $line = Get-Content $envFile | Where-Object { $_ -match '^\s*PORT\s*=' } | Select-Object -First 1
  if ($line -and $line -match '^\s*PORT\s*=\s*([0-9]+)') { $port = [int]$Matches[1] }
}
$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Icon = [System.Drawing.SystemIcons]::Application
$icon.Text = 'ZY SHARE PRIVATE MEDIA SERVER'
$icon.Visible = $true
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add("Abrir panel web (localhost:$port)")
$open.Add_Click({ Start-Process "http://localhost:$port" })
$start = $menu.Items.Add('Iniciar servidor')
$start.Add_Click({ Start-Process powershell.exe -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"`"$startScript`"") -WindowStyle Hidden })
$stop = $menu.Items.Add('Detener servidor')
$stop.Add_Click({ Start-Process powershell.exe -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"`"$stopScript`"") -WindowStyle Hidden })
$logs = $menu.Items.Add('Ver registros')
$logs.Add_Click({
  $dataDir = Join-Path $env:ProgramData 'ZY SHARE\data'
  $out = Join-Path $dataDir 'logs\server-out.log'
  if (Test-Path $out) { Start-Process notepad.exe $out }
})
$menu.Items.Add('-') | Out-Null
$exit = $menu.Items.Add('Salir del control')
$exit.Add_Click({ $icon.Visible = $false; [System.Windows.Forms.Application]::Exit() })
$icon.ContextMenuStrip = $menu
$icon.ShowBalloonTip(2500,'ZY SHARE','Control disponible en la bandeja del sistema.',[System.Windows.Forms.ToolTipIcon]::Info)
[System.Windows.Forms.Application]::Run()
