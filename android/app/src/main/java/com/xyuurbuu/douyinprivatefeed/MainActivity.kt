package com.xyuurbuu.douyinprivatefeed

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream

class MainActivity : AppCompatActivity() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private lateinit var rootContainer: FrameLayout
    private lateinit var mainWebView: WebView
    private lateinit var storage: AppStorage
    private lateinit var mediaProxy: LocalMediaProxy
    private lateinit var resolverManager: DouyinResolverManager
    private lateinit var browserOverlay: DouyinBrowserOverlay

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var lastBackPressMs: Long = 0L

    private var safeTopCss: Int = 0
    private var safeBottomCss: Int = 0
    private var safeLeftCss: Int = 0
    private var safeRightCss: Int = 0

    private val filePickerLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val cb = fileChooserCallback
            fileChooserCallback = null
            if (cb == null) return@registerForActivityResult
            if (result.resultCode == Activity.RESULT_OK) {
                val data = result.data
                val singleUri = data?.data
                val clipData = data?.clipData
                val uris = when {
                    singleUri != null -> arrayOf(singleUri)
                    clipData != null && clipData.itemCount > 0 ->
                        Array(clipData.itemCount) { i -> clipData.getItemAt(i).uri }
                    else -> null
                }
                cb.onReceiveValue(uris)
            } else {
                cb.onReceiveValue(null)
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 默认竖屏浏览画廊，进入横屏播放时按需切至传感器横屏
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT

        // 全面屏沉浸式暗色系统栏（兼容 Android 8 ~ Android 16 Edge-to-Edge）
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )

        storage = AppStorage(applicationContext)
        mediaProxy = LocalMediaProxy(storage.coversDir).apply { start() }

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#141621"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        setContentView(rootContainer)

        resolverManager = DouyinResolverManager(
            context = this,
            hostContainer = rootContainer,
            proxy = mediaProxy,
            scope = scope,
            onWarmupProgress = { statusJson ->
                emitToJs("android-warmup-progress", statusJson.toString())
            }
        )
        browserOverlay = DouyinBrowserOverlay(
            context = this,
            onExtractDelivered = { extractedJson ->
                emitToJs("android-extract-result", extractedJson.toString())
            },
            onClosed = {
                emitToJs("android-browser-closed", "{}")
                emitToJs("account-status-changed", "{}")
            }
        )

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_HOST)
            .addPathHandler("/", WwwAssetsPathHandler(applicationContext))
            .build()

        mainWebView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#141621"))
            overScrollMode = WebView.OVER_SCROLL_NEVER
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                allowFileAccess = false
                allowContentAccess = true
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
            }
            addJavascriptInterface(NativeBridge(), "__DPF_ANDROID__")
        }

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(mainWebView, true)
        }

        mainWebView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val uri = request?.url ?: return null
                if (uri.host == APP_HOST) {
                    return assetLoader.shouldInterceptRequest(uri)
                }
                return null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                return uri.host != APP_HOST
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                pushSafeAreaInsetsToJs()
            }
        }

        mainWebView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                if (consoleMessage != null) {
                    val lvl = consoleMessage.messageLevel()
                    val msg = "${consoleMessage.message()} (${consoleMessage.sourceId()}:${consoleMessage.lineNumber()})"
                    when (lvl) {
                        ConsoleMessage.MessageLevel.ERROR -> Log.e("DPF_JS", msg)
                        ConsoleMessage.MessageLevel.WARNING -> Log.w("DPF_JS", msg)
                        else -> Log.d("DPF_JS", msg)
                    }
                }
                return super.onConsoleMessage(consoleMessage)
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(
                        Intent.EXTRA_MIME_TYPES,
                        arrayOf("application/json", "text/plain", "application/octet-stream")
                    )
                }
                return try {
                    filePickerLauncher.launch(intent)
                    true
                } catch (e: Exception) {
                    fileChooserCallback = null
                    Log.e(TAG, "Failed to open file picker", e)
                    false
                }
            }
        }

        rootContainer.addView(mainWebView)
        rootContainer.addView(browserOverlay.rootView)

        // 实时注入系统状态栏 / 导航手势条安全区到前端 CSS 变量与内置抖音浏览器浮层，并正确响应软键盘抬起
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val imeOpen = ime.bottom > bars.bottom
            val density = resources.displayMetrics.density.coerceAtLeast(1f)

            // 软键盘弹出时通过容器底部内边距自然避让输入框，键盘收起时恢复全屏沉浸
            view.setPadding(0, 0, 0, if (imeOpen) ime.bottom else 0)

            safeTopCss = (bars.top / density).toInt()
            safeBottomCss = if (imeOpen) 0 else (bars.bottom / density).toInt()
            safeLeftCss = (bars.left / density).toInt()
            safeRightCss = (bars.right / density).toInt()

            browserOverlay.applySystemInsets(bars.top, if (imeOpen) 0 else bars.bottom)
            pushSafeAreaInsetsToJs()
            insets
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (browserOverlay.handleBack()) {
                    return
                }
                mainWebView.evaluateJavascript(
                    "(function(){try{return window.__DPF_HANDLE_BACK__?window.__DPF_HANDLE_BACK__():'exit';}catch(e){return 'exit';}})()"
                ) { raw ->
                    val cleaned = raw?.trim()?.trim('"')
                    if (cleaned == "handled") {
                        return@evaluateJavascript
                    }
                    val now = System.currentTimeMillis()
                    if (now - lastBackPressMs < 2000L) {
                        finish()
                    } else {
                        lastBackPressMs = now
                        Toast.makeText(
                            this@MainActivity,
                            "再按一次退出简记",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
        })

        mainWebView.loadUrl("https://$APP_HOST/index.html")
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val isLandscape = newConfig.orientation == Configuration.ORIENTATION_LANDSCAPE
        if (::rootContainer.isInitialized) {
            ViewCompat.requestApplyInsets(rootContainer)
        }
        emitToJs(
            "android-orientation-change",
            JSONObject().put("landscape", isLandscape).toString()
        )
    }

    private fun applyOrientationAndSystemBars(mode: String) {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        when (mode) {
            "landscape" -> {
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.systemBars())
            }
            "sensor" -> {
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
            else -> {
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
        }
        if (::rootContainer.isInitialized) {
            ViewCompat.requestApplyInsets(rootContainer)
        }
    }

    override fun onResume() {
        super.onResume()
        if (::browserOverlay.isInitialized && browserOverlay.isVisible) {
            browserOverlay.resumeMedia()
        }
    }

    override fun onPause() {
        super.onPause()
        if (::mainWebView.isInitialized) {
            mainWebView.evaluateJavascript(
                "try{window.__DPF_PAUSE_MEDIA__&&window.__DPF_PAUSE_MEDIA__();}catch(_){}",
                null
            )
        }
        if (::browserOverlay.isInitialized) {
            browserOverlay.pauseMedia()
        }
        runCatching { CookieManager.getInstance().flush() }
    }

    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (!::mediaProxy.isInitialized) return
        when {
            level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
                level >= android.content.ComponentCallbacks2.TRIM_MEMORY_COMPLETE -> {
                mediaProxy.clearMemoryCache()
            }
            level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW -> {
                mediaProxy.trimMemoryCache(0.35)
            }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = null
        scope.cancel()
        if (::browserOverlay.isInitialized) browserOverlay.destroy()
        if (::resolverManager.isInitialized) resolverManager.destroy()
        if (::mediaProxy.isInitialized) mediaProxy.stop()
        if (::mainWebView.isInitialized) {
            mainWebView.stopLoading()
            rootContainer.removeView(mainWebView)
            mainWebView.destroy()
        }
    }

    private fun pushSafeAreaInsetsToJs() {
        if (!::mainWebView.isInitialized) return
        val js = "(function(){var s=document.documentElement&&document.documentElement.style;if(!s)return;" +
            "s.setProperty('--dpf-sat','${safeTopCss}px');" +
            "s.setProperty('--dpf-sab','${safeBottomCss}px');" +
            "s.setProperty('--dpf-sal','${safeLeftCss}px');" +
            "s.setProperty('--dpf-sar','${safeRightCss}px');})();"
        mainWebView.post {
            mainWebView.evaluateJavascript(js, null)
        }
    }

    private fun resolveJsPromise(requestId: String, ok: Boolean, payloadJson: String) {
        val reqQuoted = JSONObject.quote(requestId)
        val payloadQuoted = JSONObject.quote(payloadJson)
        val js = "window.__DPF_ANDROID_RESOLVE__&&window.__DPF_ANDROID_RESOLVE__($reqQuoted,$ok,$payloadQuoted);"
        runOnUiThread {
            if (!isDestroyed) {
                mainWebView.evaluateJavascript(js, null)
            }
        }
    }

    private fun emitToJs(eventName: String, payloadJson: String) {
        val evtQuoted = JSONObject.quote(eventName)
        val payloadQuoted = JSONObject.quote(payloadJson)
        val js = "window.__DPF_ANDROID_EMIT__&&window.__DPF_ANDROID_EMIT__($evtQuoted,$payloadQuoted);"
        runOnUiThread {
            if (!isDestroyed) {
                mainWebView.evaluateJavascript(js, null)
            }
        }
    }

    private inner class NativeBridge {
        @JavascriptInterface
        fun invoke(requestId: String, command: String, argsJson: String) {
            scope.launch(Dispatchers.IO) {
                try {
                    val args = if (argsJson.isBlank()) JSONObject() else JSONObject(argsJson)
                    val resultJson = dispatchCommand(command, args)
                    resolveJsPromise(requestId, true, resultJson)
                } catch (e: Exception) {
                    Log.e(TAG, "Bridge command failed [$command]", e)
                    resolveJsPromise(
                        requestId,
                        false,
                        JSONObject.quote(e.message ?: e.toString())
                    )
                }
            }
        }
    }

    private suspend fun dispatchCommand(command: String, args: JSONObject): String {
        return when (command) {
            "get_data_paths" -> {
                val proxyRoot = mediaProxy.baseUrl
                JSONObject().apply {
                    put("data_dir", proxyRoot)
                    put("videos_file", storage.videosFile.absolutePath)
                    put("covers_dir", storage.coversDir.absolutePath)
                    put("webview_profile_dir", "android_cookie_manager")
                }.toString()
            }

            "load_videos" -> storage.loadVideosJson()

            "save_videos" -> {
                val arr = args.optJSONArray("videos") ?: JSONArray()
                storage.saveVideosJson(arr)
                "null"
            }

            "load_categories" -> storage.loadCategoriesJson()

            "save_categories" -> {
                val arr = args.optJSONArray("categories") ?: JSONArray()
                storage.saveCategoriesJson(arr)
                "null"
            }

            "load_app_state" -> storage.loadAppStateJson()

            "save_app_state" -> {
                val stateObj = args.optJSONObject("state") ?: JSONObject()
                storage.saveAppStateJson(stateObj)
                "null"
            }

            "get_account_status" -> {
                JSONObject().apply {
                    put("douyin_logged_in", mediaProxy.hasLikelyDouyinLogin())
                    put("heybox_logged_in", mediaProxy.hasLikelyHeyboxLogin())
                }.toString()
            }

            "open_douyin_login_window" -> {
                runOnUiThread { browserOverlay.openLogin() }
                "null"
            }

            "open_douyin_private_page" -> {
                runOnUiThread { browserOverlay.openPrivatePage() }
                "null"
            }

            "open_heybox_login_window" -> {
                runOnUiThread { browserOverlay.openHeyboxLogin() }
                "null"
            }

            "open_heybox_private_page" -> {
                val entry = args.optString("entry", "creator")
                runOnUiThread { browserOverlay.openHeyboxPrivatePage(entry) }
                "null"
            }

            "open_video_window" -> {
                val awemeId = storage.sanitizeAwemeId(args.optString("awemeId", ""))
                val title = args.optString("title", "")
                val sourceUrl = if (args.isNull("sourceUrl")) null else args.optString("sourceUrl", "").ifBlank { null }
                runOnUiThread { browserOverlay.openVideoPage(awemeId, title, sourceUrl) }
                "null"
            }

            "extract_videos_from_login_window" -> {
                browserOverlay.extractVideosSuspend("douyin").toString()
            }

            "extract_heybox_videos_from_login_window" -> {
                browserOverlay.extractVideosSuspend("heybox").toString()
            }

            "download_cover" -> {
                val awemeId = args.optString("awemeId", "")
                val coverUrl = args.optString("coverUrl", "")
                val isWide = args.optString("variant", "") == "wide"
                val (relPath, _) = storage.downloadSingleCover(awemeId, coverUrl, isWide)
                JSONObject.quote(relPath)
            }

            "download_covers_batch" -> {
                val itemsArr = args.optJSONArray("items") ?: JSONArray()
                val tasks = ArrayList<Triple<String, String, Boolean>>(itemsArr.length())
                for (i in 0 until itemsArr.length()) {
                    val item = itemsArr.optJSONObject(i) ?: continue
                    val id = item.optString("aweme_id", "")
                    val url = item.optString("cover_url", "")
                    val isWide = item.optString("variant", "") == "wide"
                    if (id.isNotEmpty() && url.isNotEmpty()) {
                        tasks.add(Triple(id, url, isWide))
                    }
                }
                val batchRes = storage.downloadCoversBatch(tasks) { done, total, awemeId, ok ->
                    val evt = JSONObject().apply {
                        put("completed", done)
                        put("total", total)
                        put("aweme_id", awemeId)
                        put("ok", ok)
                    }
                    emitToJs("cover-download-progress", evt.toString())
                }
                batchRes.toString()
            }

            "delete_video_cover" -> {
                val awemeId = args.optString("awemeId", "")
                storage.deleteVideoCover(awemeId)
                resolverManager.evictVideos(listOf(awemeId))
                "null"
            }

            "delete_videos_assets" -> {
                val arr = args.optJSONArray("awemeIds") ?: JSONArray()
                val ids = ArrayList<String>(arr.length())
                for (i in 0 until arr.length()) {
                    val id = arr.optString(i, "").trim()
                    if (id.isNotEmpty()) ids.add(id)
                }
                val removed = storage.deleteVideoCovers(ids)
                resolverManager.evictVideos(ids)
                removed.toString()
            }

            "resolve_video_media" -> {
                val awemeId = args.optString("awemeId", "")
                val forceRefresh = args.optBoolean("forceRefresh", false)
                resolverManager.resolveAndProxy(awemeId, forceRefresh).toString()
            }

            "prefetch_video_media" -> {
                val awemeId = args.optString("awemeId", "")
                resolverManager.prefetch(awemeId)
                "null"
            }

            "prefetch_video_batch" -> {
                val arr = args.optJSONArray("awemeIds") ?: JSONArray()
                val ids = ArrayList<String>(arr.length())
                for (i in 0 until arr.length()) {
                    val id = arr.optString(i, "").trim()
                    if (id.isNotEmpty()) ids.add(id)
                }
                resolverManager.prefetchBatch(ids)
                "null"
            }

            "get_cached_video_media" -> {
                val awemeId = args.optString("awemeId", "")
                resolverManager.getCachedProxied(awemeId)?.toString() ?: "null"
            }

            "start_media_warmup" -> {
                val arr = args.optJSONArray("awemeIds") ?: JSONArray()
                val ids = ArrayList<String>(arr.length())
                for (i in 0 until arr.length()) {
                    val id = arr.optString(i, "").trim()
                    if (id.isNotEmpty()) ids.add(id)
                }
                val targetCount = args.optInt("targetCount", 6)
                val bgLimit = args.optInt("bgLimit", 14)
                val forceRestart = args.optBoolean("forceRestartHarvest", false)
                resolverManager.startWarmup(ids, targetCount, bgLimit, forceRestart).toString()
            }

            "get_media_warmup_status" -> {
                resolverManager.getWarmupStatus().toString()
            }

            "set_keep_screen_on" -> {
                val keepOn = args.optBoolean("keepOn", false)
                runOnUiThread {
                    if (keepOn) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }
                "null"
            }

            "set_screen_orientation" -> {
                val mode = args.optString("orientation", "portrait")
                runOnUiThread {
                    applyOrientationAndSystemBars(mode)
                }
                "null"
            }

            "haptic_tick" -> {
                runOnUiThread {
                    window.decorView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                }
                "null"
            }

            "copy_text" -> {
                val text = args.optString("text", "")
                runOnUiThread {
                    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText("douyin_link", text))
                }
                "null"
            }

            "export_backup_json" -> {
                val filename = args.optString("filename", "douyin-private-backup.json")
                val content = args.optString("content", "{}")
                val location = storage.exportBackupJson(filename, content)
                JSONObject.quote(location)
            }

            else -> throw IllegalArgumentException("未知 Android 命令: $command")
        }
    }

    /** 将 Vite 打包产物 assets/www/ 干净映射到 https://appassets.androidplatform.net/ 根路径 */
    private class WwwAssetsPathHandler(private val context: Context) : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? {
            val clean = path.trimStart('/').ifEmpty { "index.html" }
            if (clean.contains("..")) return null
            val assetPath = "www/$clean"
            return try {
                val stream = context.assets.open(assetPath)
                WebResourceResponse(guessMime(clean), "UTF-8", stream)
            } catch (_: Exception) {
                // SPA 路由回退
                if (!clean.contains('.')) {
                    runCatching {
                        val stream = context.assets.open("www/index.html")
                        WebResourceResponse("text/html", "UTF-8", stream)
                    }.getOrNull()
                } else {
                    WebResourceResponse(
                        "text/plain",
                        "UTF-8",
                        404,
                        "Not Found",
                        emptyMap(),
                        ByteArrayInputStream(ByteArray(0))
                    )
                }
            }
        }

        private fun guessMime(name: String): String {
            val lower = name.lowercase()
            return when {
                lower.endsWith(".html") -> "text/html"
                lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
                lower.endsWith(".css") -> "text/css"
                lower.endsWith(".json") -> "application/json"
                lower.endsWith(".svg") -> "image/svg+xml"
                lower.endsWith(".png") -> "image/png"
                lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
                lower.endsWith(".webp") -> "image/webp"
                lower.endsWith(".ico") -> "image/x-icon"
                lower.endsWith(".woff2") -> "font/woff2"
                lower.endsWith(".woff") -> "font/woff"
                else -> "application/octet-stream"
            }
        }
    }

    companion object {
        private const val TAG = "DPF_MAIN"
        private const val APP_HOST = "appassets.androidplatform.net"
    }
}
