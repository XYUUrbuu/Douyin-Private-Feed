package com.xyuurbuu.douyinprivatefeed

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * 不可见静音后台流解析器：
 * 复用应用持久化的 Android CookieManager 登录态，静默加载抖音作品页并在文档起始阶段
 * 注入解析脚本提取真实 MP4/图文直链，再经 LocalMediaProxy 零落盘 Range 代理返回原生 <video> 可播地址。
 */
class DouyinResolverManager(
    private val context: Context,
    private val hostContainer: ViewGroup,
    private val proxy: LocalMediaProxy
) {
    private data class CachedEntry(val raw: JSONObject, val timestampMs: Long)

    private val cache = ConcurrentHashMap<String, CachedEntry>()
    private val waiters = ConcurrentHashMap<String, CompletableDeferred<JSONObject>>()
    private val navMutex = Mutex()

    private var resolverWebView: WebView? = null

    private val cacheTtlMs = 25L * 60L * 1000L

    private inner class ResolverNativeCallback {
        @JavascriptInterface
        fun onResolved(awemeId: String, payloadJson: String) {
            try {
                val obj = JSONObject(payloadJson)
                val payloadId = obj.optString("aweme_id", "").trim()
                if (payloadId.isEmpty() || payloadId != awemeId) return
                cache[awemeId] = CachedEntry(obj, System.currentTimeMillis())
                waiters.remove(awemeId)?.complete(obj)
            } catch (_: Exception) {
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebViewOnMain(): WebView {
        resolverWebView?.let { return it }

        val initScript = DouyinScripts.resolverInit(context)
        val wv = WebView(context).apply {
            visibility = View.INVISIBLE
            layoutParams = ViewGroup.LayoutParams(1, 1)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = true
                userAgentString = DouyinScripts.DOUYIN_DESKTOP_UA
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                loadsImagesAutomatically = false
                blockNetworkImage = true
                cacheMode = WebSettings.LOAD_DEFAULT
            }
            addJavascriptInterface(ResolverNativeCallback(), "__DPF_RESOLVER_NATIVE__")
        }

        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(wv, true)

        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(
                wv,
                initScript,
                setOf("https://*.douyin.com", "https://douyin.com")
            )
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView?, title: String?) {
                if (title != null && title.startsWith("__DPF_RES__:")) {
                    val id = title.removePrefix("__DPF_RES__:").substringBefore(':')
                    if (id.isNotEmpty() && waiters.containsKey(id)) {
                        pullResolvedFromJs(wv, id)
                    }
                }
            }
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val scheme = request?.url?.scheme?.lowercase() ?: return false
                return scheme != "http" && scheme != "https"
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                view?.evaluateJavascript(initScript, null)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                view?.evaluateJavascript(initScript, null)
            }
        }

        hostContainer.addView(wv)
        resolverWebView = wv
        return wv
    }

    private fun pullResolvedFromJs(wv: WebView, awemeId: String) {
        val js = "(function(){try{var d=window.__DPF_GET_RESOLVED__&&window.__DPF_GET_RESOLVED__('$awemeId');return d?JSON.stringify(d):'null';}catch(e){return 'null';}})()"
        wv.evaluateJavascript(js) { raw ->
            val obj = parseEvalJsonObject(raw) ?: return@evaluateJavascript
            if (obj.optString("aweme_id", "").trim() != awemeId) return@evaluateJavascript
            cache[awemeId] = CachedEntry(obj, System.currentTimeMillis())
            waiters.remove(awemeId)?.complete(obj)
        }
    }

    private fun parseEvalJsonObject(raw: String?): JSONObject? {
        if (raw.isNullOrBlank() || raw == "null") return null
        return try {
            val unwrapped = if (raw.startsWith("\"")) {
                JSONArray("[$raw]").getString(0)
            } else {
                raw
            }
            if (unwrapped.isBlank() || unwrapped == "null") null else JSONObject(unwrapped)
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun resolveRaw(cleanId: String, forceRefresh: Boolean): JSONObject {
        if (!forceRefresh) {
            cache[cleanId]?.let { entry ->
                if (System.currentTimeMillis() - entry.timestampMs < cacheTtlMs) {
                    return entry.raw
                }
            }
        }

        return navMutex.withLock {
            if (!forceRefresh) {
                cache[cleanId]?.let { entry ->
                    if (System.currentTimeMillis() - entry.timestampMs < cacheTtlMs) {
                        return@withLock entry.raw
                    }
                }
            }

            val deferred = CompletableDeferred<JSONObject>()
            waiters[cleanId] = deferred

            withContext(Dispatchers.Main) {
                val wv = ensureWebViewOnMain()
                wv.stopLoading()
                if (forceRefresh) {
                    cache.remove(cleanId)
                    wv.evaluateJavascript(
                        "try{if(window.__DPF_RESOLVED_MAP__)delete window.__DPF_RESOLVED_MAP__['$cleanId'];}catch(_){}",
                        null
                    )
                }
                wv.loadUrl("https://www.douyin.com/video/$cleanId")
            }

            // 等待原生回调或轮询兜底（总超时 14 秒）
            val deadline = System.currentTimeMillis() + 14_000L
            var found: JSONObject? = null
            while (System.currentTimeMillis() < deadline) {
                val remaining = (deadline - System.currentTimeMillis()).coerceAtLeast(100L)
                val step = remaining.coerceAtMost(500L)
                val got = withTimeoutOrNull(step) { deferred.await() }
                if (got != null) {
                    found = got
                    break
                }
                withContext(Dispatchers.Main) {
                    resolverWebView?.let { pullResolvedFromJs(it, cleanId) }
                }
                if (deferred.isCompleted) {
                    found = deferred.await()
                    break
                }
                delay(60)
            }

            waiters.remove(cleanId)
            val resolved = found
                ?: throw IllegalStateException("未能解析到该私密作品的视频流（请先点「登录抖音」登录账号后重试，或在「更多」中打开内置浏览器查看）")

            cache[cleanId] = CachedEntry(resolved, System.currentTimeMillis())
            resolved
        }
    }

    suspend fun resolveAndProxy(awemeId: String, forceRefresh: Boolean): JSONObject {
        val cleanId = awemeId.trim()
        require(cleanId.isNotEmpty() && cleanId.all { it in '0'..'9' }) {
            "无效的作品 ID: $awemeId"
        }
        val raw = resolveRaw(cleanId, forceRefresh)
        return wrapWithProxy(raw)
    }

    suspend fun prefetch(awemeId: String) {
        val cleanId = awemeId.trim()
        if (cleanId.isEmpty() || !cleanId.all { it in '0'..'9' }) return
        runCatching { resolveRaw(cleanId, forceRefresh = false) }
    }

    private fun wrapWithProxy(raw: JSONObject): JSONObject {
        val cookieHeader = proxy.collectDouyinCookieHeader()

        val videoUrls = jsonArrayToStrings(raw.optJSONArray("video_urls"))
        val imageUrls = jsonArrayToStrings(raw.optJSONArray("image_urls"))
        val audioUrls = jsonArrayToStrings(raw.optJSONArray("audio_urls"))

        val streamUrl = if (videoUrls.isNotEmpty()) {
            proxy.register(videoUrls, "video/mp4", cookieHeader)
        } else null

        val proxiedImages = JSONArray()
        for (u in imageUrls) {
            proxiedImages.put(proxy.register(listOf(u), "image/jpeg", cookieHeader))
        }

        val audioUrl = if (audioUrls.isNotEmpty()) {
            proxy.register(audioUrls, "audio/mpeg", cookieHeader)
        } else null

        return JSONObject().apply {
            put("aweme_id", raw.optString("aweme_id", ""))
            put("media_type", raw.optString("media_type", "video"))
            if (streamUrl != null) put("stream_url", streamUrl) else put("stream_url", JSONObject.NULL)
            put("image_urls", proxiedImages)
            if (audioUrl != null) put("audio_url", audioUrl) else put("audio_url", JSONObject.NULL)
            put("width", raw.optInt("width", 0))
            put("height", raw.optInt("height", 0))
            put("duration_ms", raw.optLong("duration_ms", 0L))
            put("title", raw.optString("title", ""))
            val cover = raw.optString("cover_url", "")
            if (cover.isNotEmpty()) put("cover_url", cover) else put("cover_url", JSONObject.NULL)
        }
    }

    private fun jsonArrayToStrings(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val list = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) {
            val s = arr.optString(i, "").trim()
            if (s.startsWith("http://") || s.startsWith("https://")) {
                list.add(s)
            }
        }
        return list
    }

    fun destroy() {
        waiters.values.forEach { it.cancel() }
        waiters.clear()
        resolverWebView?.let { wv ->
            wv.stopLoading()
            hostContainer.removeView(wv)
            wv.destroy()
        }
        resolverWebView = null
    }
}
