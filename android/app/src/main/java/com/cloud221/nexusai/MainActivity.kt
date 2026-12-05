package com.cloud221.nexusai

import android.app.Activity
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.net.Uri
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.graphics.Color
import android.view.Gravity
import android.view.inputmethod.InputMethodManager
import android.content.Context

class MainActivity : Activity() {
    private var webView: WebView? = null
    private val prefs by lazy { getSharedPreferences("nexus-ai", Context.MODE_PRIVATE) }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(16, 24, 39)
        window.navigationBarColor = Color.rgb(16, 24, 39)
        val saved = prefs.getString("server_url", BuildConfig.DEFAULT_SERVER_URL)?.trim().orEmpty()
        if (saved.startsWith("https://")) openApp(saved) else showSetup(saved)
    }
    private fun showSetup(initial: String) {
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(28,32,28,32); setBackgroundColor(Color.rgb(16,24,39)) }
        root.addView(TextView(this).apply { text="NEXUS AI"; textSize=30f; setTextColor(Color.WHITE); gravity=Gravity.CENTER })
        root.addView(TextView(this).apply { text="Connectez l’application à votre espace 221 Cloud."; textSize=16f; setTextColor(Color.LTGRAY); gravity=Gravity.CENTER; setPadding(0,18,0,22) })
        val url = EditText(this).apply { hint="https://votre-espace-221cloud.workers.dev"; setSingleLine(true); setText(initial); setTextColor(Color.WHITE); setHintTextColor(Color.GRAY); setPadding(16,14,16,14); setBackgroundColor(Color.rgb(35,47,67)) }
        root.addView(url, LinearLayout.LayoutParams(-1,-2))
        root.addView(Button(this).apply { text="Se connecter"; setOnClickListener {
            val value=url.text.toString().trim().trimEnd('/')
            if (value.startsWith("https://") && !value.contains(" ")) { prefs.edit().putString("server_url",value).apply(); (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(url.windowToken,0); openApp(value) }
            else url.error="Saisissez une adresse HTTPS valide."
        } }, LinearLayout.LayoutParams(-1,-2).apply { topMargin=18 })
        setContentView(root)
    }
    private fun openApp(baseUrl: String) {
        val origin = Uri.parse(baseUrl)
        val browser=WebView(this); webView=browser
        browser.settings.javaScriptEnabled=true
        browser.settings.domStorageEnabled=true
        browser.settings.allowFileAccess=false
        browser.settings.allowContentAccess=false
        browser.webViewClient=object: WebViewClient() {
            override fun shouldOverrideUrlLoading(view:WebView,url:String):Boolean {
                val target=Uri.parse(url)
                return target.scheme != "https" || target.host != origin.host
            }
        }
        browser.webChromeClient=WebChromeClient()
        CookieManager.getInstance().setAcceptCookie(true)
        browser.loadUrl(baseUrl)
        setContentView(browser)
    }
    @Deprecated("Deprecated by Android; retained for back navigation compatibility")
    override fun onBackPressed() { val current=webView; if (current!=null && current.canGoBack()) current.goBack() else super.onBackPressed() }
    override fun onDestroy() { webView?.destroy(); webView=null; super.onDestroy() }
}
