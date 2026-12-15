package com.aceaccess.desk

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import java.lang.ref.WeakReference

/** ACE Desk: the ACE web client (desk.aaccessbr.com) in a full-screen app. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    /** Ultimo estado da sessao informado pela pagina (AceAndroid.sessionState). */
    @Volatile private var sessionState = "closed"
    private var inForeground = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this)
        web.setBackgroundColor(0xFF000000.toInt())
        setContentView(web)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            userAgentString = "$userAgentString ACEDeskApp/1.0"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        // Area de transferencia nativa: o WebView bloqueia navigator.clipboard.
        web.addJavascriptInterface(ClipboardBridge(this), "AceAndroid")
        current = WeakReference(this)
        askNotificationPermissionOnce()
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val host = req.url.host ?: return false
                if (host.endsWith("aaccessbr.com")) return false
                startActivity(Intent(Intent.ACTION_VIEW, req.url))
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    startActivityForResult(params.createIntent(), 42); true
                } catch (e: Exception) { fileCallback = null; false }
            }
        }
        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl("https://desk.aaccessbr.com/")
        immersive()
    }

    private fun immersive() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus); if (hasFocus) immersive()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == 42) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
        } else super.onActivityResult(requestCode, resultCode, data)
    }

    override fun onStart() {
        super.onStart()
        inForeground = true
        KeepAliveService.instance?.disarm()
        js("window.__aceAppBackground && window.__aceAppBackground(false)")
    }

    override fun onStop() {
        inForeground = false
        if (!isChangingConfigurations) {
            js("window.__aceAppBackground && window.__aceAppBackground(true)")
            KeepAliveService.instance?.arm()
        }
        super.onStop()
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    /** Chamado pela pagina a cada mudanca de estado da sessao. */
    fun onSessionState(state: String) = runOnUiThread {
        sessionState = state
        val active = state != "closed" && state != "error" && state.isNotEmpty()
        val svc = KeepAliveService.instance
        if (active && svc == null && inForeground) {
            try {
                startForegroundService(Intent(this, KeepAliveService::class.java))
            } catch (e: Exception) { /* sem o servico, so nao fica conectado fora do app */ }
        } else if (!active && svc != null) {
            stopService(Intent(this, KeepAliveService::class.java))
        }
    }

    private fun js(code: String) {
        if (::web.isInitialized) web.evaluateJavascript(code, null)
    }

    private fun askNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT < 33) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        val prefs = getSharedPreferences("ace", Context.MODE_PRIVATE)
        if (prefs.getBoolean("asked_notifications", false)) return
        prefs.edit().putBoolean("asked_notifications", true).apply()
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
    }

    companion object {
        @Volatile private var current: WeakReference<MainActivity>? = null

        /** Os minutos fora do app acabaram: a pagina desconecta (e reconecta ao voltar). */
        fun onKeepAliveExpired() {
            current?.get()?.let { a ->
                a.runOnUiThread { a.js("window.__aceIdleTimeout && window.__aceIdleTimeout()") }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); web.saveState(outState) }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { if (web.canGoBack()) web.goBack() else super.onBackPressed() }
}

/** Exposto ao site como window.AceAndroid (so carrega desk.aaccessbr.com). */
class ClipboardBridge(private val ctx: Context) {
    /** Estado da sessao (streaming, connecting, closed, error...), pra manter a conexao fora do app. */
    @JavascriptInterface
    fun sessionState(state: String) {
        (ctx as? MainActivity)?.onSessionState(state)
    }

    private val cm get() = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

    @JavascriptInterface
    fun readClipboard(): String {
        val clip = cm.primaryClip ?: return ""
        if (clip.itemCount == 0) return ""
        return clip.getItemAt(0).coerceToText(ctx)?.toString() ?: ""
    }

    @JavascriptInterface
    fun writeClipboard(text: String) {
        cm.setPrimaryClip(ClipData.newPlainText("ACE Desk", text))
    }
}
