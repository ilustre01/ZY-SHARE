package com.zyintertechnology.zyshare

import android.app.Activity
import android.animation.ValueAnimator
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.wifi.WifiManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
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
        private const val INTRO_DURATION_MS = 2450L
        private const val COLOR_BACKGROUND = 0xFF060B1B.toInt()
        private const val COLOR_TEXT = 0xFFF4F7FF.toInt()
        private const val COLOR_MUTED = 0xFF9EABC5.toInt()
        private const val COLOR_CYAN = 0xFF00D5FF.toInt()
    }

    private val prefs by lazy { getSharedPreferences("zy_share_connection", MODE_PRIVATE) }
    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private var localInput: EditText? = null
    private var remoteInput: EditText? = null
    private var status: TextView? = null
    private var serverContainer: FrameLayout? = null
    private var fullscreenCustomView: View? = null
    private var fullscreenCustomViewCallback: WebChromeClient.CustomViewCallback? = null
    private var originalSystemUiVisibility = 0
    private var originalWindowWasFullscreen = false
    private var originalRequestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    private var serverOrigin: String? = null
    private var videoPlaybackActive = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = COLOR_BACKGROUND
        window.navigationBarColor = COLOR_BACKGROUND
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        showCinematicIntro()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun roundedBackground(
        colors: IntArray,
        radiusDp: Int = 22,
        strokeColor: Int = 0x3349BFFF,
        strokeDp: Int = 1
    ) = GradientDrawable(GradientDrawable.Orientation.TL_BR, colors).apply {
        cornerRadius = dp(radiusDp).toFloat()
        setStroke(dp(strokeDp), strokeColor)
    }

    private fun showCinematicIntro() {
        webView = null
        val root = FrameLayout(this).apply {
            background = roundedBackground(
                intArrayOf(0xFF050918.toInt(), 0xFF0A1532.toInt(), 0xFF090B22.toInt()),
                radiusDp = 0,
                strokeColor = Color.TRANSPARENT
            )
        }
        val glow = View(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                intArrayOf(0x332C79FF, 0x2200D9FF, 0x00101435)
            ).apply { shape = GradientDrawable.OVAL }
            alpha = 0.25f
        }
        root.addView(glow, FrameLayout.LayoutParams(dp(330), dp(330), Gravity.CENTER))

        val compactScreen = resources.configuration.screenHeightDp < 680
        val introLogoSize = (resources.configuration.screenHeightDp * 0.36f)
            .toInt().coerceIn(164, 286)
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(
                dp(24),
                dp(if (compactScreen) 12 else 28),
                dp(24),
                dp(if (compactScreen) 14 else 34)
            )
        }
        val brand = TextView(this).apply {
            text = "ZY INTERTECHNOLOGY  •  MEDIA PLATFORM"
            textSize = 10.5f
            letterSpacing = 0.19f
            setTextColor(0xFF6CCEFF.toInt())
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            gravity = Gravity.CENTER
            alpha = 0f
        }
        val logo = ImageView(this).apply {
            setImageResource(R.drawable.zy_share_logo)
            scaleType = ImageView.ScaleType.FIT_CENTER
            adjustViewBounds = true
            alpha = 0f
            scaleX = 0.78f
            scaleY = 0.78f
            rotation = -2.5f
            elevation = dp(14).toFloat()
            contentDescription = "Logotipo de ZY SHARE"
        }
        val headline = TextView(this).apply {
            text = "TU UNIVERSO MULTIMEDIA"
            textSize = 15f
            letterSpacing = 0.12f
            setTextColor(COLOR_TEXT)
            typeface = Typeface.create("sans-serif-bold", Typeface.BOLD)
            gravity = Gravity.CENTER
            alpha = 0f
        }
        val caption = TextView(this).apply {
            text = "Conectando tus dispositivos. Simplificando tu entretenimiento."
            textSize = 12f
            setTextColor(COLOR_MUTED)
            gravity = Gravity.CENTER
            alpha = 0f
        }
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            progressTintList = ColorStateList.valueOf(COLOR_CYAN)
            progressBackgroundTintList = ColorStateList.valueOf(0x334B648C)
            alpha = 0f
        }
        content.addView(brand, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(space(if (compactScreen) 10 else 22))
        content.addView(logo, LinearLayout.LayoutParams(dp(introLogoSize), dp(introLogoSize)))
        content.addView(space(if (compactScreen) 10 else 20))
        content.addView(headline, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(space(8))
        content.addView(caption, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(space(if (compactScreen) 14 else 28))
        content.addView(progress, LinearLayout.LayoutParams(dp(164), dp(3)))
        root.addView(content, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)

        brand.animate().alpha(1f).setDuration(650).setInterpolator(DecelerateInterpolator()).start()
        logo.animate().alpha(1f).scaleX(1f).scaleY(1f).rotation(0f)
            .setDuration(850).setInterpolator(DecelerateInterpolator()).setStartDelay(120).start()
        headline.animate().alpha(1f).setDuration(650).setStartDelay(430).start()
        caption.animate().alpha(1f).setDuration(650).setStartDelay(560).start()
        progress.animate().alpha(1f).setDuration(500).setStartDelay(700).start()
        ValueAnimator.ofInt(0, 100).apply {
            duration = INTRO_DURATION_MS - 250
            interpolator = DecelerateInterpolator()
            addUpdateListener { progress.progress = it.animatedValue as Int }
            start()
        }

        mainHandler.postDelayed({
            if (isFinishing || isDestroyed) return@postDelayed
            root.animate().alpha(0f).setDuration(320).withEndAction {
                if (!isFinishing && !isDestroyed) showConnectionScreen()
            }.start()
        }, INTRO_DURATION_MS)
    }

    private fun space(heightDp: Int): View = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(heightDp))
    }

    /**
     * Stops and releases the current WebView before replacing its screen.
     * This prevents hidden pages from continuing playback/network work and
     * ensures the native keep-screen-on flag is always cleared.
     */
    private fun disposeCurrentWebView() {
        if (fullscreenCustomView != null) {
            leaveFullscreenCustomView(notifyWebView = true)
        }
        setVideoPlaybackActive(false)

        val current = webView
        webView = null
        serverOrigin = null
        serverContainer = null

        if (current != null) {
            current.stopLoading()
            current.removeJavascriptInterface("ZYPlaybackBridge")
            (current.parent as? ViewGroup)?.removeView(current)
            current.destroy()
        }
    }

    private fun showConnectionScreen() {
        disposeCurrentWebView()
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            clipToPadding = false
            setBackgroundColor(COLOR_BACKGROUND)
            setPadding(0, 0, 0, dp(20))
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(22), dp(24), dp(22), dp(30))
        }
        scroll.addView(content, FrameLayout.LayoutParams(-1, -2))

        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = roundedBackground(
                intArrayOf(0xFF14233F.toInt(), 0xFF0D1730.toInt()),
                radiusDp = 28,
                strokeColor = 0x5542AFFF
            )
            setPadding(dp(20), dp(20), dp(20), dp(22))
            elevation = dp(5).toFloat()
        }
        val appIcon = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            scaleType = ImageView.ScaleType.FIT_CENTER
            contentDescription = "ZY SHARE"
        }
        hero.addView(appIcon, LinearLayout.LayoutParams(dp(86), dp(86)))
        val heroTitle = TextView(this).apply {
            text = "ZY SHARE"
            textSize = 27f
            letterSpacing = 0.08f
            typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        }
        hero.addView(heroTitle, matchWrap())
        val heroSubtitle = TextView(this).apply {
            text = "TU BIBLIOTECA MULTIMEDIA, EN UN SOLO LUGAR"
            textSize = 10f
            letterSpacing = 0.10f
            setTextColor(0xFF9BB9E8.toInt())
            gravity = Gravity.CENTER
        }
        hero.addView(heroSubtitle, matchWrap())
        content.addView(hero, LinearLayout.LayoutParams(-1, -2))
        content.addView(space(26))

        val sectionTitle = TextView(this).apply {
            text = "Conecta con tu mundo"
            textSize = 22f
            typeface = Typeface.create("sans-serif-bold", Typeface.BOLD)
            setTextColor(COLOR_TEXT)
            gravity = Gravity.CENTER
        }
        content.addView(sectionTitle, matchWrap())
        val sectionSubtitle = TextView(this).apply {
            text = "Accede al servidor ZY SHARE de tu casa o desde Internet."
            textSize = 13f
            setTextColor(COLOR_MUTED)
            gravity = Gravity.CENTER
            setPadding(0, dp(7), 0, dp(20))
        }
        content.addView(sectionSubtitle, matchWrap())

        val connectionPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBackground(
                intArrayOf(0xFF101A30.toInt(), 0xFF0D162A.toInt()),
                radiusDp = 23,
                strokeColor = 0x332B91E9
            )
            setPadding(dp(17), dp(17), dp(17), dp(18))
        }
        val panelTitle = TextView(this).apply {
            text = "DIRECCIÓN DEL SERVIDOR"
            textSize = 10.5f
            letterSpacing = 0.15f
            typeface = Typeface.create("sans-serif-bold", Typeface.BOLD)
            setTextColor(0xFF7CCEFF.toInt())
            setPadding(0, 0, 0, dp(9))
        }
        connectionPanel.addView(panelTitle, matchWrap())
        connectionPanel.addView(label("Wi-Fi local  ·  opcional"))
        localInput = field(
            prefs.getString("local_url", "") ?: "",
            "Se detecta automáticamente; IP manual de respaldo"
        )
        connectionPanel.addView(localInput, matchWrap())
        connectionPanel.addView(space(12))
        connectionPanel.addView(label("Internet  ·  dominio o IP pública"))
        remoteInput = field(
            prefs.getString("remote_url", "") ?: "",
            "https://tu-dominio.com"
        )
        connectionPanel.addView(remoteInput, matchWrap())
        content.addView(connectionPanel, LinearLayout.LayoutParams(-1, -2))
        content.addView(space(18))

        val statusPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBackground(
                intArrayOf(0xFF101D34.toInt(), 0xFF10192D.toInt()),
                radiusDp = 18,
                strokeColor = 0x334A83B8
            )
            setPadding(dp(15), dp(13), dp(15), dp(13))
        }
        val statusHeading = TextView(this).apply {
            text = "ESTADO DE CONEXIÓN"
            textSize = 9.5f
            letterSpacing = 0.16f
            typeface = Typeface.create("sans-serif-bold", Typeface.BOLD)
            setTextColor(0xFF64CBFF.toInt())
        }
        statusPanel.addView(statusHeading, matchWrap())
        this@MainActivity.status = TextView(this@MainActivity).apply {
            text = "Listo para encontrar tu servidor. La búsqueda local se realiza primero y no requiere acceso a Internet."
            textSize = 12.5f
            setTextColor(0xFFCBD6E9.toInt())
            setPadding(0, dp(6), 0, 0)
            setLineSpacing(dp(2).toFloat(), 1.0f)
        }
        statusPanel.addView(status, matchWrap())
        content.addView(statusPanel, LinearLayout.LayoutParams(-1, -2))
        content.addView(space(17))

        content.addView(actionButton("Buscar servidor en Wi-Fi local", ButtonStyle.PRIMARY) {
            connectLocalWithDiscovery(useRemoteFallback = false)
        }, matchWrap())
        content.addView(space(10))
        content.addView(actionButton("Conexión inteligente  ·  Wi-Fi primero", ButtonStyle.SECONDARY) {
            connectLocalWithDiscovery(useRemoteFallback = true)
        }, matchWrap())
        content.addView(space(10))
        content.addView(actionButton("Conectar por Internet", ButtonStyle.OUTLINE) {
            connect(remoteInput?.text?.toString().orEmpty())
        }, matchWrap())
        content.addView(space(10))
        content.addView(actionButton("Volver a conectar", ButtonStyle.GHOST) {
            val last = prefs.getString("last_url", "") ?: ""
            if (last.isNotBlank()) connect(last) else setStatus("Todavía no hay una conexión guardada.")
        }, matchWrap())

        val footer = TextView(this).apply {
            text = "LOCAL-FIRST  •  CONEXIÓN SEGURA  •  TU CONTENIDO"
            textSize = 9f
            letterSpacing = 0.12f
            setTextColor(0xFF647895.toInt())
            gravity = Gravity.CENTER
            setPadding(0, dp(23), 0, 0)
        }
        content.addView(footer, matchWrap())
        setContentView(scroll)
    }

    private enum class ButtonStyle { PRIMARY, SECONDARY, OUTLINE, GHOST }

    private fun matchWrap() = LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT)

    private fun label(value: String) = TextView(this).apply {
        text = value
        textSize = 12f
        setTextColor(0xFFBCCAE0.toInt())
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setPadding(dp(2), dp(2), 0, dp(7))
    }

    private fun field(value: String, hintText: String) = EditText(this).apply {
        setText(value)
        hint = hintText
        textSize = 13f
        setSingleLine(true)
        setTextColor(Color.WHITE)
        setHintTextColor(0xFF72829F.toInt())
        typeface = Typeface.create("sans-serif", Typeface.NORMAL)
        setPadding(dp(15), dp(13), dp(15), dp(13))
        minHeight = dp(52)
        background = roundedBackground(
            intArrayOf(0xFF1A2943.toInt(), 0xFF17243C.toInt()),
            radiusDp = 14,
            strokeColor = 0x444F83B7
        )
        inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
        isSingleLine = true
    }

    private fun actionButton(value: String, style: ButtonStyle, action: () -> Unit) = TextView(this).apply {
        text = value
        textSize = 13.5f
        typeface = Typeface.create("sans-serif-semibold", Typeface.BOLD)
        gravity = Gravity.CENTER
        minHeight = dp(54)
        setPadding(dp(16), dp(12), dp(16), dp(12))
        isClickable = true
        isFocusable = true
        when (style) {
            ButtonStyle.PRIMARY -> {
                setTextColor(0xFF041327.toInt())
                background = roundedBackground(intArrayOf(0xFF61E6FF.toInt(), 0xFF299BFF.toInt()), 16, 0xFF65DFFF.toInt())
                elevation = dp(4).toFloat()
            }
            ButtonStyle.SECONDARY -> {
                setTextColor(Color.WHITE)
                background = roundedBackground(intArrayOf(0xFF1C3761.toInt(), 0xFF153158.toInt()), 16, 0x553B9CFF)
            }
            ButtonStyle.OUTLINE -> {
                setTextColor(0xFFB9D7FF.toInt())
                background = roundedBackground(intArrayOf(0xFF101B31.toInt(), 0xFF101B31.toInt()), 16, 0x884B9EE8.toInt())
            }
            ButtonStyle.GHOST -> {
                setTextColor(0xFF9EABC5.toInt())
                background = roundedBackground(intArrayOf(0xFF111A2D.toInt(), 0xFF111A2D.toInt()), 16, 0x334A658C)
            }
        }
        setOnClickListener { action() }
    }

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

    /** Local discovery is always attempted before a saved Internet address. */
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

    /** UDP discovery uses a nonce; the response identifies only the local server and HTTP port. */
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
                            // A second broadcast route may still work.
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
                        val payload = JSONObject(String(response.data, response.offset, response.length, Charsets.UTF_8))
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
        } catch (_: Exception) { null }
    }

    @Suppress("DEPRECATION")
    private fun getWifiBroadcastAddresses(): List<InetAddress> {
        val addresses = LinkedHashMap<String, InetAddress>()
        try {
            val wifi = applicationContext.getSystemService(WIFI_SERVICE) as? WifiManager
            val dhcp = wifi?.dhcpInfo
            if (dhcp != null && dhcp.ipAddress != 0 && dhcp.netmask != 0) {
                val broadcast = dhcp.ipAddress or dhcp.netmask.inv()
                val bytes = byteArrayOf(
                    (broadcast and 0xff).toByte(),
                    (broadcast ushr 8 and 0xff).toByte(),
                    (broadcast ushr 16 and 0xff).toByte(),
                    (broadcast ushr 24 and 0xff).toByte()
                )
                val address = InetAddress.getByAddress(bytes)
                address.hostAddress?.let { addresses[it] = address }
            }
        } catch (_: Exception) {
            // The limited broadcast remains available as a fallback.
        }
        try {
            val limitedBroadcast = InetAddress.getByName("255.255.255.255")
            addresses[limitedBroadcast.hostAddress ?: "255.255.255.255"] = limitedBroadcast
        } catch (_: Exception) { }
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
                // Continue with the next candidate.
            }
        }
        return null
    }

    private fun setStatus(message: String) {
        status?.text = message
    }

    private fun originKey(value: String?): String? {
        if (value.isNullOrBlank()) return null
        return try {
            val parsed = URL(value)
            val scheme = parsed.protocol.lowercase()
            if (scheme != "http" && scheme != "https") return null
            val effectivePort = if (parsed.port >= 0) parsed.port else parsed.defaultPort
            scheme + "://" + parsed.host.lowercase() + ":" + effectivePort
        } catch (_: Exception) {
            null
        }
    }

    private fun setVideoPlaybackActive(active: Boolean) {
        if (videoPlaybackActive == active) return
        videoPlaybackActive = active
        if (active) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private inner class PlaybackJavascriptBridge {
        @JavascriptInterface
        fun setVideoPlaying(active: Boolean) {
            runOnUiThread {
                // Accept native playback notifications only from the configured server origin.
                if (originKey(webView?.url) == serverOrigin) {
                    setVideoPlaybackActive(active)
                } else {
                    setVideoPlaybackActive(false)
                }
            }
        }
    }

    private fun installPlaybackMonitor(view: WebView) {
        val script = """
            (function () {
              if (window.__zySharePlaybackMonitorInstalled) return;
              window.__zySharePlaybackMonitorInstalled = true;
              var observed = new WeakSet();
              function report() {
                var active = false;
                document.querySelectorAll('video').forEach(function (video) {
                  if (!video.paused && !video.ended && video.readyState >= 2) active = true;
                });
                try {
                  if (window.ZYPlaybackBridge) window.ZYPlaybackBridge.setVideoPlaying(active);
                } catch (_) {}
              }
              function bind(video) {
                if (observed.has(video)) return;
                observed.add(video);
                ['play', 'playing', 'pause', 'ended', 'emptied', 'error', 'waiting'].forEach(function (eventName) {
                  video.addEventListener(eventName, report, { passive: true });
                });
              }
              function scan() {
                document.querySelectorAll('video').forEach(bind);
                report();
              }
              var observer = new MutationObserver(scan);
              if (document.documentElement) {
                observer.observe(document.documentElement, { childList: true, subtree: true });
              }
              document.addEventListener('visibilitychange', report);
              scan();
            })();
        """.trimIndent()
        view.evaluateJavascript(script, null)
    }

    private fun openServer(base: String) {
        disposeCurrentWebView()
        setVideoPlaybackActive(false)
        serverOrigin = originKey(base)
        val container = FrameLayout(this).apply { setBackgroundColor(COLOR_BACKGROUND) }
        val view = WebView(this).apply { setBackgroundColor(COLOR_BACKGROUND) }
        webView = view
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            progressTintList = ColorStateList.valueOf(COLOR_CYAN)
            progressBackgroundTintList = ColorStateList.valueOf(0x223C5B84)
            visibility = View.VISIBLE
        }
        view.settings.javaScriptEnabled = true
        view.settings.domStorageEnabled = true
        view.settings.useWideViewPort = true
        view.settings.loadWithOverviewMode = false
        view.settings.textZoom = 100
        view.addJavascriptInterface(PlaybackJavascriptBridge(), "ZYPlaybackBridge")
        view.settings.mediaPlaybackRequiresUserGesture = false
        view.settings.allowFileAccess = false
        view.settings.allowContentAccess = false
        view.settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        view.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(v: WebView, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress >= 100) View.GONE else View.VISIBLE
            }

            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                val host = serverContainer
                if (host == null || fullscreenCustomView != null) {
                    callback.onCustomViewHidden()
                    return
                }

                originalSystemUiVisibility = window.decorView.systemUiVisibility
                originalWindowWasFullscreen =
                    (window.attributes.flags and WindowManager.LayoutParams.FLAG_FULLSCREEN) != 0
                originalRequestedOrientation = requestedOrientation
                fullscreenCustomView = view
                fullscreenCustomViewCallback = callback
                webView?.visibility = View.GONE
                progress.visibility = View.GONE
                host.addView(view, FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                ))
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
                window.decorView.systemUiVisibility =
                    View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                    View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            }

            override fun onHideCustomView() {
                leaveFullscreenCustomView(notifyWebView = false)
            }
        }
        view.webViewClient = object : WebViewClient() {
            override fun onPageStarted(v: WebView, url: String, favicon: android.graphics.Bitmap?) {
                progress.progress = 8
                progress.visibility = View.VISIBLE
            }
            override fun onPageFinished(v: WebView, url: String) {
                progress.visibility = View.GONE
                if (originKey(url) == serverOrigin) installPlaybackMonitor(v)
            }
            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                val target = request.url.toString()
                if (originKey(target) == serverOrigin) return false
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    true
                } catch (_: Exception) {
                    true
                }
            }
        }
        serverContainer = container
        container.addView(view, FrameLayout.LayoutParams(-1, -1))
        container.addView(progress, FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP))
        setContentView(container)
        view.loadUrl(base)
    }

    private fun leaveFullscreenCustomView(notifyWebView: Boolean) {
        val customView = fullscreenCustomView ?: return
        val callback = fullscreenCustomViewCallback

        serverContainer?.removeView(customView)
        fullscreenCustomView = null
        fullscreenCustomViewCallback = null
        webView?.visibility = View.VISIBLE

        if (originalWindowWasFullscreen) {
            window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
        }
        window.decorView.systemUiVisibility = originalSystemUiVisibility
        requestedOrientation = originalRequestedOrientation

        if (notifyWebView) callback?.onCustomViewHidden()
    }

    @Deprecated("Deprecated in Android API")
    override fun onBackPressed() {
        if (fullscreenCustomView != null) {
            leaveFullscreenCustomView(notifyWebView = true)
            return
        }
        val view = webView
        if (view != null && view.canGoBack()) view.goBack()
        else if (view != null) showConnectionScreen()
        else super.onBackPressed()
    }

    override fun onDestroy() {
        disposeCurrentWebView()
        mainHandler.removeCallbacksAndMessages(null)
        executor.shutdownNow()
        super.onDestroy()
    }
}