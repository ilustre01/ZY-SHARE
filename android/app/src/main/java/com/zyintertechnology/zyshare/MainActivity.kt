package com.zyintertechnology.zyshare

import android.app.Activity
import android.os.Bundle
import android.graphics.Color
import android.view.View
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
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : Activity() {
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
        content.addView(label("Dirección Wi-Fi local"))
        localInput = field(prefs.getString("local_url", "") ?: "", "Ejemplo: http://192.168.1.100:3000")
        content.addView(localInput, matchWrap())
        content.addView(label("Dirección de Internet (dominio o IP pública)"))
        remoteInput = field(prefs.getString("remote_url", "") ?: "", "Ejemplo: https://zyshare.midominio.com")
        content.addView(remoteInput, matchWrap())
        status = TextView(this).apply {
            text = "Guarda las direcciones de tu servidor. Usa HTTPS para conexiones por Internet."
            textSize = 13f
            setTextColor(Color.LTGRAY)
            setPadding(0, pad, 0, pad)
        }
        content.addView(status, matchWrap())
        content.addView(actionButton("Conectar por Wi-Fi local") {
            connect(localInput?.text?.toString().orEmpty(), "local")
        })
        content.addView(actionButton("Conectar por Internet") {
            connect(remoteInput?.text?.toString().orEmpty(), "remote")
        })
        content.addView(actionButton("Conexión automática (local y luego Internet)") {
            saveAddresses()
            val local = normalize(localInput?.text?.toString().orEmpty())
            val remote = normalize(remoteInput?.text?.toString().orEmpty())
            tryCandidates(listOfNotNull(local, remote).distinct())
        })
        content.addView(actionButton("Volver a conectar") {
            val last = prefs.getString("last_url", "") ?: ""
            if (last.isNotBlank()) connect(last, "last") else setStatus("Todavía no hay una conexión guardada.")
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

    private fun connect(raw: String, source: String) {
        saveAddresses()
        val base = normalize(raw)
        if (base == null) {
            setStatus("Introduce una dirección válida, por ejemplo http://192.168.1.100:3000")
            return
        }
        tryCandidates(listOf(base))
    }

    private fun tryCandidates(candidates: List<String>) {
        if (candidates.isEmpty()) {
            setStatus("No hay direcciones configuradas. Añade la IP local y el dominio de Internet.")
            return
        }
        setStatus("Comprobando conexión con el servidor…")
        executor.execute {
            var connected: String? = null
            for (base in candidates) {
                try {
                    val conn = (URL("$base/api/auth/status").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 4500
                        readTimeout = 4500
                        instanceFollowRedirects = true
                    }
                    val code = conn.responseCode
                    conn.disconnect()
                    if (code in 200..499) { connected = base; break }
                } catch (_: Exception) { }
            }
            runOnUiThread {
                if (connected != null) {
                    prefs.edit().putString("last_url", connected).apply()
                    openServer(connected!!)
                } else {
                    setStatus("No se pudo contactar con el servidor. Comprueba que esté encendido, que ambos dispositivos estén conectados a la red o que el dominio sea accesible.")
                }
            }
        }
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
