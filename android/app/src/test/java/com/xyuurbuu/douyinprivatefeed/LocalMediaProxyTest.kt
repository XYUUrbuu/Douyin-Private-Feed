package com.xyuurbuu.douyinprivatefeed

import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.file.Files
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class LocalMediaProxyTest {

    private lateinit var tempCoversDir: File
    private lateinit var proxy: LocalMediaProxy
    private lateinit var upstreamServer: ServerSocket
    private lateinit var upstreamPayload: ByteArray
    private lateinit var largePayload: ByteArray
    private val upstreamHits = AtomicInteger(0)
    private val recordedRanges = Collections.synchronizedList(mutableListOf<String>())
    private val client = OkHttpClient()

    @Before
    fun setUp() {
        tempCoversDir = Files.createTempDirectory("dpf-covers-test").toFile()
        proxy = LocalMediaProxy(
            coversDir = tempCoversDir,
            maxCacheBytes = 128 * 1024L,
            headPrefetchBytes = 32 * 1024,
            tailMoovBytes = 8 * 1024
        )
        proxy.start()

        upstreamPayload = ByteArray(4096) { i -> (i % 251).toByte() }
        largePayload = ByteArray(96 * 1024) { i -> ((i * 7 + 13) % 251).toByte() }
        // 写入 mock moov 标记到首段，模拟 fast-start MP4
        "moov".toByteArray().copyInto(upstreamPayload, destinationOffset = 64)
        "moov".toByteArray().copyInto(largePayload, destinationOffset = 64)

        upstreamHits.set(0)
        recordedRanges.clear()

        upstreamServer = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
        thread(isDaemon = true, name = "mock-upstream") {
            while (!upstreamServer.isClosed) {
                try {
                    val sock = upstreamServer.accept()
                    sock.use { s ->
                        val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                        val reqLine = reader.readLine() ?: return@use
                        var range: String? = null
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                            if (line.startsWith("Range:", ignoreCase = true)) {
                                range = line.substringAfter(':').trim()
                            }
                        }
                        upstreamHits.incrementAndGet()
                        recordedRanges.add(range ?: "NONE")
                        val payload = if (reqLine.contains("/large")) largePayload else upstreamPayload
                        val out = s.getOutputStream()
                        if (reqLine.contains("/hls/index.m3u8")) {
                            val m3u8 = (
                                "#EXTM3U\n" +
                                    "#EXT-X-VERSION:3\n" +
                                    "#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n" +
                                    "#EXTINF:4.0,\n" +
                                    "seg0.ts?token=abc\n" +
                                    "#EXT-X-ENDLIST\n"
                                ).toByteArray(Charsets.UTF_8)
                            val hdr = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: application/vnd.apple.mpegurl\r\n" +
                                "Content-Length: ${m3u8.size}\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(hdr.toByteArray())
                            if (!reqLine.startsWith("HEAD")) out.write(m3u8)
                        } else if (reqLine.contains("/hls/key.bin")) {
                            val keyBytes = "0123456789abcdef".toByteArray(Charsets.UTF_8)
                            val hdr = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: application/octet-stream\r\n" +
                                "Content-Length: ${keyBytes.size}\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(hdr.toByteArray())
                            if (!reqLine.startsWith("HEAD")) out.write(keyBytes)
                        } else if (reqLine.contains("/hls/seg0.ts")) {
                            val segBytes = upstreamPayload.copyOfRange(0, 512)
                            val hdr = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: video/mp2t\r\n" +
                                "Content-Length: ${segBytes.size}\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(hdr.toByteArray())
                            if (!reqLine.startsWith("HEAD")) out.write(segBytes)
                        } else if (reqLine.contains("/bad-html")) {
                            val html = "<html>blocked</html>".toByteArray()
                            val hdr = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: text/html; charset=utf-8\r\n" +
                                "Content-Length: ${html.size}\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(hdr.toByteArray())
                            out.write(html)
                        } else if (range != null && range.startsWith("bytes=")) {
                            val nums = range.removePrefix("bytes=").split("-")
                            val start = nums[0].toInt()
                            val rawEnd = nums.getOrNull(1)?.takeIf { it.isNotEmpty() }?.toInt()
                                ?: (payload.size - 1)
                            val end = rawEnd.coerceAtMost(payload.size - 1)
                            val slice = payload.copyOfRange(start, end + 1)
                            val hdr = "HTTP/1.1 206 Partial Content\r\n" +
                                "Content-Type: video/mp4\r\n" +
                                "Accept-Ranges: bytes\r\n" +
                                "Content-Range: bytes $start-$end/${payload.size}\r\n" +
                                "Content-Length: ${slice.size}\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(hdr.toByteArray())
                            if (!reqLine.startsWith("HEAD")) out.write(slice)
                        } else {
                            val hdr = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: video/mp4\r\n" +
                                "Accept-Ranges: bytes\r\n" +
                                "Content-Length: ${payload.size}\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(hdr.toByteArray())
                            if (!reqLine.startsWith("HEAD")) out.write(payload)
                        }
                        out.flush()
                    }
                } catch (_: Exception) {
                    if (upstreamServer.isClosed) break
                }
            }
        }
    }

    @After
    fun tearDown() {
        runCatching { upstreamServer.close() }
        proxy.stop()
        tempCoversDir.deleteRecursively()
    }

    @Test
    fun streamsFullAnd206RangeWithoutWritingVideoToDisk() {
        val upstreamUrl = "http://127.0.0.1:${upstreamServer.localPort}/video.mp4"
        val proxyUrl = proxy.register(listOf(upstreamUrl), "video/mp4", cookieHeader = null)

        client.newCall(Request.Builder().url(proxyUrl).build()).execute().use { resp ->
            assertEquals(200, resp.code)
            assertEquals("video/mp4", resp.header("Content-Type"))
            assertEquals("bytes", resp.header("Accept-Ranges"))
            assertEquals("*", resp.header("Access-Control-Allow-Origin"))
            assertArrayEquals(upstreamPayload, resp.body!!.bytes())
        }

        val rangeReq = Request.Builder()
            .url(proxyUrl)
            .header("Range", "bytes=100-599")
            .build()
        client.newCall(rangeReq).execute().use { resp ->
            assertEquals(206, resp.code)
            assertEquals("bytes 100-599/4096", resp.header("Content-Range"))
            assertArrayEquals(upstreamPayload.copyOfRange(100, 600), resp.body!!.bytes())
        }

        assertEquals(0, tempCoversDir.listFiles()?.size ?: 0)
    }

    @Test
    fun servesCachedCoverAndBlocksPathTraversal() {
        val fakeJpg = ByteArray(1024) { (it % 127).toByte() }
        File(tempCoversDir, "7400000000000000101.jpg").writeBytes(fakeJpg)

        val okReq = Request.Builder()
            .url("${proxy.baseUrl}/covers/7400000000000000101.jpg")
            .build()
        client.newCall(okReq).execute().use { resp ->
            assertEquals(200, resp.code)
            assertEquals("image/jpeg", resp.header("Content-Type"))
            assertArrayEquals(fakeJpg, resp.body!!.bytes())
        }

        val badReq = Request.Builder()
            .url("${proxy.baseUrl}/covers/..%2Fsecret.jpg")
            .build()
        client.newCall(badReq).execute().use { resp ->
            assertTrue(resp.code == 400 || resp.code == 404)
        }
    }

    @Test
    fun skipsHtmlStubUrlAndFallsBackToValidVideoStream() {
        val badUrl = "http://127.0.0.1:${upstreamServer.localPort}/bad-html"
        val goodUrl = "http://127.0.0.1:${upstreamServer.localPort}/video.mp4"
        val proxyUrl = proxy.register(listOf(badUrl, goodUrl), "video/mp4", cookieHeader = null)

        client.newCall(Request.Builder().url(proxyUrl).build()).execute().use { resp ->
            assertEquals(200, resp.code)
            assertEquals("video/mp4", resp.header("Content-Type"))
            assertArrayEquals(upstreamPayload, resp.body!!.bytes())
        }
    }

    @Test
    fun warmStreamCachesHeadAndServesRangeFromMemoryWithoutSecondUpstreamHit() {
        val upstreamUrl = "http://127.0.0.1:${upstreamServer.localPort}/video.mp4"
        val key = "v_7400000000000000201"
        val proxyUrl = proxy.registerForKey(key, listOf(upstreamUrl), "video/mp4", cookieHeader = null)

        assertTrue(proxy.warmStreamSync(key))
        assertTrue(proxy.isBuffered(key))
        assertEquals(1, upstreamHits.get())

        val req = Request.Builder()
            .url(proxyUrl)
            .header("Range", "bytes=0-1023")
            .build()
        client.newCall(req).execute().use { resp ->
            assertEquals(206, resp.code)
            assertEquals("bytes 0-1023/4096", resp.header("Content-Range"))
            assertArrayEquals(upstreamPayload.copyOfRange(0, 1024), resp.body!!.bytes())
        }
        // 完全命中 RAM 缓冲，不再访问上游网络
        assertEquals(1, upstreamHits.get())
        assertEquals(0, tempCoversDir.listFiles()?.size ?: 0)
    }

    @Test
    fun servesOpenEndedRangeBySplicingRamHeadWithUpstreamTail() {
        val upstreamUrl = "http://127.0.0.1:${upstreamServer.localPort}/large.mp4"
        val key = "v_7400000000000000202"
        val proxyUrl = proxy.registerForKey(key, listOf(upstreamUrl), "video/mp4", cookieHeader = null)

        assertTrue(proxy.warmStreamSync(key))
        assertEquals(1, upstreamHits.get())
        assertEquals("bytes=0-32767", recordedRanges.last())

        val req = Request.Builder()
            .url(proxyUrl)
            .header("Range", "bytes=0-")
            .build()
        client.newCall(req).execute().use { resp ->
            assertEquals(206, resp.code)
            assertEquals("bytes 0-${largePayload.size - 1}/${largePayload.size}", resp.header("Content-Range"))
            assertArrayEquals(largePayload, resp.body!!.bytes())
        }
        // 上游续传必须精准从首段末尾 32768 开始，绝不重复下载首段
        assertEquals(2, upstreamHits.get())
        assertEquals("bytes=32768-", recordedRanges.last())
    }

    @Test
    fun lruMemoryCacheEvictsOldestEntriesWhenExceedingBudget() {
        val smallProxy = LocalMediaProxy(
            coversDir = tempCoversDir,
            maxCacheBytes = 64 * 1024L,
            headPrefetchBytes = 32 * 1024,
            tailMoovBytes = 0
        )
        smallProxy.start()
        try {
            val base = "http://127.0.0.1:${upstreamServer.localPort}"
            smallProxy.registerForKey("v_1", listOf("$base/large1.mp4"), "video/mp4", null)
            smallProxy.registerForKey("v_2", listOf("$base/large2.mp4"), "video/mp4", null)
            smallProxy.registerForKey("v_3", listOf("$base/large3.mp4"), "video/mp4", null)

            assertTrue(smallProxy.warmStreamSync("v_1"))
            assertTrue(smallProxy.warmStreamSync("v_2"))
            assertTrue(smallProxy.warmStreamSync("v_3"))

            assertTrue(smallProxy.cachedBytes() <= 64 * 1024L)
            assertFalse(smallProxy.isBuffered("v_1"))
            assertTrue(smallProxy.isBuffered("v_2"))
            assertTrue(smallProxy.isBuffered("v_3"))
        } finally {
            smallProxy.stop()
        }
    }

    @Test
    fun servesHeyboxCoverByPrefixedId() {
        val coverBytes = ByteArray(1024) { 0x5A }
        File(tempCoversDir, "heybox_987654321.jpg").writeBytes(coverBytes)
        val wideBytes = ByteArray(1024) { 0x3C }
        File(tempCoversDir, "7400000000000000333_wide.jpg").writeBytes(wideBytes)

        val url = "${proxy.baseUrl}/covers/heybox_987654321.jpg"
        client.newCall(Request.Builder().url(url).build()).execute().use { resp ->
            assertEquals(200, resp.code)
            assertEquals("image/jpeg", resp.header("Content-Type"))
            assertArrayEquals(coverBytes, resp.body!!.bytes())
        }

        val wideUrl = "${proxy.baseUrl}/covers/7400000000000000333_wide.jpg"
        client.newCall(Request.Builder().url(wideUrl).build()).execute().use { resp ->
            assertEquals(200, resp.code)
            assertEquals("image/jpeg", resp.header("Content-Type"))
            assertArrayEquals(wideBytes, resp.body!!.bytes())
        }
    }

    @Test
    fun rewritesHlsManifestAndStreamsSegmentsZeroDisk() {
        val manifestUrl = "http://127.0.0.1:${upstreamServer.localPort}/hls/index.m3u8"
        val key = "v_heybox_11223344"
        val proxyUrl = proxy.registerForKey(
            key = key,
            urls = listOf(manifestUrl),
            defaultMime = "application/vnd.apple.mpegurl",
            cookieHeader = null,
            referer = LocalMediaProxy.DEFAULT_HEYBOX_REFERER,
            cookieDomains = LocalMediaProxy.DEFAULT_HEYBOX_COOKIE_DOMAINS
        )

        // HLS 不做单文件二进制首段预热
        assertFalse(proxy.warmStreamSync(key))

        val rewrittenText = client.newCall(Request.Builder().url(proxyUrl).build()).execute().use { resp ->
            assertEquals(200, resp.code)
            assertTrue(resp.header("Content-Type")!!.contains("mpegurl"))
            resp.body!!.string()
        }

        val lines = rewrittenText.lines().map { it.trim() }
        val keyLine = lines.first { it.startsWith("#EXT-X-KEY:") }
        assertTrue(keyLine.contains("URI=\"http://127.0.0.1:${proxy.port}/hls/"))
        val segLine = lines.first { it.startsWith("http://127.0.0.1:${proxy.port}/hls/") }
        assertTrue(segLine.contains("seg0.ts"))

        client.newCall(Request.Builder().url(segLine).build()).execute().use { resp ->
            assertEquals(200, resp.code)
            assertEquals("video/mp2t", resp.header("Content-Type"))
            assertArrayEquals(upstreamPayload.copyOfRange(0, 512), resp.body!!.bytes())
        }

        val keyUriStart = keyLine.indexOf("URI=\"") + 5
        val keyUri = keyLine.substring(keyUriStart, keyLine.indexOf('"', keyUriStart))
        client.newCall(Request.Builder().url(keyUri).build()).execute().use { resp ->
            assertEquals(200, resp.code)
            assertEquals("0123456789abcdef", resp.body!!.string())
        }
        // 全程零落盘
        assertEquals(0, tempCoversDir.listFiles()?.size ?: 0)
    }
}
