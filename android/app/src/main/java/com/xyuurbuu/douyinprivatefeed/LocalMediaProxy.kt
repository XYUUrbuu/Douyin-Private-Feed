package com.xyuurbuu.douyinprivatefeed

import android.util.Log
import android.webkit.CookieManager
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * 零落盘本地 HTTP/1.1 Range 流式代理与本地封面缩略图服务。
 * - 视频/音频/图文流完全在内存中逐块转发，绝不写入任何本地视频文件；
 * - 完整透传 Range 请求头与 206 Partial Content，支持进度条秒拖；
 * - 同步读取 Android CookieManager 中持久化的抖音登录态 Cookie。
 */
class LocalMediaProxy(private val coversDir: File) {

    private data class ProxyEntry(
        val urls: List<String>,
        val defaultMime: String,
        val cookieHeader: String?
    )

    private val token: String = "dpf${java.lang.Long.toHexString(System.nanoTime())}"
    private val counter = AtomicLong(1)
    private val entries = ConcurrentHashMap<String, ProxyEntry>()
    private val running = AtomicBoolean(false)

    private var serverSocket: ServerSocket? = null
    private var acceptExecutor: ExecutorService? = null
    private var workerExecutor: ExecutorService? = null

    @Volatile
    var port: Int = 0
        private set

    val baseUrl: String
        get() = "http://127.0.0.1:$port"

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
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

        Log.i(TAG, "LocalMediaProxy started on $baseUrl")
        return port
    }

    @Synchronized
    fun stop() {
        running.set(false)
        runCatching { serverSocket?.close() }
        serverSocket = null
        acceptExecutor?.shutdownNow()
        workerExecutor?.shutdownNow()
        acceptExecutor = null
        workerExecutor = null
        entries.clear()
    }

    fun register(urls: List<String>, defaultMime: String, cookieHeader: String?): String {
        val activePort = start()
        val seq = counter.getAndIncrement()
        val key = "m$seq"

        if (entries.size > 400) {
            val dropBefore = (seq - 200).coerceAtLeast(0)
            entries.keys.removeIf { k ->
                val n = k.removePrefix("m").toLongOrNull() ?: 0L
                n < dropBefore
            }
        }
        entries[key] = ProxyEntry(urls, defaultMime, cookieHeader)
        return "http://127.0.0.1:$activePort/media/$token/$key"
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

    private fun handleClient(socket: Socket) {
        socket.use { sock ->
            try {
                sock.soTimeout = 20_000
                val reader = BufferedReader(InputStreamReader(sock.getInputStream(), Charsets.ISO_8859_1))
                val out = sock.getOutputStream()

                val reqLine = reader.readLine() ?: return
                val parts = reqLine.split(" ")
                if (parts.size < 2) return
                val method = parts[0].uppercase()
                val rawPath = parts[1].substringBefore('?')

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

                // 1. 本地封面缩略图静态路由: /covers/{digits}.jpg
                if (rawPath.startsWith("/covers/")) {
                    serveCover(rawPath.removePrefix("/covers/"), method == "HEAD", out)
                    return
                }

                // 2. 零落盘媒体流代理路由: /media/{token}/{key}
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

                streamUpstream(entry, rangeHeader, method == "HEAD", out)
            } catch (_: Exception) {
                // 客户端拖拽进度条中止连接属于正常现象
            }
        }
    }

    private fun serveCover(fileName: String, headOnly: Boolean, out: OutputStream) {
        if (!fileName.endsWith(".jpg")) {
            writeError(out, "404 Not Found", "Not found")
            return
        }
        val idPart = fileName.removeSuffix(".jpg")
        if (idPart.isEmpty() || !idPart.all { it in '0'..'9' }) {
            writeError(out, "400 Bad Request", "Invalid cover id")
            return
        }
        val file = File(coversDir, "$idPart.jpg")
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

    private fun streamUpstream(
        entry: ProxyEntry,
        rangeHeader: String?,
        headOnly: Boolean,
        out: OutputStream
    ) {
        val liveCookie = collectDouyinCookieHeader() ?: entry.cookieHeader
        var chosenResp: Response? = null

        for (url in entry.urls) {
            val host = runCatching { URI(url).host.orEmpty() }.getOrDefault("")
            val builder = Request.Builder()
                .url(url)
                .header("User-Agent", DouyinScripts.DOUYIN_DESKTOP_UA)
                .header("Referer", "https://www.douyin.com/")
                .header("Accept", "*/*")

            if (!liveCookie.isNullOrEmpty() && (host.endsWith("douyin.com") || host.endsWith("iesdouyin.com"))) {
                builder.header("Cookie", liveCookie)
            }
            if (!rangeHeader.isNullOrEmpty()) {
                builder.header("Range", rangeHeader)
            }

            try {
                val resp = httpClient.newCall(builder.build()).execute()
                val rawCt = resp.header("Content-Type")?.lowercase().orEmpty()
                val isUnexpectedNonMedia =
                    (entry.defaultMime.startsWith("video/") || entry.defaultMime.startsWith("audio/")) &&
                        (rawCt.contains("text/html") || rawCt.contains("application/json") || rawCt.contains("text/plain"))
                if (resp.isSuccessful && !isUnexpectedNonMedia) {
                    chosenResp = resp
                    break
                } else {
                    resp.close()
                }
            } catch (_: Exception) {
                // 尝试下一个候选节点
            }
        }

        val resp = chosenResp
        if (resp == null) {
            writeError(out, "502 Bad Gateway", "Upstream media unavailable")
            return
        }

        resp.use { r ->
            val code = r.code
            val reason = r.message.ifBlank { if (code == 206) "Partial Content" else "OK" }
            val rawMime = r.header("Content-Type")
            val contentType =
                if (!rawMime.isNullOrBlank() && !rawMime.contains("octet-stream", ignoreCase = true)) {
                    rawMime
                } else {
                    entry.defaultMime
                }
            val contentLength = r.header("Content-Length")
            val contentRange = r.header("Content-Range")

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

    companion object {
        private const val TAG = "DPF_PROXY"
    }
}
