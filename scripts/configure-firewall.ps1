# Asistente de Firewall de Windows para ZY SHARE PRIVATE MEDIA SERVER
# Requiere consentimiento explicito del usuario. Solo abre trafico en perfil Privado (red local), nunca perfil Publico ni puertos del router.

param(
  [int]$Port = 8787
)

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " ZY SHARE - Asistente de Firewall Local (ZY INTERTECHNOLOGY)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Este asistente creara una regla de entrada en el Firewall de Windows"
Write-Host "UNICAMENTE para el perfil de red Privada (Wi-Fi / Ethernet local) en el puerto TCP $Port."
Write-Host "No se modificara el router ni se habilitara acceso publico desde Internet."
Write-Host ""

$confirm = Read-Host "Deseas autorizar el puerto TCP $Port en tu red local privada? (S/N)"
if ($confirm -ne 'S' -and $confirm -ne 's') {
  Write-Host "Operacion cancelada por el usuario." -ForegroundColor Yellow
  exit 0
}

$ruleName = "ZY SHARE Media Server (TCP $Port)"
try {
  Remove-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
  New-NetFirewallRule `
    -DisplayName $ruleName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort $Port `
    -Profile Private `
    -Action Allow `
    -Description "Permite acceso local LAN a ZY SHARE PRIVATE MEDIA SERVER"
  Write-Host "[OK] Regla '$ruleName' creada correctamente para red Privada." -ForegroundColor Green
} catch {
  Write-Host "[ERROR] Ejecuta PowerShell como Administrador para crear la regla de firewall." -ForegroundColor Red
  Write-Host $_.Exception.Message
}
