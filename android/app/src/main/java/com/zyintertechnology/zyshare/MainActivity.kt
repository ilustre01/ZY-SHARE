package com.zyintertechnology.zyshare

import android.app.Activity
import android.os.Bundle
import android.graphics.Color
import android.net.wifi.WifiManager
import android.view.ViewGroup
import android.view.Gravity
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebResourceRequest
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.ScrollView
import android.widget.Toast
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.URL
import java.util.LinkedHashMap
import java.util.UUID
import java.util.concurrent.Executors

class MainActivity : Activity() {
    companion object {
        private const val DISCOVERY_PORT = 39876
        private const val DISCOVERY_SERVICE = "ZY_SHARE_DISCOVERY_V1"
    }

    private val prefs by lazy { getSharedPreferences("zy_share_connection", MODE_PRIVATE) }
    private val executor = Executors.newSingleThreadExecutor()
    private var webView: WebView? = null
    private var localInput: EditText? = null
    private var remoteInput: EditText? = null
    private var status: TextView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        showConnectionScreen()
    }

    private fun showConnectionScreen() {
        webView = null
        val pad = (20 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad * 2, pad, pad)
            setBackgroundColor(Color.rgb(12, 20, 35))
        }
        val scroll = ScrollView(this)
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        val title = TextView(this).apply {
            text = "ZY SHARE"
            textSize = 30f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        }
        val subtitle = TextView(this).apply {
            text = "Conéctate a tu biblioteca multimedia"
            textSize = 15f
            setTextColor(Color.LTGRAY)
            gravity = Gravity.CENTER
        }
        content.addView(title, matchWrap())
        content.addView(subtitle, matchWrap())
        content.addView(label("Dirección Wi-Fi local (opcional)"))
        localInput = field(prefs.getString("local_url", "") ?: "", "Se detecta automáticamente; IP manual de respaldo")
        content.addView(localInput, matchWrap())
        content.addView(label("Dirección de Internet (dominio o IP pública)"))
        remoteInput = field(prefs.getString("remote_url", "") ?: "", "Ejemplo: https://zyshare.midominio.com")
        content.addView(remoteInput, matchWrap())
        status = TextView(this).apply {
            text = "En Wi-Fi, la aplicación buscará automáticamente el servidor ZY SHARE. La IP manual queda como respaldo."
            textSize = 13f
            setTextColor(Color.LTGRAY)
            setPadding(0, pad, 0, pad)
        }
        content.addView(status, matchWrap())
        content.addView(actionButton("Detectar y conectar por Wi-Fi local") {
            connectLocalWithDiscovery(useRemoteFallback = false)
        })
        content.addView(actionButton("Conectar por Internet") {
            connect(remoteInput?.text?.toString().orEmpty())
        })
        content.addView(actionButton("Conexión automática (Wi-Fi y luego Internet)") {
            connectLocalWithDiscovery(useRemoteFallback = true)
        })
        content.addView(actionButton("Volver a conectar") {
            val last = prefs.getString("last_url", "") ?: ""
            if (last.isNotBlank()) connect(last) else setStatus("Todavía no hay una conexión guardada.")
        })
        scroll.addView(content)
        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
    }

    private fun label(value: String) = TextView(this).apply {
        text = value
        textSize = 14f
        setTextColor(Color.WHITE)
        setPadding(0, 22, 0, 6)
    }

    private fun field(value: String, hintText: String) = EditText(this).apply {
        setText(value)
        hint = hintText
        textSize = 15f
        setSingleLine(true)
        setTextColor(Color.WHITE)
        setHintTextColor(Color.GRAY)
        setPadding(18, 12, 18, 12)
        setBackgroundColor(Color.rgb(35, 47, 65))
    }

    private fun actionButton(value: String, action: () -> Unit) = Button(this).apply {
        text = value
        isAllCaps = false
        setOnClickListener { action() }
        layoutParams = LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = 12
        }
    }

    private fun matchWrap() = LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT)

    private fun normalize(raw: String): String? {
        val value = raw.trim().trimEnd('/')
        if (value.isBlank()) return null
        val candidate = if (value.startsWith("http://") || value.startsWith("https://")) value else "http://$value"
        return try {
            val parsed = URL(candidate)
            if ((parsed.protocol == "http" || parsed.protocol == "https") && parsed.host.isNotBlank() && parsed.userInfo == null) candidate
            else null
        } catch (_: Exception) { null }
    }

    private fun saveAddresses() {
        val local = normalize(localInput?.text?.toString().orEmpty()) ?: ""
        val remote = normalize(remoteInput?.text?.toString().orEmpty()) ?: ""
        prefs.edit().putString("local_url", local).putString("remote_url", remote).apply()
    }

    private fun connect(raw: String) {
        saveAddresses()
        val base = normalize(raw)
        if (base == null) {
            setStatus("Introduce una dirección válida, por ejemplo http://192.168.1.100:3000")
            return
        }
        tryCandidates(listOf(base))
    }

    /**
     * Searches the current Wi-Fi broadcast domain first, then tries the
     * manually saved LAN URL. The Internet URL is only tried when requested.
     */
    private fun connectLocalWithDiscovery(useRemoteFallback: Boolean) {
        saveAddresses()
        val manualLocal = normalize(localInput?.text?.toString().orEmpty())
        val remote = if (useRemoteFallback) normalize(remoteInput?.text?.toString().orEmpty()) else null
        setStatus("Buscando el servidor ZY SHARE en la red Wi-Fi…")

        executor.execute {
            val discovered = discoverLocalServer()
            val localCandidates = listOfNotNull(discovered, manualLocal).distinct()
            val candidates = (localCandidates + listOfNotNull(remote)).distinct()
            val connected = findFirstReachable(candidates)

            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (connected != null) {
                    if (localCandidates.contains(connected)) {
                        localInput?.setText(connected)
                        prefs.edit().putString("local_url", connected).apply()
                    }
                    prefs.edit().putString("last_url", connected).apply()
                    openServer(connected)
                } else {
                    val message = if (useRemoteFallback) {
                        "No se encontró el servidor por Wi-Fi ni se pudo conectar por Internet. Comprueba que el servidor esté encendido y que los dispositivos estén conectados o que el dominio sea accesible."
                    } else {
                        "No se encontró el servidor en esta Wi-Fi. Comprueba que el PC esté encendido y en la misma red. También puedes escribir su IP local manualmente."
                    }
                    setStatus(message)
                }
            }
        }
    }

    /**
     * Broadcasts a nonce-based UDP request. The server answers directly to
     * this device, allowing us to use the sender's LAN IP without guessing it.
     */
    private fun discoverLocalServer(): String? {
        val nonce = UUID.randomUUID().toString().replace("-", "")
        val request = JSONObject()
            .put("service", DISCOVERY_SERVICE)
            .put("nonce", nonce)
            .toString()
            .toByteArray(Charsets.UTF_8)

        return try {
            DatagramSocket().use { socket ->
                socket.broadcast = true
                socket.soTimeout = 400

                val targets = getWifiBroadcastAddresses()
                repeat(3) {
                    targets.forEach { target ->
                        try {
                            socket.send(DatagramPacket(request, request.size, target, DISCOVERY_PORT))
                        } catch (_: Exception) {
                            // One broadcast route can be unavailable while another works.
                        }
                    }
                }

                val deadline = System.currentTimeMillis() + 3500
                while (System.currentTimeMillis() < deadline) {
                    val buffer = ByteArray(2048)
                    val response = DatagramPacket(buffer, buffer.size)
                    try {
                        socket.receive(response)
                    } catch (_: SocketTimeoutException) {
                        continue
                    }

                    if (response.port != DISCOVERY_PORT) continue
                    val source = response.address
                    if (!source.isSiteLocalAddress && !source.isLinkLocalAddress) continue

                    try {
                        val payload = JSONObject(
                            String(response.data, response.offset, response.length, Charsets.UTF_8)
                        )
                        if (payload.optString("service") != DISCOVERY_SERVICE) continue
                        if (payload.optString("nonce") != nonce) continue
                        val httpPort = payload.optInt("httpPort", -1)
                        if (httpPort !in 1..65535) continue

                        val host = source.hostAddress ?: continue
                        return "http://$host:$httpPort"
                    } catch (_: Exception) {
                        // Ignore malformed or unrelated UDP packets.
                    }
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Uses the Wi-Fi DHCP subnet's directed broadcast plus the IPv4 limited
     * broadcast as a fallback for routers with different broadcast handling.
     */
    @Suppress("DEPRECATION")
    private fun getWifiBroadcastAddresses(): List<InetAddress> {
        val addresses = LinkedHashMap<String, InetAddress>()
        try {
            val wifi = applicationContext.getSystemService(WIFI_SERVICE) as? WifiManager
            val dhcp = wifi?.dhcpInfo
            if (dhcp != null && dhcp.ipAddress != 0 && dhcp.netmask != 0) {
                // Android stores DHCP IPv4 integers in little-endian byte order.
                val broadcast = dhcp.ipAddress or dhcp.netmask.inv()
                val bytes = byteArrayOf(
                    (broadcast and 0xff).toByte(),
                    (broadcast ushr 8 and 0xff).toByte(),
                    (broadcast ushr 16 and 0xff).toByte(),
                    (broadcast ushr 24 and 0xff).toByte()
                )
                val address = InetAddress.getByAddress(bytes)
                addresses[address.hostAddress ?: address.hostAddress.toString()] = address
            }
        } catch (_: Exception) {
            // The limited broadcast below still provides a discovery attempt.
        }

        try {
            val limitedBroadcast = InetAddress.getByName("255.255.255.255")
            addresses[limitedBroadcast.hostAddress ?: "255.255.255.255"] = limitedBroadcast
        } catch (_: Exception) {
            // This literal IPv4 address should always resolve locally.
        }
        return addresses.values.toList()
    }

    private fun tryCandidates(candidates: List<String>) {
        if (candidates.isEmpty()) {
            setStatus("No hay direcciones configuradas. Busca el servidor por Wi-Fi o añade su dirección de Internet.")
            return
        }
        setStatus("Comprobando conexión con el servidor…")
        executor.execute {
            val connected = findFirstReachable(candidates)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (connected != null) {
                    prefs.edit().putString("last_url", connected).apply()
                    openServer(connected)
                } else {
                    setStatus("No se pudo contactar con el servidor. Comprueba que esté encendido y que la dirección sea accesible.")
                }
            }
        }
    }

    private fun findFirstReachable(candidates: List<String>): String? {
        for (base in candidates) {
            try {
                val conn = (URL("$base/api/auth/status").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 4500
                    readTimeout = 4500
                    instanceFollowRedirects = true
                }
                val code = try { conn.responseCode } finally { conn.disconnect() }
                if (code in 200..299) return base
            } catch (_: Exception) {
                // Try the next discovered or configured address.
            }
        }
        return null
    }

    private fun setStatus(message: String) {
        status?.text = message
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    }

    private fun openServer(base: String) {
        val view = WebView(this)
        webView = view
        view.settings.javaScriptEnabled = true
        view.settings.domStorageEnabled = true
        view.settings.mediaPlaybackRequiresUserGesture = false
        view.settings.allowFileAccess = false
        view.settings.allowContentAccess = false
        view.settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        view.webChromeClient = WebChromeClient()
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                val scheme = request.url.scheme ?: return true
                return scheme != "http" && scheme != "https"
            }
        }
        setContentView(view)
        view.loadUrl(base)
    }

    @Deprecated("Deprecated in Android API")
    override fun onBackPressed() {
        val view = webView
        if (view != null && view.canGoBack()) view.goBack()
        else if (view != null) showConnectionScreen()
        else super.onBackPressed()
    }

    override fun onDestroy() {
        webView?.destroy()
        executor.shutdownNow()
        super.onDestroy()
    }
}
