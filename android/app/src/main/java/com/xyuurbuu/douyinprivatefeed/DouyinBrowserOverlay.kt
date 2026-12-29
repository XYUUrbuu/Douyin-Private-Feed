package com.xyuurbuu.douyinprivatefeed

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject

/**
 * 全屏内置抖音登录 / 私密作品同步浏览器浮层。
 * - 与后台解析器共享同一份 Android CookieManager 持久化登录态；
 * - 拦截 snssdk1128:// / intent:// 等外部 App 唤起链接，避免跳转出本应用；
 * - 顶部提供「私密页 / 桌面·手机版切换 / 刷新」，底部提供「一键提取并导入」直达 React 预览弹窗。
 */
class DouyinBrowserOverlay(
    private val context: Context,
    private val onExtractDelivered: (JSONObject) -> Unit,
    private val onClosed: () -> Unit
) {
    val rootView: LinearLayout
    private val topBar: LinearLayout
    private val titleView: TextView
    private val quickNavBtn: TextView
    private val uaToggleBtn: TextView
    private val progressBar: ProgressBar
    private val webContainer: FrameLayout
    private val bottomBar: LinearLayout
    private val captureHintView: TextView
    private val extractActionBtn: TextView

    private var webView: WebView? = null
    private var activePlatform: String = "douyin"
    private var useDesktopUa: Boolean = true
    private var showSyncBar: Boolean = true
    private var topInsetPx: Int = 0
    private var bottomInsetPx: Int = 0

    val isVisible: Boolean
        get() = rootView.visibility == View.VISIBLE

    private inner class BrowserNativeHook {
        @JavascriptInterface
        fun onCapturedCount(count: Int) {
            rootView.post {
                val isHeybox = activePlatform == "heybox"
                captureHintView.text = if (count > 0) {
                    if (isHeybox) {
                        "已被动记录 $count 条小黑盒作品 · 滚完点右侧提取"
                    } else {
                        "已被动记录 $count 条私密作品 · 滚完点右侧提取"
                    }
                } else {
                    if (isHeybox) {
                        "登录小黑盒并切到「创作者中心 / 个人主页」滚动后提取"
                    } else {
                        "登录并切到「我的→作品→私密」向下滚动后提取"
                    }
                }
            }
        }
    }

    init {
        rootView = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#141621"))
            visibility = View.GONE
            isClickable = true
            isFocusable = true
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // 顶部深色工具栏
        topBar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#141621"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
        }

        val closeBtn = makePillButton("← 返回", "#222536", "#FFFFFF").apply {
            setOnClickListener { hide() }
        }

        titleView = TextView(context).apply {
            text = "抖音登录与同步"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(8), 0, dp(6), 0)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        quickNavBtn = makePillButton("私密页", "#291822", "#FE2C55").apply {
            setOnClickListener {
                if (activePlatform == "heybox") {
                    openHeyboxPrivatePage("creator")
                } else {
                    openPrivatePage()
                }
            }
        }

        uaToggleBtn = makePillButton("桌面版", "#222536", "#D1D5DB").apply {
            setOnClickListener { toggleUserAgent() }
        }

        val reloadBtn = makePillButton("刷新", "#222536", "#D1D5DB").apply {
            setOnClickListener { webView?.reload() }
        }

        topBar.addView(closeBtn)
        topBar.addView(titleView)
        topBar.addView(quickNavBtn, pillMargin())
        topBar.addView(uaToggleBtn, pillMargin())
        topBar.addView(reloadBtn, pillMargin())

        // 细进度条
        progressBar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = View.GONE
            progressDrawable.setTint(Color.parseColor("#FE2C55"))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(2))
        }

        // WebView 容器
        webContainer = FrameLayout(context).apply {
            setBackgroundColor(Color.parseColor("#0B0C12"))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }

        // 底部悬浮提取栏
        bottomBar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#181B29"))
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }

        captureHintView = TextView(context).apply {
            text = "登录并切到「我的→作品→私密」向下滚动后提取"
            setTextColor(Color.parseColor("#A5ABBE"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        extractActionBtn = makePillButton("一键提取导入", "#FE2C55", "#FFFFFF").apply {
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(14), dp(8), dp(14), dp(8))
            setOnClickListener { triggerExtractToApp() }
        }

        bottomBar.addView(captureHintView)
        bottomBar.addView(extractActionBtn, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { marginStart = dp(8) })

        rootView.addView(topBar)
        rootView.addView(progressBar)
        rootView.addView(webContainer)
        rootView.addView(bottomBar)
    }

    fun applySystemInsets(topPx: Int, bottomPx: Int) {
        topInsetPx = topPx
        bottomInsetPx = bottomPx
        topBar.setPadding(dp(10), dp(8) + topInsetPx, dp(10), dp(8))
        bottomBar.setPadding(dp(12), dp(10), dp(12), dp(10) + bottomInsetPx)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebView(): WebView {
        webView?.let { return it }

        val syncScript = DouyinScripts.syncInit(context)
        val heyboxSyncScript = DouyinScripts.heyboxSyncInit(context)
        val wv = WebView(context).apply {
            setBackgroundColor(Color.parseColor("#0B0C12"))
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                useWideViewPort = true
                loadWithOverviewMode = true
                setSupportZoom(true)
                builtInZoomControls = true
                displayZoomControls = false
                setSupportMultipleWindows(false)
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                userAgentString = if (useDesktopUa) {
                    DouyinScripts.DOUYIN_DESKTOP_UA
                } else {
                    DouyinScripts.DOUYIN_MOBILE_UA
                }
            }
            addJavascriptInterface(BrowserNativeHook(), "__DPF_BROWSER_NATIVE__")
        }

        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(wv, true)

        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(
                wv,
                syncScript,
                setOf("https://*.douyin.com", "https://douyin.com")
            )
            WebViewCompat.addDocumentStartJavaScript(
                wv,
                heyboxSyncScript,
                setOf("https://*.xiaoheihe.cn", "https://xiaoheihe.cn")
            )
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progressBar.progress = newProgress
                progressBar.visibility = if (newProgress in 1..99) View.VISIBLE else View.GONE
            }

            override fun onReceivedTitle(view: WebView?, title: String?) {
                if (!title.isNullOrBlank() && !title.startsWith("__DPF_")) {
                    titleView.text = title
                }
            }
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return false
                // 拦截 snssdk1128:// / aweme:// / intent:// 等外部 App 唤起协议，停留在内置浏览器中
                return scheme != "http" && scheme != "https"
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                val u = url.orEmpty().lowercase()
                if (u.contains("xiaoheihe.cn")) {
                    view?.evaluateJavascript(heyboxSyncScript, null)
                } else if (u.contains("douyin.com")) {
                    view?.evaluateJavascript(syncScript, null)
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                val u = url.orEmpty().lowercase()
                if (u.contains("xiaoheihe.cn")) {
                    view?.evaluateJavascript(heyboxSyncScript, null)
                } else if (u.contains("douyin.com")) {
                    view?.evaluateJavascript(syncScript, null)
                }
                CookieManager.getInstance().flush()
            }
        }

        webContainer.addView(wv)
        webView = wv
        return wv
    }

    private fun applyPlatformTheme(platform: String) {
        activePlatform = if (platform == "heybox") "heybox" else "douyin"
        val isHeybox = activePlatform == "heybox"
        val accentHex = if (isHeybox) "#4A78D6" else "#FE2C55"
        val quickBgHex = if (isHeybox) "#1B2945" else "#291822"
        val quickTextHex = if (isHeybox) "#8CB4FF" else "#FE2C55"

        quickNavBtn.text = if (isHeybox) "创作者" else "私密页"
        quickNavBtn.setTextColor(Color.parseColor(quickTextHex))
        quickNavBtn.background = GradientDrawable().apply {
            setColor(Color.parseColor(quickBgHex))
            cornerRadius = dp(99).toFloat()
        }
        progressBar.progressDrawable.setTint(Color.parseColor(accentHex))
        extractActionBtn.background = GradientDrawable().apply {
            setColor(Color.parseColor(accentHex))
            cornerRadius = dp(99).toFloat()
        }
        captureHintView.text = if (isHeybox) {
            "登录小黑盒并切到「创作者中心 / 个人主页」滚动后提取"
        } else {
            "登录并切到「我的→作品→私密」向下滚动后提取"
        }
    }

    fun openLogin() {
        applyPlatformTheme("douyin")
        showSyncBar = true
        bottomBar.visibility = View.VISIBLE
        titleView.text = "登录抖音（登录态持久保存）"
        val wv = ensureWebView()
        wv.onResume()
        rootView.visibility = View.VISIBLE
        val current = wv.url.orEmpty().lowercase()
        if (!current.contains("douyin.com")) {
            wv.loadUrl("https://www.douyin.com/")
        }
    }

    fun openPrivatePage() {
        applyPlatformTheme("douyin")
        showSyncBar = true
        bottomBar.visibility = View.VISIBLE
        titleView.text = "抖音私密作品页"
        val wv = ensureWebView()
        wv.onResume()
        rootView.visibility = View.VISIBLE
        val current = wv.url.orEmpty()
        if (current.contains("douyin.com/user/self")) {
            wv.evaluateJavascript(
                "window.__DPF_CLICK_PRIVATE_PILL__ && window.__DPF_CLICK_PRIVATE_PILL__();",
                null
            )
        } else {
            wv.loadUrl("https://www.douyin.com/user/self?showTab=post&dpf_auto_private=1")
        }
    }

    fun openHeyboxLogin() {
        applyPlatformTheme("heybox")
        showSyncBar = true
        bottomBar.visibility = View.VISIBLE
        titleView.text = "登录小黑盒（点右上角登录）"
        val wv = ensureWebView()
        wv.onResume()
        rootView.visibility = View.VISIBLE
        val current = wv.url.orEmpty().lowercase()
        if (!current.contains("xiaoheihe.cn")) {
            wv.loadUrl("https://www.xiaoheihe.cn/app/bbs/home")
        }
    }

    fun openHeyboxPrivatePage(entry: String = "creator") {
        applyPlatformTheme("heybox")
        showSyncBar = true
        bottomBar.visibility = View.VISIBLE
        titleView.text = if (entry == "profile") "小黑盒个人主页" else "小黑盒创作者中心"
        val wv = ensureWebView()
        wv.onResume()
        rootView.visibility = View.VISIBLE
        val targetUrl = if (entry == "profile") {
            "https://www.xiaoheihe.cn/app/user/profile"
        } else {
            "https://www.xiaoheihe.cn/creator"
        }
        wv.loadUrl(targetUrl)
    }

    fun openVideoPage(awemeId: String, title: String, sourceUrl: String? = null) {
        val isHeybox = awemeId.startsWith("heybox_")
        applyPlatformTheme(if (isHeybox) "heybox" else "douyin")
        showSyncBar = false
        bottomBar.visibility = View.GONE
        val rawId = awemeId.removePrefix("heybox_")
        titleView.text = title.ifBlank {
            if (isHeybox) "小黑盒原页 $rawId" else "抖音原页 $rawId"
        }
        val wv = ensureWebView()
        wv.onResume()
        rootView.visibility = View.VISIBLE
        val targetUrl = if (isHeybox) {
            sourceUrl?.trim()?.takeIf {
                (it.startsWith("http://") || it.startsWith("https://")) && it.contains("xiaoheihe.cn", ignoreCase = true)
            } ?: "https://www.xiaoheihe.cn/app/bbs/link/$rawId"
        } else {
            "https://www.douyin.com/video/$awemeId"
        }
        wv.loadUrl(targetUrl)
    }

    fun handleBack(): Boolean {
        if (!isVisible) return false
        val wv = webView
        if (wv != null && wv.canGoBack()) {
            wv.goBack()
            return true
        }
        hide()
        return true
    }

    fun pauseMedia() {
        val wv = webView ?: return
        wv.evaluateJavascript(
            "try{document.querySelectorAll('video,audio').forEach(function(m){m.pause();});}catch(_){}",
            null
        )
        wv.onPause()
    }

    fun resumeMedia() {
        webView?.onResume()
    }

    fun hide() {
        if (rootView.visibility != View.GONE) {
            rootView.visibility = View.GONE
            pauseMedia()
            CookieManager.getInstance().flush()
            onClosed()
        }
    }

    private fun toggleUserAgent() {
        useDesktopUa = !useDesktopUa
        uaToggleBtn.text = if (useDesktopUa) "桌面版" else "手机版"
        webView?.let { wv ->
            wv.settings.userAgentString = if (useDesktopUa) {
                DouyinScripts.DOUYIN_DESKTOP_UA
            } else {
                DouyinScripts.DOUYIN_MOBILE_UA
            }
            wv.reload()
        }
    }

    private fun triggerExtractToApp() {
        val wv = webView ?: return
        extractActionBtn.isEnabled = false
        extractActionBtn.text = "提取中..."
        val isHeybox = activePlatform == "heybox" ||
            wv.url.orEmpty().lowercase().contains("xiaoheihe.cn")
        val script = if (isHeybox) DouyinScripts.heyboxExtract(context) else DouyinScripts.extract(context)
        wv.evaluateJavascript(script) { raw ->
            extractActionBtn.isEnabled = true
            extractActionBtn.text = "一键提取导入"
            val parsed = parseExtractJson(raw)
            hide()
            if (parsed != null) {
                parsed.put("platform", if (isHeybox) "heybox" else "douyin")
                onExtractDelivered(parsed)
            } else {
                onExtractDelivered(
                    JSONObject().apply {
                        put("ok", true)
                        put("platform", if (isHeybox) "heybox" else "douyin")
                        put("url", wv.url.orEmpty())
                        put("page_title", wv.title.orEmpty())
                        put("is_private_page", false)
                        put("dom_count", 0)
                        put("captured_count", 0)
                        put("items", JSONArray())
                    }
                )
            }
        }
    }

    suspend fun extractVideosSuspend(platform: String = "douyin"): JSONObject = withContext(Dispatchers.Main) {
        val isHeybox = platform == "heybox"
        val wv = webView
            ?: throw IllegalStateException(
                if (isHeybox) "请先点击「打开小黑盒创作者中心」并在内置页面登录打开你的视频列表"
                else "请先点击「打开抖音私密页」并在内置页面登录打开私密作品列表"
            )
        val deferred = CompletableDeferred<JSONObject>()
        val script = if (isHeybox) DouyinScripts.heyboxExtract(context) else DouyinScripts.extract(context)
        wv.evaluateJavascript(script) { raw ->
            val parsed = parseExtractJson(raw)
            if (parsed != null) {
                if (parsed.optBoolean("ok", false)) {
                    parsed.put("platform", if (isHeybox) "heybox" else "douyin")
                    deferred.complete(parsed)
                } else {
                    deferred.completeExceptionally(
                        IllegalStateException(parsed.optString("error", "页面提取返回失败"))
                    )
                }
            } else {
                deferred.completeExceptionally(IllegalStateException("解析页面提取结果失败"))
            }
        }
        withTimeout(10_000L) { deferred.await() }
    }

    private fun parseExtractJson(raw: String?): JSONObject? {
        if (raw.isNullOrBlank() || raw == "null") return null
        return try {
            val unwrapped = if (raw.startsWith("\"")) {
                JSONArray("[$raw]").getString(0)
            } else {
                raw
            }
            JSONObject(unwrapped)
        } catch (_: Exception) {
            null
        }
    }

    fun destroy() {
        webView?.let { wv ->
            wv.stopLoading()
            webContainer.removeView(wv)
            wv.destroy()
        }
        webView = null
    }

    private fun makePillButton(label: String, bgHex: String, textHex: String): TextView {
        return TextView(context).apply {
            text = label
            gravity = Gravity.CENTER
            minHeight = dp(36)
            setTextColor(Color.parseColor(textHex))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(dp(12), dp(6), dp(12), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(bgHex))
                cornerRadius = dp(99).toFloat()
            }
            isClickable = true
            isFocusable = true
        }
    }

    private fun pillMargin(): LinearLayout.LayoutParams {
        return LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { marginStart = dp(6) }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics
        ).toInt()
    }
}
