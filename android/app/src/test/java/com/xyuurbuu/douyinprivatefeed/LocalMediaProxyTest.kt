package com.xyuurbuu.douyinprivatefeed

import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.file.Files
import kotlin.concurrent.thread

class LocalMediaProxyTest {

    private lateinit var tempCoversDir: File
    private lateinit var proxy: LocalMediaProxy
    private lateinit var upstreamServer: ServerSocket
    private lateinit var upstreamPayload: ByteArray
    private val client = OkHttpClient()

    @Before
    fun setUp() {
        tempCoversDir = Files.createTempDirectory("dpf-covers-test").toFile()
        proxy = LocalMediaProxy(tempCoversDir)
        proxy.start()

        upstreamPayload = ByteArray(4096) { i -> (i % 251).toByte() }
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
                        val out = s.getOutputStream()
                        if (reqLine.contains("/bad-html")) {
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
                            val end = nums.getOrNull(1)?.takeIf { it.isNotEmpty() }?.toInt()
                                ?: (upstreamPayload.size - 1)
                            val slice = upstreamPayload.copyOfRange(start, end + 1)
                            val hdr = "HTTP/1.1 206 Partial Content\r\n" +
                                "Content-Type: video/mp4\r\n" +
                                "Accept-Ranges: bytes\r\n" +
                                "Content-Range: bytes $start-$end/${upstreamPayload.size}\r\n" +
                                "Content-Length: ${slice.size}\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(hdr.toByteArray())
                            if (!reqLine.startsWith("HEAD")) out.write(slice)
                        } else {
                            val hdr = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: video/mp4\r\n" +
                                "Accept-Ranges: bytes\r\n" +
                                "Content-Length: ${upstreamPayload.size}\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(hdr.toByteArray())
                            if (!reqLine.startsWith("HEAD")) out.write(upstreamPayload)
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

        // 1. Full GET -> 200 OK
        client.newCall(Request.Builder().url(proxyUrl).build()).execute().use { resp ->
            assertEquals(200, resp.code)
            assertEquals("video/mp4", resp.header("Content-Type"))
            assertEquals("bytes", resp.header("Accept-Ranges"))
            assertEquals("*", resp.header("Access-Control-Allow-Origin"))
            assertArrayEquals(upstreamPayload, resp.body!!.bytes())
        }

        // 2. Range GET -> 206 Partial Content (exact 500 bytes)
        val rangeReq = Request.Builder()
            .url(proxyUrl)
            .header("Range", "bytes=100-599")
            .build()
        client.newCall(rangeReq).execute().use { resp ->
            assertEquals(206, resp.code)
            assertEquals("bytes 100-599/4096", resp.header("Content-Range"))
            assertArrayEquals(upstreamPayload.copyOfRange(100, 600), resp.body!!.bytes())
        }

        // 3. Confirm zero local video files written to disk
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
}
