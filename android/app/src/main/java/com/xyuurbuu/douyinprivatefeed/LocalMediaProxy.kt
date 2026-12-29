package com.xyuurbuu.douyinprivatefeed

import android.util.Log
import android.webkit.CookieManager
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * 零落盘本地 HTTP/1.1 Range 流式代理与本地封面缩略图服务。
 * - 视频/音频/图文流完全在内存中转发与预热，绝不写入任何本地视频文件；
 * - 内置有界 LRU 首段内存缓冲池（默认单条首段 1.5 MB、总上限按堆内存自适应 16~36 MB），
 *   命中时毫秒级吐出首段并在同一条 HTTP 连接上无缝拼接后续上游 Range 流，实现上下刷秒开；
 * - 针对 moov 原子位于文件尾部的 MP4，自动补充预取尾部 256 KB 元数据；
 * - 同步读取 Android CookieManager 中持久化的抖音登录态 Cookie，并优先复用已验证可用的 CDN 节点。
 */
class LocalMediaProxy(
    private val coversDir: File,
    private val maxCacheBytes: Long = defaultCacheBudgetBytes(),
    private val headPrefetchBytes: Int = DEFAULT_HEAD_PREFETCH_BYTES,
    private val tailMoovBytes: Int = DEFAULT_TAIL_MOOV_BYTES
) {

    private data class ProxyEntry(
        val urls: List<String>,
        val defaultMime: String,
        val cookieHeader: String?,
        val referer: String = DEFAULT_DOUYIN_REFERER,
        val cookieDomains: List<String> = DEFAULT_DOUYIN_COOKIE_DOMAINS,
        @Volatile var preferredUrl: String? = null
    )

    private data class PrefetchBuffer(
        val headBytes: ByteArray,
        val tailStart: Long,
        val tailBytes: ByteArray?,
        val totalLength: Long,
        val contentType: String,
        val preferredUrl: String,
        val timestampMs: Long
    ) {
        val byteSize: Long
            get() = headBytes.size.toLong() + (tailBytes?.size?.toLong() ?: 0L)
    }

    private data class ByteRange(
        val start: Long,
        val end: Long,
        val isPartial: Boolean,
        val unsat: Boolean = false
    )

    private val token: String = "dpf${java.lang.Long.toHexString(System.nanoTime())}"
    private val counter = AtomicLong(1)
    private val entries = ConcurrentHashMap<String, ProxyEntry>()
    private val running = AtomicBoolean(false)

    // 有界访问序 LRU 内存缓冲池（纯 RAM，绝不落盘）
    private val cacheLock = Any()
    private val memoryCache = LinkedHashMap<String, PrefetchBuffer>(32, 0.75f, true)
    private var currentCacheBytes: Long = 0L
    private val inFlightWarms = ConcurrentHashMap<String, CountDownLatch>()
    private val prefetchThreadSeq = AtomicInteger(1)

    private var serverSocket: ServerSocket? = null
    private var acceptExecutor: ExecutorService? = null
    private var workerExecutor: ExecutorService? = null
    private var prefetchExecutor: ExecutorService? = null

    @Volatile
    var port: Int = 0
        private set

    val baseUrl: String
        get() = "http://127.0.0.1:$port"

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(ConnectionPool(8, 2, TimeUnit.MINUTES))
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    @Synchronized
    fun start(): Int {
        if (running.get() && port > 0) return port
        val socket = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
        serverSocket = socket
        port = socket.localPort
        running.set(true)

        acceptExecutor = Executors.newSingleThreadExecutor { r ->
            Thread(r, "dpf-proxy-accept").apply { isDaemon = true }
        }
        workerExecutor = Executors.newCachedThreadPool { r ->
            Thread(r, "dpf-proxy-worker").apply { isDaemon = true }
        }
        prefetchExecutor = Executors.newFixedThreadPool(PREFETCH_CONCURRENCY) { r ->
            Thread(r, "dpf-proxy-prefetch-${prefetchThreadSeq.getAndIncrement()}").apply {
                isDaemon = true
                priority = Thread.NORM_PRIORITY - 1
            }
        }

        acceptExecutor?.execute {
            while (running.get()) {
                try {
                    val client = socket.accept()
                    workerExecutor?.execute { handleClient(client) }
                } catch (_: Exception) {
                    if (!running.get()) break
                }
            }
        }

        safeLogInfo("LocalMediaProxy started on $baseUrl (ramBudget=${maxCacheBytes / (1024 * 1024)}MB)")
        return port
    }

    @Synchronized
    fun stop() {
        running.set(false)
        runCatching { serverSocket?.close() }
        serverSocket = null
        acceptExecutor?.shutdownNow()
        workerExecutor?.shutdownNow()
        prefetchExecutor?.shutdownNow()
        acceptExecutor = null
        workerExecutor = null
        prefetchExecutor = null
        entries.clear()
        clearMemoryCache()
    }

    fun register(
        urls: List<String>,
        defaultMime: String,
        cookieHeader: String?,
        referer: String = DEFAULT_DOUYIN_REFERER,
        cookieDomains: List<String> = DEFAULT_DOUYIN_COOKIE_DOMAINS
    ): String {
        val seq = counter.getAndIncrement()
        val key = "m$seq"
        if (entries.size > 480) {
            val dropBefore = (seq - 240).coerceAtLeast(0)
            entries.keys.removeIf { k ->
                val n = k.removePrefix("m").toLongOrNull() ?: return@removeIf false
                n < dropBefore
            }
        }
        return registerForKey(
            key = key,
            urls = urls,
            defaultMime = defaultMime,
            cookieHeader = cookieHeader,
            invalidateBuffer = false,
            referer = referer,
            cookieDomains = cookieDomains
        )
    }

    /** 使用稳定 key（如 v_{awemeId}）注册媒体流，保证预热缓冲与实际播放命中同一地址与同一块内存 */
    fun registerForKey(
        key: String,
        urls: List<String>,
        defaultMime: String,
        cookieHeader: String?,
        invalidateBuffer: Boolean = false,
        referer: String = DEFAULT_DOUYIN_REFERER,
        cookieDomains: List<String> = DEFAULT_DOUYIN_COOKIE_DOMAINS
    ): String {
        val activePort = start()
        val existingPreferred = if (invalidateBuffer) null else entries[key]?.preferredUrl?.takeIf { it in urls }
        entries[key] = ProxyEntry(
            urls = urls,
            defaultMime = defaultMime,
            cookieHeader = cookieHeader,
            referer = referer,
            cookieDomains = cookieDomains,
            preferredUrl = existingPreferred
        )
        if (invalidateBuffer) {
            evictKey(key)
        }
        return "http://127.0.0.1:$activePort/media/$token/$key"
    }

    fun isBuffered(key: String): Boolean = getFreshBuffer(key) != null

    fun cachedCount(): Int = synchronized(cacheLock) {
        pruneExpiredLocked(System.currentTimeMillis())
        memoryCache.size
    }

    fun cachedBytes(): Long = synchronized(cacheLock) {
        pruneExpiredLocked(System.currentTimeMillis())
        currentCacheBytes
    }

    fun evictKey(key: String) {
        synchronized(cacheLock) {
            val removed = memoryCache.remove(key)
            if (removed != null) {
                currentCacheBytes = (currentCacheBytes - removed.byteSize).coerceAtLeast(0L)
            }
        }
    }

    fun evictAwemeIds(awemeIds: Collection<String>) {
        if (awemeIds.isEmpty()) return
        val keysToEvict = HashSet<String>()
        for (rawId in awemeIds) {
            val id = rawId.trim()
            if (id.isEmpty()) continue
            keysToEvict.add("v_$id")
            keysToEvict.add("a_$id")
            val imgPrefix = "i_${id}_"
            for (k in entries.keys) {
                if (k.startsWith(imgPrefix)) {
                    keysToEvict.add(k)
                }
            }
        }
        for (k in keysToEvict) {
            entries.remove(k)
            evictKey(k)
        }
    }

    fun clearMemoryCache() {
        synchronized(cacheLock) {
            memoryCache.clear()
            currentCacheBytes = 0L
        }
    }

    /** 响应 Android 内存紧张回调，按比例释放最久未访问的首段缓冲 */
    fun trimMemoryCache(keepRatio: Double) {
        val targetBytes = (maxCacheBytes * keepRatio.coerceIn(0.0, 1.0)).toLong()
        synchronized(cacheLock) {
            pruneExpiredLocked(System.currentTimeMillis())
            val it = memoryCache.entries.iterator()
            while (currentCacheBytes > targetBytes && it.hasNext()) {
                val e = it.next()
                currentCacheBytes = (currentCacheBytes - e.value.byteSize).coerceAtLeast(0L)
                it.remove()
            }
        }
    }

    /** 异步提交首段内存预热任务（3 并发限流 + 同 key 去重） */
    fun warmStreamAsync(key: String, onComplete: ((Boolean) -> Unit)? = null) {
        if (!running.get() || headPrefetchBytes <= 0 || maxCacheBytes <= 0) {
            onComplete?.invoke(false)
            return
        }
        if (getFreshBuffer(key) != null) {
            onComplete?.invoke(true)
            return
        }
        val exec = prefetchExecutor
        if (exec == null || exec.isShutdown) {
            onComplete?.invoke(false)
            return
        }
        runCatching {
            exec.execute {
                val ok = runCatching { warmStreamSync(key) }.getOrDefault(false)
                onComplete?.invoke(ok)
            }
        }.onFailure {
            onComplete?.invoke(false)
        }
    }

    /** 同步预取指定 key 的首段字节到内存 LRU 池（必要时顺带预取尾部 moov 元数据） */
    fun warmStreamSync(key: String): Boolean {
        if (!running.get() || headPrefetchBytes <= 0 || maxCacheBytes <= 0) return false
        if (getFreshBuffer(key) != null) return true
        val entry = entries[key] ?: return false
        if (entry.urls.isEmpty()) return false
        // HLS (.m3u8) 走 hls.js 分片拉流，不做单文件 1.5MB 首段缓冲
        if (isHlsManifest(entry.urls.first(), "", entry.defaultMime)) return false

        val myLatch = CountDownLatch(1)
        val existingLatch = inFlightWarms.putIfAbsent(key, myLatch)
        if (existingLatch != null) {
            runCatching { existingLatch.await(18, TimeUnit.SECONDS) }
            return getFreshBuffer(key) != null
        }

        try {
            if (getFreshBuffer(key) != null) return true
            val opened = openUpstream(entry, "bytes=0-${headPrefetchBytes - 1}", preferredOverride = entry.preferredUrl)
                ?: return false
            val (chosenUrl, resp) = opened
            resp.use { r ->
                val contentType = resolveContentType(r, entry.defaultMime)
                val bodyStream = r.body?.byteStream() ?: return false
                val rawBytes = readUpTo(bodyStream, headPrefetchBytes)
                if (rawBytes.isEmpty()) return false

                val totalLength = when (r.code) {
                    206 -> parseContentRangeTotal(r.header("Content-Range")) ?: return false
                    200 -> {
                        val cl = r.header("Content-Length")?.trim()?.toLongOrNull()
                        if (cl != null && cl >= rawBytes.size) cl
                        else if (rawBytes.size < headPrefetchBytes) rawBytes.size.toLong()
                        else return false
                    }
                    else -> return false
                }
                if (totalLength <= 0L) return false

                var tailStart = totalLength
                var tailBytes: ByteArray? = null
                if (entry.defaultMime.startsWith("video/") &&
                    tailMoovBytes > 0 &&
                    totalLength > rawBytes.size.toLong() &&
                    !containsAsciiToken(rawBytes, MOOV_BYTES)
                ) {
                    val fetchStart = (totalLength - tailMoovBytes.toLong()).coerceAtLeast(rawBytes.size.toLong())
                    val tailOpened = openUpstream(entry, "bytes=$fetchStart-${totalLength - 1}", preferredOverride = chosenUrl)
                    tailOpened?.second?.use { tr ->
                        if (tr.code == 206) {
                            val crStart = parseContentRangeStart(tr.header("Content-Range"))
                            val expectedLen = (totalLength - fetchStart).toInt()
                            val tb = tr.body?.byteStream()?.let { readUpTo(it, expectedLen) }
                            if (crStart == fetchStart && tb != null && tb.isNotEmpty()) {
                                tailStart = fetchStart
                                tailBytes = tb
                            }
                        }
                    }
                }

                entry.preferredUrl = chosenUrl
                val buffer = PrefetchBuffer(
                    headBytes = rawBytes,
                    tailStart = tailStart,
                    tailBytes = tailBytes,
                    totalLength = totalLength,
                    contentType = contentType,
                    preferredUrl = chosenUrl,
                    timestampMs = System.currentTimeMillis()
                )
                return putBuffer(key, buffer)
            }
        } catch (_: Exception) {
            return false
        } finally {
            inFlightWarms.remove(key, myLatch)
            myLatch.countDown()
        }
    }

    private fun getFreshBuffer(key: String): PrefetchBuffer? {
        val now = System.currentTimeMillis()
        synchronized(cacheLock) {
            val buf = memoryCache[key] ?: return null
            if (now - buf.timestampMs >= BUFFER_TTL_MS) {
                memoryCache.remove(key)
                currentCacheBytes = (currentCacheBytes - buf.byteSize).coerceAtLeast(0L)
                return null
            }
            return buf
        }
    }

    private fun putBuffer(key: String, buffer: PrefetchBuffer): Boolean {
        val size = buffer.byteSize
        if (size <= 0L || size > maxCacheBytes) return false
        val now = System.currentTimeMillis()
        synchronized(cacheLock) {
            pruneExpiredLocked(now)
            val prev = memoryCache.remove(key)
            if (prev != null) {
                currentCacheBytes = (currentCacheBytes - prev.byteSize).coerceAtLeast(0L)
            }
            val it = memoryCache.entries.iterator()
            while (currentCacheBytes + size > maxCacheBytes && it.hasNext()) {
                val oldest = it.next()
                currentCacheBytes = (currentCacheBytes - oldest.value.byteSize).coerceAtLeast(0L)
                it.remove()
            }
            if (currentCacheBytes + size > maxCacheBytes) return false
            memoryCache[key] = buffer
            currentCacheBytes += size
            return true
        }
    }

    private fun pruneExpiredLocked(now: Long) {
        val it = memoryCache.entries.iterator()
        while (it.hasNext()) {
            val e = it.next()
            if (now - e.value.timestampMs >= BUFFER_TTL_MS) {
                currentCacheBytes = (currentCacheBytes - e.value.byteSize).coerceAtLeast(0L)
                it.remove()
            }
        }
    }

    fun collectDouyinCookieHeader(): String? {
        return try {
            val cm = CookieManager.getInstance()
            val merged = LinkedHashMap<String, String>()
            for (u in listOf(
                "https://www.douyin.com/",
                "https://douyin.com/",
                "https://video-web-cn.douyin.com/",
                "https://www.iesdouyin.com/"
            )) {
                val raw = cm.getCookie(u) ?: continue
                for (part in raw.split(";")) {
                    val idx = part.indexOf('=')
                    if (idx > 0) {
                        val k = part.substring(0, idx).trim()
                        val v = part.substring(idx + 1).trim()
                        if (k.isNotEmpty()) merged[k] = v
                    }
                }
            }
            if (merged.isEmpty()) null
            else merged.entries.joinToString("; ") { "${it.key}=${it.value}" }
        } catch (_: Exception) {
            null
        }
    }

    /** 粗略检查 CookieManager 中是否存在已登录抖音会话，避免未登录时启动白等预热 */
    fun hasLikelyDouyinLogin(): Boolean {
        val raw = collectDouyinCookieHeader() ?: return false
        return raw.contains("sessionid=") ||
            raw.contains("sessionid_ss=") ||
            raw.contains("sid_tt=") ||
            raw.contains("uid_tt=") ||
            raw.contains("uid_tt_ss=") ||
            raw.contains("passport_auth_status=")
    }

    fun collectHeyboxCookieHeader(): String? {
        return try {
            val cm = CookieManager.getInstance()
            val merged = LinkedHashMap<String, String>()
            for (u in listOf(
                "https://www.xiaoheihe.cn/",
                "https://xiaoheihe.cn/",
                "https://api.xiaoheihe.cn/"
            )) {
                val raw = cm.getCookie(u) ?: continue
                for (part in raw.split(";")) {
                    val idx = part.indexOf('=')
                    if (idx > 0) {
                        val k = part.substring(0, idx).trim()
                        val v = part.substring(idx + 1).trim()
                        if (k.isNotEmpty()) merged[k] = v
                    }
                }
            }
            if (merged.isEmpty()) null
            else merged.entries.joinToString("; ") { "${it.key}=${it.value}" }
        } catch (_: Exception) {
            null
        }
    }

    /** 粗略检查 CookieManager 中是否存在小黑盒登录态（与抖音域完全隔离） */
    fun hasLikelyHeyboxLogin(): Boolean {
        val raw = collectHeyboxCookieHeader()?.lowercase() ?: return false
        return raw.contains("x_xhh_tokenid=") ||
            raw.contains("pkey=") ||
            raw.contains("user_pkey=") ||
            raw.contains("heybox_id=") ||
            raw.contains("token=") ||
            raw.contains("session=") ||
            raw.contains("uid=") ||
            raw.contains("login=")
    }

    private fun handleClient(socket: Socket) {
        socket.use { sock ->
            try {
                sock.soTimeout = 20_000
                sock.tcpNoDelay = true
                val reader = BufferedReader(InputStreamReader(sock.getInputStream(), Charsets.ISO_8859_1))
                val out = sock.getOutputStream()

                val reqLine = reader.readLine() ?: return
                val parts = reqLine.split(" ")
                if (parts.size < 2) return
                val method = parts[0].uppercase()
                val rawTarget = parts[1]
                val rawPath = rawTarget.substringBefore('?')
                val rawQuery = if (rawTarget.contains('?')) rawTarget.substringAfter('?') else ""

                var rangeHeader: String? = null
                for (i in 0 until 64) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    val colon = line.indexOf(':')
                    if (colon > 0) {
                        val k = line.substring(0, colon).trim()
                        val v = line.substring(colon + 1).trim()
                        if (k.equals("range", ignoreCase = true)) {
                            rangeHeader = v
                        }
                    }
                }

                if (method == "OPTIONS") {
                    val resp = "HTTP/1.1 204 No Content\r\n" +
                        "Access-Control-Allow-Origin: *\r\n" +
                        "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n" +
                        "Access-Control-Allow-Headers: Range\r\n" +
                        "Connection: close\r\n\r\n"
                    out.write(resp.toByteArray(Charsets.ISO_8859_1))
                    out.flush()
                    return
                }

                if (method != "GET" && method != "HEAD") {
                    writeError(out, "405 Method Not Allowed", "Method not allowed")
                    return
                }

                // 1. 本地封面缩略图静态路由: /covers/{id}.jpg（兼容抖音与 heybox_*）
                if (rawPath.startsWith("/covers/")) {
                    serveCover(rawPath.removePrefix("/covers/"), method == "HEAD", out)
                    return
                }

                val headOnly = method == "HEAD"

                // 2. 零落盘 HLS 子列表 / 分片 / 密钥透传路由: /hls/{token}/{key}?u=<encodedUrl>
                val hlsPrefix = "/hls/$token/"
                if (rawPath.startsWith(hlsPrefix)) {
                    val key = rawPath.removePrefix(hlsPrefix)
                    val entry = entries[key]
                    if (key.isEmpty() || entry == null) {
                        writeError(out, "404 Not Found", "Media key expired")
                        return
                    }
                    val targetUrl = extractQueryParam(rawQuery, "u")
                        ?.takeIf { it.startsWith("http://") || it.startsWith("https://") }
                    if (targetUrl == null) {
                        writeError(out, "400 Bad Request", "Invalid HLS target")
                        return
                    }
                    streamHlsTarget(entry, key, targetUrl, rangeHeader, headOnly, out)
                    return
                }

                // 3. 零落盘媒体流代理路由: /media/{token}/{key}
                val expectedPrefix = "/media/$token/"
                if (!rawPath.startsWith(expectedPrefix)) {
                    writeError(out, "404 Not Found", "Not found")
                    return
                }
                val key = rawPath.removePrefix(expectedPrefix)
                val entry = entries[key]
                if (entry == null) {
                    writeError(out, "404 Not Found", "Media key expired")
                    return
                }

                val isLikelyHls = entry.urls.firstOrNull()?.let {
                    isHlsManifest(it, "", entry.defaultMime)
                } == true
                if (!isLikelyHls && tryServeFromMemory(entry, key, rangeHeader, headOnly, out)) {
                    return
                }
                streamUpstream(entry, key, rangeHeader, headOnly, out)
            } catch (_: Exception) {
                // 客户端切集或拖拽进度条中止连接属于正常现象
            }
        }
    }

    private fun tryServeFromMemory(
        entry: ProxyEntry,
        key: String,
        rangeHeader: String?,
        headOnly: Boolean,
        out: OutputStream
    ): Boolean {
        val buf = getFreshBuffer(key) ?: return false
        val range = parseSingleByteRange(rangeHeader, buf.totalLength) ?: return false
        if (range.unsat) {
            val resp = "HTTP/1.1 416 Range Not Satisfiable\r\n" +
                "Content-Range: bytes */${buf.totalLength}\r\n" +
                "Accept-Ranges: bytes\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Content-Length: 0\r\n" +
                "Connection: close\r\n\r\n"
            out.write(resp.toByteArray(Charsets.ISO_8859_1))
            out.flush()
            return true
        }

        val start = range.start
        val end = range.end
        val respLength = end - start + 1
        val headLen = buf.headBytes.size.toLong()
        val tail = buf.tailBytes

        val inHeadOnly = end < headLen
        val inTailOnly = tail != null && start >= buf.tailStart && end < buf.tailStart + tail.size.toLong()
        val startsInHead = start < headLen

        if (!headOnly && !inHeadOnly && !inTailOnly && !startsInHead) {
            return false
        }

        val code = if (range.isPartial) 206 else 200
        val reason = if (range.isPartial) "Partial Content" else "OK"
        val contentRange = if (range.isPartial) "bytes $start-$end/${buf.totalLength}" else null

        writeMediaHeaders(out, code, reason, buf.contentType, respLength.toString(), contentRange)
        if (headOnly) {
            out.flush()
            return true
        }

        if (inHeadOnly) {
            out.write(buf.headBytes, start.toInt(), respLength.toInt())
            out.flush()
            return true
        }

        if (inTailOnly) {
            val tailBytes = tail!!
            val offset = (start - buf.tailStart).toInt()
            out.write(tailBytes, offset, respLength.toInt())
            out.flush()
            return true
        }

        // 先毫秒级刷出内存中的首段数据，让播放器立刻解码起播
        val firstPartLen = (headLen - start).toInt()
        out.write(buf.headBytes, start.toInt(), firstPartLen)
        out.flush()

        val remainingStart = headLen
        val tailRange = if (end == buf.totalLength - 1) {
            "bytes=$remainingStart-"
        } else {
            "bytes=$remainingStart-$end"
        }

        val opened = openUpstream(entry, tailRange, preferredOverride = buf.preferredUrl)
        if (opened == null) {
            // 上游直链可能已过期，立刻驱逐首段内存缓存与失效首选节点，避免播放器重试陷入循环卡顿
            evictKey(key)
            entry.preferredUrl = null
            return true
        }
        opened.second.use { upstream ->
            val stream = upstream.body?.byteStream()
            if (stream == null) {
                evictKey(key)
                entry.preferredUrl = null
                return true
            }
            val crStart = parseContentRangeStart(upstream.header("Content-Range"))
            if (upstream.code != 206 || crStart != remainingStart) {
                // 上游拒绝断点续传或偏移不匹配时驱逐失效缓存并中止连接，交给播放器重新发起干净请求
                evictKey(key)
                entry.preferredUrl = null
                return true
            }
            var remaining = end - remainingStart + 1
            val chunk = ByteArray(32 * 1024)
            while (remaining > 0L) {
                val want = remaining.coerceAtMost(chunk.size.toLong()).toInt()
                val n = stream.read(chunk, 0, want)
                if (n <= 0) break
                out.write(chunk, 0, n)
                remaining -= n.toLong()
            }
            if (remaining > 0L) {
                evictKey(key)
                entry.preferredUrl = null
            }
            out.flush()
        }
        return true
    }

    private fun openUpstream(
        entry: ProxyEntry,
        rangeHeader: String?,
        preferredOverride: String?
    ): Pair<String, Response>? {
        val isHeyboxEntry = entry.cookieDomains.any { it.contains("xiaoheihe", ignoreCase = true) }
        val liveCookie = (if (isHeyboxEntry) collectHeyboxCookieHeader() else collectDouyinCookieHeader())
            ?: entry.cookieHeader
        val orderedUrls = if (!preferredOverride.isNullOrEmpty() && entry.urls.contains(preferredOverride)) {
            buildList(entry.urls.size) {
                add(preferredOverride)
                for (u in entry.urls) {
                    if (u != preferredOverride) add(u)
                }
            }
        } else {
            entry.urls
        }

        for (url in orderedUrls) {
            val expectingHls = isHlsManifest(url, "", entry.defaultMime)
            val effRange = if (expectingHls) null else rangeHeader
            val resp = openSingleUpstreamUrl(
                url = url,
                referer = entry.referer,
                cookieHeader = liveCookie,
                cookieDomains = entry.cookieDomains,
                rangeHeader = effRange,
                defaultMime = entry.defaultMime
            )
            if (resp != null) {
                entry.preferredUrl = url
                return url to resp
            }
        }
        return null
    }

    private fun openSingleUpstreamUrl(
        url: String,
        referer: String,
        cookieHeader: String?,
        cookieDomains: List<String>,
        rangeHeader: String?,
        defaultMime: String
    ): Response? {
        val host = runCatching { URI(url).host.orEmpty() }.getOrDefault("")
        val builder = Request.Builder()
            .url(url)
            .header("User-Agent", DouyinScripts.DOUYIN_DESKTOP_UA)
            .header("Accept", "*/*")

        if (referer.isNotEmpty()) {
            builder.header("Referer", referer)
        }
        if (!cookieHeader.isNullOrEmpty() && hostMatchesDomains(host, cookieDomains)) {
            builder.header("Cookie", cookieHeader)
        }
        if (!rangeHeader.isNullOrEmpty()) {
            builder.header("Range", rangeHeader)
        }

        return try {
            val resp = httpClient.newCall(builder.build()).execute()
            val rawCt = resp.header("Content-Type")?.lowercase().orEmpty()
            val expectingHls = isHlsManifest(url, rawCt, defaultMime)
            val isUnexpectedNonMedia =
                !expectingHls &&
                    (defaultMime.startsWith("video/") || defaultMime.startsWith("audio/")) &&
                    (rawCt.contains("text/html") || rawCt.contains("application/json") || rawCt.contains("text/plain"))
            if (resp.isSuccessful && !isUnexpectedNonMedia) {
                resp
            } else {
                resp.close()
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun serveCover(fileName: String, headOnly: Boolean, out: OutputStream) {
        if (!fileName.endsWith(".jpg")) {
            writeError(out, "404 Not Found", "Not found")
            return
        }
        val basePart = fileName.removeSuffix(".jpg")
        val idPart = basePart.removeSuffix("_wide")
        if (!AppStorage.isValidVideoId(idPart)) {
            writeError(out, "400 Bad Request", "Invalid cover id")
            return
        }
        val file = File(coversDir, "$basePart.jpg")
        if (!file.exists() || !file.isFile) {
            writeError(out, "404 Not Found", "Cover not cached")
            return
        }
        val len = file.length()
        val header = "HTTP/1.1 200 OK\r\n" +
            "Content-Type: image/jpeg\r\n" +
            "Content-Length: $len\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Cache-Control: public, max-age=3600\r\n" +
            "Connection: close\r\n\r\n"
        out.write(header.toByteArray(Charsets.ISO_8859_1))
        if (!headOnly) {
            BufferedInputStream(file.inputStream()).use { input ->
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    out.write(buf, 0, n)
                }
            }
        }
        out.flush()
    }

    private fun streamHlsTarget(
        entry: ProxyEntry,
        key: String,
        targetUrl: String,
        rangeHeader: String?,
        headOnly: Boolean,
        out: OutputStream
    ) {
        val isHeyboxEntry = entry.cookieDomains.any { it.contains("xiaoheihe", ignoreCase = true) }
        val liveCookie = (if (isHeyboxEntry) collectHeyboxCookieHeader() else collectDouyinCookieHeader())
            ?: entry.cookieHeader
        val isSubPlaylist = isHlsManifest(targetUrl, "", "")
        val effectiveMime = if (isSubPlaylist) "application/vnd.apple.mpegurl" else "application/octet-stream"
        val effRange = if (isSubPlaylist) null else rangeHeader

        val resp = openSingleUpstreamUrl(
            url = targetUrl,
            referer = entry.referer,
            cookieHeader = liveCookie,
            cookieDomains = entry.cookieDomains,
            rangeHeader = effRange,
            defaultMime = effectiveMime
        )
        if (resp == null) {
            writeError(out, "502 Bad Gateway", "Upstream HLS segment unavailable")
            return
        }
        resp.use { r ->
            forwardUpstreamResponse(r, targetUrl, effectiveMime, key, headOnly, out)
        }
    }

    private fun streamUpstream(
        entry: ProxyEntry,
        key: String,
        rangeHeader: String?,
        headOnly: Boolean,
        out: OutputStream
    ) {
        val opened = openUpstream(entry, rangeHeader, preferredOverride = entry.preferredUrl)
        if (opened == null) {
            writeError(out, "502 Bad Gateway", "Upstream media unavailable")
            return
        }

        val (chosenUrl, resp) = opened
        resp.use { r ->
            forwardUpstreamResponse(r, chosenUrl, entry.defaultMime, key, headOnly, out)
        }
    }

    private fun forwardUpstreamResponse(
        r: Response,
        chosenUrl: String,
        defaultMime: String,
        key: String,
        headOnly: Boolean,
        out: OutputStream
    ) {
        val rawCt = r.header("Content-Type").orEmpty()
        if (isHlsManifest(chosenUrl, rawCt, defaultMime)) {
            if (headOnly) {
                val headers = "HTTP/1.1 200 OK\r\n" +
                    "Content-Type: application/vnd.apple.mpegurl; charset=utf-8\r\n" +
                    "Access-Control-Allow-Origin: *\r\n" +
                    "Cache-Control: no-store\r\n" +
                    "Connection: close\r\n\r\n"
                out.write(headers.toByteArray(Charsets.ISO_8859_1))
                out.flush()
                return
            }
            val bodyText = r.body?.string() ?: ""
            val finalUrl = r.request.url.toString()
            val hlsBase = "http://127.0.0.1:$port/hls/$token/$key?u="
            val rewritten = rewriteM3u8Manifest(bodyText, finalUrl, hlsBase)
            val bytes = rewritten.toByteArray(Charsets.UTF_8)
            val headers = "HTTP/1.1 200 OK\r\n" +
                "Content-Type: application/vnd.apple.mpegurl; charset=utf-8\r\n" +
                "Content-Length: ${bytes.size}\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Cache-Control: no-store\r\n" +
                "Connection: close\r\n\r\n"
            out.write(headers.toByteArray(Charsets.ISO_8859_1))
            out.write(bytes)
            out.flush()
            return
        }

        val code = r.code
        val reason = r.message.ifBlank { if (code == 206) "Partial Content" else "OK" }
        val contentType = resolveContentType(r, defaultMime)
        val contentLength = r.header("Content-Length")
        val contentRange = r.header("Content-Range")

        writeMediaHeaders(out, code, reason, contentType, contentLength, contentRange)
        if (headOnly) {
            out.flush()
            return
        }

        val bodyStream = r.body?.byteStream() ?: return
        val buf = ByteArray(32 * 1024)
        while (true) {
            val n = bodyStream.read(buf)
            if (n <= 0) break
            out.write(buf, 0, n)
        }
        out.flush()
    }

    private fun resolveContentType(r: Response, defaultMime: String): String {
        val rawMime = r.header("Content-Type")
        return if (!rawMime.isNullOrBlank() && !rawMime.contains("octet-stream", ignoreCase = true)) {
            rawMime
        } else {
            defaultMime
        }
    }

    private fun writeMediaHeaders(
        out: OutputStream,
        code: Int,
        reason: String,
        contentType: String,
        contentLength: String?,
        contentRange: String?
    ) {
        val sb = StringBuilder()
        sb.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n")
        sb.append("Content-Type: ").append(contentType).append("\r\n")
        sb.append("Accept-Ranges: bytes\r\n")
        sb.append("Access-Control-Allow-Origin: *\r\n")
        sb.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n")
        sb.append("Cache-Control: no-store\r\n")
        if (!contentLength.isNullOrBlank()) {
            sb.append("Content-Length: ").append(contentLength).append("\r\n")
        }
        if (!contentRange.isNullOrBlank()) {
            sb.append("Content-Range: ").append(contentRange).append("\r\n")
        }
        sb.append("Connection: close\r\n\r\n")
        out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
    }

    private fun writeError(out: OutputStream, status: String, body: String) {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val resp = "HTTP/1.1 $status\r\n" +
            "Content-Type: text/plain; charset=utf-8\r\n" +
            "Content-Length: ${bytes.size}\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Connection: close\r\n\r\n"
        out.write(resp.toByteArray(Charsets.ISO_8859_1))
        out.write(bytes)
        out.flush()
    }

    private fun readUpTo(input: java.io.InputStream, maxBytes: Int): ByteArray {
        val out = ByteArrayOutputStream(maxBytes.coerceAtMost(64 * 1024))
        val buf = ByteArray(32 * 1024)
        var remaining = maxBytes
        while (remaining > 0) {
            val n = input.read(buf, 0, remaining.coerceAtMost(buf.size))
            if (n <= 0) break
            out.write(buf, 0, n)
            remaining -= n
        }
        return out.toByteArray()
    }

    private fun parseSingleByteRange(rangeHeader: String?, totalLength: Long): ByteRange? {
        if (totalLength <= 0L) return null
        if (rangeHeader.isNullOrBlank()) {
            return ByteRange(0L, totalLength - 1L, isPartial = false)
        }
        val trimmed = rangeHeader.trim()
        if (!trimmed.startsWith("bytes=", ignoreCase = true)) return null
        val spec = trimmed.substring(6).trim()
        if (spec.isEmpty() || spec.contains(',')) return null
        val dash = spec.indexOf('-')
        if (dash < 0) return null
        val startStr = spec.substring(0, dash).trim()
        val endStr = spec.substring(dash + 1).trim()
        return if (startStr.isEmpty()) {
            val suffix = endStr.toLongOrNull() ?: return null
            if (suffix <= 0L) ByteRange(0, 0, isPartial = true, unsat = true)
            else ByteRange((totalLength - suffix).coerceAtLeast(0L), totalLength - 1L, isPartial = true)
        } else {
            val start = startStr.toLongOrNull() ?: return null
            if (start < 0L || start >= totalLength) {
                ByteRange(0, 0, isPartial = true, unsat = true)
            } else {
                val end = if (endStr.isEmpty()) {
                    totalLength - 1L
                } else {
                    val parsedEnd = endStr.toLongOrNull() ?: return null
                    if (parsedEnd < start) return ByteRange(0, 0, isPartial = true, unsat = true)
                    parsedEnd.coerceAtMost(totalLength - 1L)
                }
                ByteRange(start, end, isPartial = true)
            }
        }
    }

    private fun parseContentRangeTotal(header: String?): Long? {
        if (header.isNullOrBlank()) return null
        val slash = header.lastIndexOf('/')
        if (slash < 0) return null
        val total = header.substring(slash + 1).trim()
        return if (total == "*") null else total.toLongOrNull()
    }

    private fun parseContentRangeStart(header: String?): Long? {
        if (header.isNullOrBlank()) return null
        val trimmed = header.trim()
        if (!trimmed.startsWith("bytes ", ignoreCase = true)) return null
        val rest = trimmed.substring(6).trim()
        val dash = rest.indexOf('-')
        if (dash <= 0) return null
        return rest.substring(0, dash).trim().toLongOrNull()
    }

    private fun containsAsciiToken(haystack: ByteArray, needle: ByteArray): Boolean {
        if (needle.isEmpty() || haystack.size < needle.size) return false
        val limit = haystack.size - needle.size
        outer@ for (i in 0..limit) {
            for (j in needle.indices) {
                if (haystack[i + j] != needle[j]) continue@outer
            }
            return true
        }
        return false
    }

    private fun safeLogInfo(msg: String) {
        runCatching { Log.i(TAG, msg) }
    }

    companion object {
        private const val TAG = "DPF_PROXY"
        const val DEFAULT_DOUYIN_REFERER = "https://www.douyin.com/"
        const val DEFAULT_HEYBOX_REFERER = "https://www.xiaoheihe.cn/"
        val DEFAULT_DOUYIN_COOKIE_DOMAINS = listOf("douyin.com", "iesdouyin.com")
        val DEFAULT_HEYBOX_COOKIE_DOMAINS = listOf("xiaoheihe.cn")
        const val DEFAULT_HEAD_PREFETCH_BYTES = 1_536 * 1024 // 单条首段 1.5 MB（覆盖 moov + 前数秒关键帧）
        const val DEFAULT_TAIL_MOOV_BYTES = 256 * 1024       // moov 位于尾部时补充预取最后 256 KB
        private const val PREFETCH_CONCURRENCY = 3
        private const val BUFFER_TTL_MS = 20L * 60L * 1000L
        private val MOOV_BYTES = byteArrayOf('m'.code.toByte(), 'o'.code.toByte(), 'o'.code.toByte(), 'v'.code.toByte())

        fun defaultCacheBudgetBytes(): Long {
            val sixth = Runtime.getRuntime().maxMemory() / 6L
            return sixth.coerceIn(16L * 1024L * 1024L, 36L * 1024L * 1024L)
        }

        internal fun hostMatchesDomains(host: String, domains: List<String>): Boolean {
            val lower = host.lowercase()
            for (d in domains) {
                val dom = d.trim().trimStart('.').lowercase()
                if (dom.isEmpty()) continue
                if (lower == dom || lower.endsWith(".$dom")) return true
            }
            return false
        }

        internal fun isHlsManifest(url: String, contentType: String, defaultMime: String): Boolean {
            val ctLow = contentType.lowercase()
            val dmLow = defaultMime.lowercase()
            if (ctLow.contains("mpegurl") || dmLow.contains("mpegurl")) return true
            val pathOnly = url.substringBefore('?').lowercase()
            return pathOnly.endsWith(".m3u8")
        }

        internal fun percentEncode(input: String): String {
            val bytes = input.toByteArray(Charsets.UTF_8)
            val sb = StringBuilder(bytes.size + 16)
            for (raw in bytes) {
                val b = raw.toInt() and 0xFF
                val safe = (b in 'A'.code..'Z'.code) ||
                    (b in 'a'.code..'z'.code) ||
                    (b in '0'.code..'9'.code) ||
                    b == '-'.code || b == '_'.code || b == '.'.code || b == '~'.code
                if (safe) {
                    sb.append(b.toChar())
                } else {
                    sb.append('%')
                    val hi = (b ushr 4) and 0x0F
                    val lo = b and 0x0F
                    sb.append(if (hi < 10) ('0'.code + hi).toChar() else ('A'.code + hi - 10).toChar())
                    sb.append(if (lo < 10) ('0'.code + lo).toChar() else ('A'.code + lo - 10).toChar())
                }
            }
            return sb.toString()
        }

        internal fun percentDecode(input: String): String? {
            val out = ByteArrayOutputStream(input.length)
            var i = 0
            while (i < input.length) {
                when (val ch = input[i]) {
                    '%' -> {
                        if (i + 2 >= input.length) return null
                        val hi = Character.digit(input[i + 1], 16)
                        val lo = Character.digit(input[i + 2], 16)
                        if (hi < 0 || lo < 0) return null
                        out.write((hi shl 4) or lo)
                        i += 3
                    }
                    '+' -> {
                        out.write(' '.code)
                        i += 1
                    }
                    else -> {
                        out.write(ch.toString().toByteArray(Charsets.UTF_8))
                        i += 1
                    }
                }
            }
            return out.toString(Charsets.UTF_8.name())
        }

        internal fun extractQueryParam(rawQuery: String, name: String): String? {
            if (rawQuery.isEmpty()) return null
            for (pair in rawQuery.split('&')) {
                val eq = pair.indexOf('=')
                if (eq > 0 && pair.substring(0, eq) == name) {
                    return percentDecode(pair.substring(eq + 1))
                }
            }
            return null
        }

        internal fun rewriteM3u8Manifest(manifest: String, baseUrl: String, proxyHlsPrefix: String): String {
            val baseUri = runCatching { URI(baseUrl) }.getOrNull() ?: return manifest
            val out = StringBuilder(manifest.length + 256)
            for (rawLine in manifest.split('\n')) {
                val line = rawLine.trimEnd('\r')
                val trimmed = line.trim()
                if (trimmed.isEmpty()) {
                    out.append('\n')
                    continue
                }
                if (trimmed.startsWith('#')) {
                    val rewrittenTag = rewriteTagUriAttr(line, baseUri, proxyHlsPrefix)
                    out.append(rewrittenTag ?: line).append('\n')
                    continue
                }
                val resolved = runCatching { baseUri.resolve(trimmed).toString() }.getOrNull()
                if (resolved != null && (resolved.startsWith("http://") || resolved.startsWith("https://"))) {
                    out.append(proxyHlsPrefix).append(percentEncode(resolved)).append('\n')
                } else {
                    out.append(line).append('\n')
                }
            }
            return out.toString()
        }

        private fun rewriteTagUriAttr(line: String, baseUri: URI, proxyHlsPrefix: String): String? {
            val marker = "URI=\""
            val startIdx = line.indexOf(marker)
            if (startIdx < 0) return null
            val valStart = startIdx + marker.length
            val endIdx = line.indexOf('"', valStart)
            if (endIdx < 0) return null
            val rawUri = line.substring(valStart, endIdx).trim()
            val resolved = runCatching { baseUri.resolve(rawUri).toString() }.getOrNull() ?: return null
            if (!resolved.startsWith("http://") && !resolved.startsWith("https://")) return null
            return buildString(line.length + proxyHlsPrefix.length + 64) {
                append(line, 0, valStart)
                append(proxyHlsPrefix)
                append(percentEncode(resolved))
                append(line, endIdx, line.length)
            }
        }
    }
}
