# Acceso Remoto Seguro (VPN o Proxy Inverso) — ZY SHARE

Por seguridad, **ZY SHARE PRIVATE MEDIA SERVER** opera por defecto únicamente dentro de tu red local (LAN/Wi-Fi) y **nunca** abre puertos en tu router automáticamente.

Si necesitas acceder a tu servidor desde fuera de casa:

## Opción 1 (Recomendada): Red Privada Virtual (VPN)
Configura una VPN privada (como **WireGuard** o **Tailscale** bajo tu propia cuenta/infraestructura) en la PC servidor y en tus dispositivos clientes. De este modo el tráfico viaja cifrado de extremo a extremo y ZY SHARE sigue operando como red privada sin exponerse a Internet público.

## Opción 2: Proxy Inverso con TLS (HTTPS)
1. Configura **Caddy** o **Nginx** delante de `http://127.0.0.1:8787` con certificado TLS válido.
2. Mantén `ZY SHARE` escuchando únicamente en local o tras firewall restringido.
3. No expongas HTTP sin cifrado a Internet abierto.
4. Habilita la aprobación manual de dispositivos en **Seguridad** dentro del panel administrativo.
