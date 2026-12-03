# ZY SHARE Tray Launcher (Windows System Tray)
# Ejecutar con: powershell -WindowStyle Hidden -ExecutionPolicy Bypass -File desktop\launcher\zy-share-tray.ps1

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$rootDir = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$port = if ($env:PORT) { $env:PORT } else { "8787" }

$trayIcon = New-Object System.Windows.Forms.NotifyIcon
$trayIcon.Icon = [System.Drawing.SystemIcons]::Application
$trayIcon.Text = "ZY SHARE PRIVATE MEDIA SERVER"
$trayIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$openWeb = $menu.Items.Add("Abrir panel web (localhost:$port)")
$openWeb.Add_Click({ Start-Process "http://localhost:$port" })

$startItem = $menu.Items.Add("Iniciar servidor")
$startItem.Add_Click({
  Start-Process -FilePath (Join-Path $rootDir "scripts\start-zy-share.bat") -WorkingDirectory $rootDir -WindowStyle Hidden
  $trayIcon.ShowBalloonTip(2500, "ZY SHARE", "Servidor iniciado en puerto $port", [System.Windows.Forms.ToolTipIcon]::Info)
})

$stopItem = $menu.Items.Add("Detener servidor")
$stopItem.Add_Click({
  Start-Process -FilePath (Join-Path $rootDir "scripts\stop-zy-share.bat") -WorkingDirectory $rootDir -WindowStyle Hidden
  $trayIcon.ShowBalloonTip(2500, "ZY SHARE", "Servidor detenido", [System.Windows.Forms.ToolTipIcon]::Info)
})

$restartItem = $menu.Items.Add("Reiniciar servidor")
$restartItem.Add_Click({
  Start-Process -FilePath (Join-Path $rootDir "scripts\stop-zy-share.bat") -WorkingDirectory $rootDir -Wait -WindowStyle Hidden
  Start-Process -FilePath (Join-Path $rootDir "scripts\start-zy-share.bat") -WorkingDirectory $rootDir -WindowStyle Hidden
})

$logsItem = $menu.Items.Add("Ver registros")
$logsItem.Add_Click({
  $logFile = Join-Path $rootDir "data\zy-share.log"
  if (Test-Path $logFile) { Start-Process notepad.exe $logFile }
})

$menu.Items.Add("-") | Out-Null

$exitItem = $menu.Items.Add("Salir del lanzador")
$exitItem.Add_Click({
  $trayIcon.Visible = $false
  [System.Windows.Forms.Application]::Exit()
})

$trayIcon.ContextMenuStrip = $menu
$trayIcon.ShowBalloonTip(3000, "ZY SHARE", "Lanzador activo en la bandeja del sistema.", [System.Windows.Forms.ToolTipIcon]::Info)

[System.Windows.Forms.Application]::Run()
