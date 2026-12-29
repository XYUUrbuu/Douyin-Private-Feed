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
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * 不可见静音后台流解析与预热调度器：
 * - 启动预热时先访问个人私密页一次性批量收割 20~60+ 条作品直链，再对缺失的首屏/邻近视频补齐单条解析；
 * - 拦截隐藏解析 WebView 中的视频/图片/字体子资源，大幅提速并避免抢占前景播放带宽；
 * - 解析命中后复用稳定 proxy key（v_{awemeId}）并异步预取首段 1.5 MB 到 LocalMediaProxy 的纯内存 LRU 池；
 * - 支持前景高优先级抢占：用户主动点开或切到未缓存视频时立刻让出后台解析锁，绝不排队卡死。
 */
class DouyinResolverManager(
    private val context: Context,
    private val hostContainer: ViewGroup,
    private val proxy: LocalMediaProxy,
    private val scope: CoroutineScope,
    private val onWarmupProgress: (JSONObject) -> Unit = {}
) {
    private data class CachedEntry(val raw: JSONObject, val timestampMs: Long)

    private val cache = ConcurrentHashMap<String, CachedEntry>()
    private val waiters = ConcurrentHashMap<String, CompletableDeferred<JSONObject>>()
    private val navMutex = Mutex()
    private val foregroundWaiting = AtomicInteger(0)
    private val activeBgWaiter = AtomicReference<CompletableDeferred<JSONObject>?>(null)

    private val queueLock = Any()
    private val rollingPrefetchIds = LinkedHashSet<String>()
    private var warmupTargetIds: List<String> = emptyList()
    private var warmupBgIds: List<String> = emptyList()
    private var warmupTargetSet: Set<String> = emptySet()
    private var warmupBgSet: Set<String> = emptySet()
    private val failedBgAt = ConcurrentHashMap<String, Long>()

    @Volatile
    private var warmupPhase: String = "idle"
    private val warmupRunning = AtomicBoolean(false)
    private var lastBatchHarvestMs: Long = 0L
    private val batchHarvestCount = AtomicInteger(0)
    private val lastEmitMs = AtomicLong(0L)
    private var bgWorkerJob: Job? = null

    private var resolverWebView: WebView? = null

    private val cacheTtlMs = 25L * 60L * 1000L
    private val harvestTtlMs = 12L * 60L * 1000L
    private val failedRetryCooldownMs = 45_000L

    private inner class ResolverNativeCallback {
        @JavascriptInterface
        fun onResolved(awemeId: String, payloadJson: String) {
            try {
                val obj = JSONObject(payloadJson)
                ingestResolvedObject(awemeId, obj)
            } catch (_: Exception) {
            }
        }

        @JavascriptInterface
        fun onBatchResolved(payloadArrayJson: String) {
            try {
                val arr = JSONArray(payloadArrayJson)
                var added = 0
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("aweme_id", "").trim()
                    if (ingestResolvedObject(id, obj)) {
                        added += 1
                    }
                }
                if (added > 0) {
                    batchHarvestCount.addAndGet(added)
                    emitProgress(force = false)
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun ingestResolvedObject(awemeId: String, obj: JSONObject): Boolean {
        val cleanId = awemeId.trim()
        val payloadId = obj.optString("aweme_id", "").trim()
        if (!isValidAwemeId(cleanId) || payloadId != cleanId) return false
        cache[cleanId] = CachedEntry(obj, System.currentTimeMillis())
        waiters.remove(cleanId)?.complete(obj)

        // 若命中当前预热/滑动窗口关注的作品，立刻注册稳定 key 并并行预取首段 RAM 缓冲
        val shouldWarmBuffer = synchronized(queueLock) {
            cleanId in rollingPrefetchIds || cleanId in warmupTargetSet || cleanId in warmupBgSet
        }
        if (shouldWarmBuffer) {
            triggerRamPrebuffer(cleanId, obj, invalidateBuffer = false)
        }
        return true
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebViewOnMain(): WebView {
        resolverWebView?.let { return it }

        val initScript = DouyinScripts.resolverInit(context)
        val heyboxInitScript = DouyinScripts.heyboxResolverInit(context)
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
            WebViewCompat.addDocumentStartJavaScript(
                wv,
                heyboxInitScript,
                setOf("https://*.xiaoheihe.cn", "https://xiaoheihe.cn")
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
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url?.toString() ?: return null
                if (request.isForMainFrame) return null
                if (shouldBlockSubresource(url)) {
                    return WebResourceResponse(
                        "text/plain",
                        "UTF-8",
                        ByteArrayInputStream(ByteArray(0))
                    )
                }
                return null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val scheme = request?.url?.scheme?.lowercase() ?: return false
                return scheme != "http" && scheme != "https"
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                val u = url.orEmpty().lowercase()
                if (u.contains("xiaoheihe.cn")) {
                    view?.evaluateJavascript(heyboxInitScript, null)
                } else {
                    view?.evaluateJavascript(initScript, null)
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                val u = url.orEmpty().lowercase()
                if (u.contains("xiaoheihe.cn")) {
                    view?.evaluateJavascript(heyboxInitScript, null)
                } else {
                    view?.evaluateJavascript(initScript, null)
                }
            }
        }

        hostContainer.addView(wv)
        resolverWebView = wv
        return wv
    }

    /** 后台隐藏解析页仅需 HTML/JS 与 API 响应（保留 .m3u8 供小黑盒解析），屏蔽大体积音视频分片/图片/字体子资源 */
    private fun shouldBlockSubresource(url: String): Boolean {
        val low = url.lowercase()
        val path = low.substringBefore('?')
        if (path.endsWith(".m3u8")) return false
        if (low.contains("douyinvod.com") ||
            low.contains("bytevcloudcdn.com") ||
            low.contains("zjcdn.com") ||
            low.contains("toutiaovod.com") ||
            low.contains("douyinpic.com") ||
            low.contains("video-web-cn.douyin.com") ||
            low.contains("/aweme/v1/play")
        ) {
            return true
        }
        return path.endsWith(".mp4") ||
            path.endsWith(".m4s") ||
            path.endsWith(".m4a") ||
            path.endsWith(".mp3") ||
            path.endsWith(".webm") ||
            path.endsWith(".flv") ||
            path.endsWith(".ts") ||
            path.endsWith(".jpg") ||
            path.endsWith(".jpeg") ||
            path.endsWith(".png") ||
            path.endsWith(".webp") ||
            path.endsWith(".heic") ||
            path.endsWith(".gif") ||
            path.endsWith(".svg") ||
            path.endsWith(".ico") ||
            path.endsWith(".woff") ||
            path.endsWith(".woff2") ||
            path.endsWith(".ttf") ||
            path.endsWith(".otf")
    }

    private fun pullResolvedFromJs(wv: WebView, awemeId: String) {
        val js = "(function(){try{var d=window.__DPF_GET_RESOLVED__&&window.__DPF_GET_RESOLVED__('$awemeId');return d?JSON.stringify(d):'null';}catch(e){return 'null';}})()"
        wv.evaluateJavascript(js) { raw ->
            val obj = parseEvalJsonObject(raw) ?: return@evaluateJavascript
            ingestResolvedObject(awemeId, obj)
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

    private fun getFreshCachedRaw(cleanId: String): JSONObject? {
        val entry = cache[cleanId] ?: return null
        if (System.currentTimeMillis() - entry.timestampMs >= cacheTtlMs) {
            cache.remove(cleanId, entry)
            return null
        }
        return entry.raw
    }

    private fun videoProxyKey(cleanId: String): String = "v_$cleanId"

    private fun isItemReadyInMemory(cleanId: String): Boolean {
        val raw = getFreshCachedRaw(cleanId) ?: return false
        val mediaType = raw.optString("media_type", "video")
        if (mediaType == "images") return true
        val firstVideoUrl = jsonArrayToStrings(raw.optJSONArray("video_urls")).firstOrNull().orEmpty()
        if (LocalMediaProxy.isHlsManifest(firstVideoUrl, "", "")) return true
        return proxy.isBuffered(videoProxyKey(cleanId))
    }

    private fun registerAndGetVideoKey(
        cleanId: String,
        raw: JSONObject,
        invalidateBuffer: Boolean
    ): String? {
        val videoUrls = jsonArrayToStrings(raw.optJSONArray("video_urls"))
        if (videoUrls.isEmpty()) return null
        val key = videoProxyKey(cleanId)
        val hb = isHeyboxId(cleanId)
        val isHls = LocalMediaProxy.isHlsManifest(videoUrls.first(), "", "")
        val cookieHeader = if (hb) proxy.collectHeyboxCookieHeader() else proxy.collectDouyinCookieHeader()
        val referer = if (hb) LocalMediaProxy.DEFAULT_HEYBOX_REFERER else LocalMediaProxy.DEFAULT_DOUYIN_REFERER
        val domains = if (hb) LocalMediaProxy.DEFAULT_HEYBOX_COOKIE_DOMAINS else LocalMediaProxy.DEFAULT_DOUYIN_COOKIE_DOMAINS
        val mime = if (isHls) "application/vnd.apple.mpegurl" else "video/mp4"
        proxy.registerForKey(key, videoUrls, mime, cookieHeader, invalidateBuffer, referer, domains)
        return key
    }

    private fun triggerRamPrebuffer(cleanId: String, raw: JSONObject, invalidateBuffer: Boolean) {
        if (raw.optString("media_type", "video") != "video") {
            emitProgress(force = false)
            return
        }
        val key = registerAndGetVideoKey(cleanId, raw, invalidateBuffer) ?: return
        val firstVideoUrl = jsonArrayToStrings(raw.optJSONArray("video_urls")).firstOrNull().orEmpty()
        if (LocalMediaProxy.isHlsManifest(firstVideoUrl, "", "") || proxy.isBuffered(key)) {
            emitProgress(force = false)
            return
        }
        proxy.warmStreamAsync(key) {
            emitProgress(force = false)
        }
    }

    private suspend fun resolveRaw(
        cleanId: String,
        forceRefresh: Boolean,
        isBackground: Boolean,
        timeoutMs: Long
    ): JSONObject? {
        if (!forceRefresh) {
            getFreshCachedRaw(cleanId)?.let { return it }
        }
        if (isBackground && foregroundWaiting.get() > 0) return null

        return navMutex.withLock {
            if (!forceRefresh) {
                getFreshCachedRaw(cleanId)?.let { return@withLock it }
            }
            if (isBackground && foregroundWaiting.get() > 0) return@withLock null

            val deferred = CompletableDeferred<JSONObject>()
            waiters[cleanId] = deferred
            if (isBackground) {
                activeBgWaiter.set(deferred)
            }

            try {
                withContext(Dispatchers.Main) {
                    val wv = ensureWebViewOnMain()
                    wv.stopLoading()
                    if (forceRefresh) {
                        cache.remove(cleanId)
                        proxy.evictKey(videoProxyKey(cleanId))
                        wv.evaluateJavascript(
                            "try{if(window.__DPF_RESOLVED_MAP__)delete window.__DPF_RESOLVED_MAP__['$cleanId'];}catch(_){}",
                            null
                        )
                    }
                    val targetUrl = if (isHeyboxId(cleanId)) {
                        "https://www.xiaoheihe.cn/app/bbs/link/${cleanId.removePrefix("heybox_")}"
                    } else {
                        "https://www.douyin.com/video/$cleanId"
                    }
                    wv.loadUrl(targetUrl)
                }

                val deadline = System.currentTimeMillis() + timeoutMs
                var found: JSONObject? = null
                while (System.currentTimeMillis() < deadline) {
                    if (isBackground && foregroundWaiting.get() > 0) {
                        break
                    }
                    val remaining = (deadline - System.currentTimeMillis()).coerceAtLeast(80L)
                    val step = remaining.coerceAtMost(360L)
                    val got = withTimeoutOrNull(step) { deferred.await() }
                    if (got != null) {
                        found = got
                        break
                    }
                    if (deferred.isCancelled) break
                    if (isBackground && foregroundWaiting.get() > 0) break
                    withContext(Dispatchers.Main) {
                        resolverWebView?.let { pullResolvedFromJs(it, cleanId) }
                    }
                    if (deferred.isCompleted && !deferred.isCancelled) {
                        found = runCatching { deferred.await() }.getOrNull()
                        if (found != null) break
                    }
                    delay(50)
                }

                if (found != null) {
                    cache[cleanId] = CachedEntry(found, System.currentTimeMillis())
                }
                found
            } finally {
                waiters.remove(cleanId, deferred)
                if (isBackground) {
                    activeBgWaiter.compareAndSet(deferred, null)
                }
            }
        }
    }

    /** 静默加载个人私密页，尝试 1~2 次翻页一次性批量获取 20~60 条抖音作品直链 */
    private suspend fun harvestPrivatePageBatchIfNeeded() {
        if (!proxy.hasLikelyDouyinLogin()) return
        val now = System.currentTimeMillis()
        if (now - lastBatchHarvestMs < harvestTtlMs) return
        val targets = synchronized(queueLock) { warmupTargetIds.filterNot { isHeyboxId(it) } }
        if (targets.isEmpty() || targets.all { getFreshCachedRaw(it) != null }) {
            lastBatchHarvestMs = now
            return
        }
        if (foregroundWaiting.get() > 0) return

        warmupPhase = "harvest"
        emitProgress(force = true)

        navMutex.withLock {
            if (foregroundWaiting.get() > 0) return@withLock
            if (System.currentTimeMillis() - lastBatchHarvestMs < harvestTtlMs) return@withLock
            val beforeCount = batchHarvestCount.get()

            withContext(Dispatchers.Main) {
                val wv = ensureWebViewOnMain()
                wv.stopLoading()
                wv.loadUrl("https://www.douyin.com/user/self?showTab=private")
            }

            // 等待私密列表首屏响应并在未凑齐目标时轻滚一屏；若用户前景点播立即让出
            val startMs = System.currentTimeMillis()
            var clickedTab = false
            var scrolledStep = 0
            while (System.currentTimeMillis() - startMs < 5_200L) {
                if (foregroundWaiting.get() > 0) return@withLock
                val elapsed = System.currentTimeMillis() - startMs
                val allTargetsCached = synchronized(queueLock) {
                    warmupTargetIds.isNotEmpty() && warmupTargetIds.all { getFreshCachedRaw(it) != null }
                }
                val harvestedNow = batchHarvestCount.get() - beforeCount
                if (allTargetsCached && harvestedNow >= 12) {
                    break
                }
                if (!clickedTab && elapsed >= 1_500L && harvestedNow == 0) {
                    clickedTab = true
                    withContext(Dispatchers.Main) {
                        resolverWebView?.evaluateJavascript(
                            "window.__DPF_ENSURE_PRIVATE_TAB_AND_SCROLL__&&window.__DPF_ENSURE_PRIVATE_TAB_AND_SCROLL__(0);",
                            null
                        )
                    }
                } else if (scrolledStep == 0 && elapsed >= 2_600L && harvestedNow > 0 && !allTargetsCached) {
                    scrolledStep = 1
                    withContext(Dispatchers.Main) {
                        resolverWebView?.evaluateJavascript(
                            "window.__DPF_ENSURE_PRIVATE_TAB_AND_SCROLL__&&window.__DPF_ENSURE_PRIVATE_TAB_AND_SCROLL__(1);",
                            null
                        )
                    }
                } else if (scrolledStep == 1 && elapsed >= 3_900L && harvestedNow > 0 && !allTargetsCached) {
                    scrolledStep = 2
                    withContext(Dispatchers.Main) {
                        resolverWebView?.evaluateJavascript(
                            "window.__DPF_ENSURE_PRIVATE_TAB_AND_SCROLL__&&window.__DPF_ENSURE_PRIVATE_TAB_AND_SCROLL__(2);",
                            null
                        )
                    }
                }
                delay(220)
            }
            lastBatchHarvestMs = System.currentTimeMillis()
        }
    }

    /** 前景高优先级解析：命中缓存毫秒返回；未命中立即抢占后台预热并优先解析 */
    suspend fun resolveAndProxy(awemeId: String, forceRefresh: Boolean): JSONObject {
        val cleanId = awemeId.trim()
        require(isValidAwemeId(cleanId)) { "无效的作品 ID: $awemeId" }

        if (!forceRefresh) {
            getFreshCachedRaw(cleanId)?.let { cached ->
                return wrapWithProxy(cleanId, cached, invalidateBuffer = false)
            }
        }

        foregroundWaiting.incrementAndGet()
        activeBgWaiter.getAndSet(null)?.cancel()
        val raw = try {
            resolveRaw(cleanId, forceRefresh = forceRefresh, isBackground = false, timeoutMs = 14_000L)
        } finally {
            foregroundWaiting.decrementAndGet()
        }

        val resolved = raw
            ?: throw IllegalStateException(
                if (isHeyboxId(cleanId)) {
                    "未能解析到该小黑盒作品的视频流（请先在「账号 → 小黑盒」登录后重试，或在「更多」中用内置浏览器打开查看）"
                } else {
                    "未能解析到该私密作品的视频流（请先在「账号 → 抖音」登录账号后重试，或在「更多」中用内置浏览器打开查看）"
                }
            )
        return wrapWithProxy(cleanId, resolved, invalidateBuffer = forceRefresh)
    }

    /** 返回已就绪（或已解析）的代理信息，不触发网络跳转，供前端同步预挂下一条 <video> 使用 */
    fun getCachedProxied(awemeId: String): JSONObject? {
        val cleanId = awemeId.trim()
        if (!isValidAwemeId(cleanId)) return null
        val raw = getFreshCachedRaw(cleanId) ?: return null
        return wrapWithProxy(cleanId, raw, invalidateBuffer = false)
    }

    /** 启动预热入口：未登录时立刻跳过；已登录时先批量收割私密页直链再补齐前排首段 RAM 缓冲 */
    fun startWarmup(
        awemeIds: List<String>,
        targetCount: Int = 6,
        bgLimit: Int = 14,
        forceRestartHarvest: Boolean = false
    ): JSONObject {
        val cleaned = awemeIds.asSequence()
            .map { it.trim() }
            .filter { isValidAwemeId(it) }
            .distinct()
            .toList()

        if (cleaned.isEmpty()) {
            warmupPhase = "skipped"
            warmupRunning.set(false)
            return buildStatusJson(started = false, reason = "empty_library")
        }

        val dyLoggedIn = proxy.hasLikelyDouyinLogin()
        val hbLoggedIn = proxy.hasLikelyHeyboxLogin()
        if (!dyLoggedIn && !hbLoggedIn) {
            warmupPhase = "skipped"
            warmupRunning.set(false)
            return buildStatusJson(started = false, reason = "not_logged_in")
        }

        val eligible = cleaned.filter { id -> if (isHeyboxId(id)) hbLoggedIn else dyLoggedIn }
        if (eligible.isEmpty()) {
            warmupPhase = "skipped"
            warmupRunning.set(false)
            return buildStatusJson(started = false, reason = "not_logged_in")
        }

        val safeTarget = targetCount.coerceIn(1, eligible.size.coerceAtMost(10))
        val safeBg = bgLimit.coerceIn(safeTarget, eligible.size.coerceAtMost(24))
        synchronized(queueLock) {
            warmupTargetIds = eligible.take(safeTarget)
            warmupBgIds = eligible.take(safeBg)
            warmupTargetSet = warmupTargetIds.toSet()
            warmupBgSet = warmupBgIds.toSet()
        }
        if (forceRestartHarvest) {
            lastBatchHarvestMs = 0L
            failedBgAt.clear()
        }

        // 先对已经在内存中的直链立刻发起并行首段 1.5 MB 缓冲
        for (id in warmupBgIds) {
            getFreshCachedRaw(id)?.let { raw ->
                triggerRamPrebuffer(id, raw, invalidateBuffer = false)
            }
        }

        ensureBgWorkerRunning()
        emitProgress(force = true)
        return buildStatusJson(started = true, reason = null)
    }

    /** 更新滑动窗口优先预取队列（例如播放页 [+1, +2, +3, -1] 或画廊当前分类前排） */
    fun prefetchBatch(awemeIds: List<String>) {
        val dyLoggedIn = proxy.hasLikelyDouyinLogin()
        val hbLoggedIn = proxy.hasLikelyHeyboxLogin()
        if (!dyLoggedIn && !hbLoggedIn) return
        val cleaned = awemeIds.asSequence()
            .map { it.trim() }
            .filter { isValidAwemeId(it) && (if (isHeyboxId(it)) hbLoggedIn else dyLoggedIn) }
            .distinct()
            .take(8)
            .toList()
        if (cleaned.isEmpty()) return

        synchronized(queueLock) {
            rollingPrefetchIds.clear()
            rollingPrefetchIds.addAll(cleaned)
        }
        for (id in cleaned) {
            getFreshCachedRaw(id)?.let { raw ->
                triggerRamPrebuffer(id, raw, invalidateBuffer = false)
            }
        }
        ensureBgWorkerRunning()
    }

    suspend fun prefetch(awemeId: String) {
        prefetchBatch(listOf(awemeId))
    }

    fun getWarmupStatus(): JSONObject = buildStatusJson(started = warmupRunning.get(), reason = null)

    private fun ensureBgWorkerRunning() {
        val existing = bgWorkerJob
        if (existing != null && existing.isActive) return
        warmupRunning.set(true)
        bgWorkerJob = scope.launch(Dispatchers.IO) {
            try {
                runBackgroundLoop()
            } finally {
                warmupRunning.set(false)
                if (warmupPhase != "skipped") {
                    warmupPhase = "done"
                }
                emitProgress(force = true)
            }
        }
    }

    private suspend fun runBackgroundLoop() {
        while (scope.isActive) {
            if (!proxy.hasLikelyDouyinLogin() && !proxy.hasLikelyHeyboxLogin()) return
            while (foregroundWaiting.get() > 0 && scope.isActive) {
                delay(150)
            }

            // 第一步：首次预热先一次性批量收割私密页列表直链
            val hasTargets = synchronized(queueLock) { warmupTargetIds.isNotEmpty() }
            if (hasTargets && System.currentTimeMillis() - lastBatchHarvestMs >= harvestTtlMs) {
                harvestPrivatePageBatchIfNeeded()
                val snapshot = synchronized(queueLock) {
                    (rollingPrefetchIds.toList() + warmupBgIds).distinct()
                }
                for (id in snapshot) {
                    getFreshCachedRaw(id)?.let { raw ->
                        triggerRamPrebuffer(id, raw, invalidateBuffer = false)
                    }
                }
                emitProgress(force = true)
            }

            // 第二步：挑选下一个尚未解析的高优先级作品（滑动窗口 > 首屏目标 > 后续预热）
            val nextToResolve = pickNextUnresolvedId()
            if (nextToResolve != null) {
                if (foregroundWaiting.get() > 0) continue
                warmupPhase = "resolving"
                emitProgress(force = false)
                val resolved = resolveRaw(
                    cleanId = nextToResolve,
                    forceRefresh = false,
                    isBackground = true,
                    timeoutMs = 8_500L
                )
                if (resolved != null) {
                    failedBgAt.remove(nextToResolve)
                    triggerRamPrebuffer(nextToResolve, resolved, invalidateBuffer = false)
                } else if (foregroundWaiting.get() == 0) {
                    failedBgAt[nextToResolve] = System.currentTimeMillis()
                }
                emitProgress(force = true)
                continue
            }

            // 第三步：所有目标直链都已解析，确保它们都触发首段 RAM 缓冲并短等前排缓冲完成
            val targets = synchronized(queueLock) { warmupTargetIds }
            val bgAll = synchronized(queueLock) { (rollingPrefetchIds.toList() + warmupBgIds).distinct() }
            for (id in bgAll) {
                getFreshCachedRaw(id)?.let { raw ->
                    triggerRamPrebuffer(id, raw, invalidateBuffer = false)
                }
            }

            val pendingBufferTargets = targets.filter { id ->
                getFreshCachedRaw(id) != null && !isItemReadyInMemory(id)
            }
            if (pendingBufferTargets.isNotEmpty()) {
                warmupPhase = "buffering"
                emitProgress(force = true)
                val waitStart = System.currentTimeMillis()
                while (System.currentTimeMillis() - waitStart < 6_000L && scope.isActive) {
                    if (pickNextUnresolvedId() != null) break
                    val stillWaiting = synchronized(queueLock) { warmupTargetIds }.any { id ->
                        getFreshCachedRaw(id) != null && !isItemReadyInMemory(id)
                    }
                    if (!stillWaiting) break
                    delay(200)
                }
                if (pickNextUnresolvedId() != null) continue
            }

            break
        }
    }

    private fun pickNextUnresolvedId(): String? {
        val now = System.currentTimeMillis()
        val ordered = synchronized(queueLock) {
            val merged = LinkedHashSet<String>()
            merged.addAll(rollingPrefetchIds)
            merged.addAll(warmupTargetIds)
            merged.addAll(warmupBgIds)
            merged.toList()
        }
        for (id in ordered) {
            if (getFreshCachedRaw(id) != null) continue
            val lastFail = failedBgAt[id]
            if (lastFail != null && now - lastFail < failedRetryCooldownMs) continue
            return id
        }
        return null
    }

    private fun buildStatusJson(started: Boolean, reason: String?): JSONObject {
        val targets = synchronized(queueLock) { warmupTargetIds }
        val ready = targets.count { isItemReadyInMemory(it) }
        val now = System.currentTimeMillis()
        val resolvedCount = cache.values.count { now - it.timestampMs < cacheTtlMs }
        val bufferedCount = proxy.cachedCount()
        val cacheMb = ((proxy.cachedBytes() * 10.0) / (1024.0 * 1024.0)).toInt() / 10.0
        return JSONObject().apply {
            put("started", started)
            if (reason != null) put("reason", reason) else put("reason", JSONObject.NULL)
            put("running", warmupRunning.get())
            put("phase", warmupPhase)
            put("ready", ready)
            put("target", targets.size)
            put("resolvedCount", resolvedCount)
            put("bufferedCount", bufferedCount)
            put("cacheMb", cacheMb)
        }
    }

    private fun emitProgress(force: Boolean) {
        val now = System.currentTimeMillis()
        if (!force) {
            val prev = lastEmitMs.get()
            if (now - prev < 180L) return
            if (!lastEmitMs.compareAndSet(prev, now)) return
        } else {
            lastEmitMs.set(now)
        }
        runCatching { onWarmupProgress(buildStatusJson(started = true, reason = null)) }
    }

    private fun wrapWithProxy(
        cleanId: String,
        raw: JSONObject,
        invalidateBuffer: Boolean
    ): JSONObject {
        val hb = isHeyboxId(cleanId)
        val cookieHeader = if (hb) proxy.collectHeyboxCookieHeader() else proxy.collectDouyinCookieHeader()
        val referer = if (hb) LocalMediaProxy.DEFAULT_HEYBOX_REFERER else LocalMediaProxy.DEFAULT_DOUYIN_REFERER
        val domains = if (hb) LocalMediaProxy.DEFAULT_HEYBOX_COOKIE_DOMAINS else LocalMediaProxy.DEFAULT_DOUYIN_COOKIE_DOMAINS

        val videoUrls = jsonArrayToStrings(raw.optJSONArray("video_urls"))
        val imageUrls = jsonArrayToStrings(raw.optJSONArray("image_urls"))
        val audioUrls = jsonArrayToStrings(raw.optJSONArray("audio_urls"))

        val isHls = videoUrls.firstOrNull()?.let { LocalMediaProxy.isHlsManifest(it, "", "") } == true
        val streamUrl = if (videoUrls.isNotEmpty()) {
            val mime = if (isHls) "application/vnd.apple.mpegurl" else "video/mp4"
            proxy.registerForKey(videoProxyKey(cleanId), videoUrls, mime, cookieHeader, invalidateBuffer, referer, domains)
        } else null

        val proxiedImages = JSONArray()
        imageUrls.forEachIndexed { idx, u ->
            proxiedImages.put(
                proxy.registerForKey("i_${cleanId}_$idx", listOf(u), "image/jpeg", cookieHeader, invalidateBuffer, referer, domains)
            )
        }

        val audioUrl = if (audioUrls.isNotEmpty()) {
            proxy.registerForKey("a_$cleanId", audioUrls, "audio/mpeg", cookieHeader, invalidateBuffer, referer, domains)
        } else null

        return JSONObject().apply {
            put("aweme_id", raw.optString("aweme_id", cleanId))
            put("media_type", raw.optString("media_type", "video"))
            if (streamUrl != null) {
                put("stream_url", streamUrl)
                put("stream_format", if (isHls) "hls" else "mp4")
            } else {
                put("stream_url", JSONObject.NULL)
                put("stream_format", JSONObject.NULL)
            }
            put("image_urls", proxiedImages)
            if (audioUrl != null) put("audio_url", audioUrl) else put("audio_url", JSONObject.NULL)
            put("width", raw.optInt("width", 0))
            put("height", raw.optInt("height", 0))
            put("duration_ms", raw.optLong("duration_ms", 0L))
            put("title", raw.optString("title", ""))
            val cover = raw.optString("cover_url", "")
            if (cover.isNotEmpty()) put("cover_url", cover) else put("cover_url", JSONObject.NULL)
            val coverWide = raw.optString("cover_wide_url", "")
            if (coverWide.isNotEmpty()) put("cover_wide_url", coverWide) else put("cover_wide_url", JSONObject.NULL)
        }
    }

    private fun isHeyboxId(id: String): Boolean = id.startsWith("heybox_")

    private fun isValidAwemeId(id: String): Boolean {
        if (id.startsWith("heybox_")) {
            val tail = id.removePrefix("heybox_")
            return tail.length in 4..32 && tail.all { it in '0'..'9' || it in 'a'..'z' || it in 'A'..'Z' }
        }
        return id.length in 15..22 && id.all { it in '0'..'9' }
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

    fun evictVideos(awemeIds: Collection<String>) {
        val cleaned = awemeIds.asSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .toList()
        if (cleaned.isEmpty()) return
        val idSet = cleaned.toSet()

        for (id in cleaned) {
            cache.remove(id)
            failedBgAt.remove(id)
            waiters.remove(id)?.cancel()
        }
        synchronized(queueLock) {
            rollingPrefetchIds.removeAll(idSet)
            warmupTargetIds = warmupTargetIds.filterNot { it in idSet }
            warmupBgIds = warmupBgIds.filterNot { it in idSet }
            warmupTargetSet = warmupTargetIds.toSet()
            warmupBgSet = warmupBgIds.toSet()
        }
        proxy.evictAwemeIds(cleaned)

        val idsJson = JSONArray(cleaned).toString()
        scope.launch(Dispatchers.Main) {
            resolverWebView?.evaluateJavascript(
                "try{if(window.__DPF_RESOLVED_MAP__){for(const id of $idsJson){delete window.__DPF_RESOLVED_MAP__[id];}}}catch(_){}",
                null
            )
        }
    }

    fun destroy() {
        bgWorkerJob?.cancel()
        bgWorkerJob = null
        activeBgWaiter.getAndSet(null)?.cancel()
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
