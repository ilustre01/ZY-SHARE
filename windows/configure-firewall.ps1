param(
  [int]$Port = 8787,
  [int]$DiscoveryPort = 39876
)
$ErrorActionPreference = 'Stop'

$httpRuleName = "ZY SHARE Media Server (TCP $Port)"
$discoveryRuleName = "ZY SHARE LAN Discovery (UDP $DiscoveryPort)"

Get-NetFirewallRule -DisplayName $httpRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-NetFirewallRule -DisplayName $discoveryRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule

New-NetFirewallRule -DisplayName $httpRuleName -Direction Inbound -Protocol TCP -LocalPort $Port -Profile Private -Action Allow -Description 'Permite acceso HTTP de ZY SHARE desde redes privadas locales.' | Out-Null
New-NetFirewallRule -DisplayName $discoveryRuleName -Direction Inbound -Protocol UDP -LocalPort $DiscoveryPort -Profile Private -Action Allow -Description 'Permite descubrir el servidor ZY SHARE desde dispositivos de la misma red privada.' | Out-Null

Write-Host "Reglas de Firewall creadas solo para redes privadas: TCP $Port y UDP $DiscoveryPort."
