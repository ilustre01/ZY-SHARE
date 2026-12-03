param([int]$Port = 8787)
$ErrorActionPreference = 'Stop'
$ruleName = "ZY SHARE Media Server (TCP $Port)"
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $Port -Profile Private -Action Allow -Description 'Permite acceso de ZY SHARE desde redes privadas locales.' | Out-Null
Write-Host "Regla de Firewall creada para redes privadas, puerto TCP $Port."
