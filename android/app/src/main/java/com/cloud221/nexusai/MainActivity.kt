package com.cloud221.nexusai

import android.app.Activity
import android.os.Bundle
import android.net.Uri
import android.graphics.Color
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

class MainActivity : Activity() {
    private var webView: WebView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(11, 16, 32)
        window.navigationBarColor = Color.rgb(11, 16, 32)

        val browser = WebView(this)
        webView = browser
        browser.setBackgroundColor(Color.rgb(11, 16, 32))
        browser.settings.javaScriptEnabled = true
        browser.settings.domStorageEnabled = true
        browser.settings.allowFileAccess = false
        browser.settings.allowContentAccess = false
        browser.settings.javaScriptCanOpenWindowsAutomatically = false
        browser.settings.setSupportMultipleWindows(false)
        browser.webChromeClient = WebChromeClient()
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest
            ): Boolean {
                val target = Uri.parse(request.url.toString())
                return target.scheme != "https" ||
                    target.host != "221cloud-platform.elhadjidame-sall.workers.dev" ||
                    !(target.path ?: "").startsWith("/nexus-ai/")
            }
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false)
        browser.loadUrl(BuildConfig.NEXUS_AI_URL)
        setContentView(browser)
    }

    @Deprecated("Deprecated by Android; retained for back navigation compatibility")
    override fun onBackPressed() {
        val current = webView
        if (current != null && current.canGoBack()) current.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        webView?.stopLoading()
        webView?.destroy()
        webView = null
        super.onDestroy()
    }
}