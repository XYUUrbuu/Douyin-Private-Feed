package com.xyuurbuu.douyinprivatefeed

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class AppStorage(private val context: Context) {
    val dataDir: File = context.filesDir
    val videosFile: File = File(dataDir, "videos.json")
    val categoriesFile: File = File(dataDir, "categories.json")
    val appStateFile: File = File(dataDir, "app_state.json")
    val coversDir: File = File(dataDir, "covers").apply { mkdirs() }

    private val fileLock = Any()

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    fun sanitizeAwemeId(raw: String): String {
        val trimmed = raw.trim()
        if (!isValidVideoId(trimmed)) {
            throw IllegalArgumentException("无效的作品 ID: $raw")
        }
        return trimmed
    }

    companion object {
        fun isValidVideoId(raw: String): Boolean {
            val s = raw.trim()
            if (s.isEmpty() || s.length > 48) return false
            if (s.startsWith("heybox_")) {
                val tail = s.removePrefix("heybox_")
                return tail.isNotEmpty() && tail.length <= 32 &&
                    tail.all { it in '0'..'9' || it in 'a'..'z' || it in 'A'..'Z' }
            }
            return s.length <= 32 && s.all { it in '0'..'9' }
        }
    }

    fun loadVideosJson(): String = synchronized(fileLock) {
        if (!videosFile.exists()) return "[]"
        val raw = videosFile.readText(Charsets.UTF_8)
        val arr = try {
            JSONArray(raw)
        } catch (_: Exception) {
            return "[]"
        }
        // 自动校验本地封面是否存在，避免缓存被清理后出现失效路径
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val awemeId = obj.optString("aweme_id", "").trim()
            val localRel = obj.optString("cover_local", "").trim()
            if (localRel.isNotEmpty()) {
                val target = File(dataDir, localRel.removePrefix("/"))
                if (!target.exists() || target.length() < 256) {
                    obj.remove("cover_local")
                }
            } else if (isValidVideoId(awemeId)) {
                val candidate = File(coversDir, "$awemeId.jpg")
                if (candidate.exists() && candidate.length() >= 256) {
                    obj.put("cover_local", "covers/$awemeId.jpg")
                }
            }
            val localWideRel = obj.optString("cover_wide_local", "").trim()
            if (localWideRel.isNotEmpty()) {
                val targetWide = File(dataDir, localWideRel.removePrefix("/"))
                if (!targetWide.exists() || targetWide.length() < 256) {
                    obj.remove("cover_wide_local")
                }
            } else if (isValidVideoId(awemeId)) {
                val candidateWide = File(coversDir, "${awemeId}_wide.jpg")
                if (candidateWide.exists() && candidateWide.length() >= 256) {
                    obj.put("cover_wide_local", "covers/${awemeId}_wide.jpg")
                }
            }
        }
        arr.toString()
    }

    fun saveVideosJson(videosArray: JSONArray) = synchronized(fileLock) {
        atomicWrite(videosFile, videosArray.toString(2))
    }

    fun loadCategoriesJson(): String = synchronized(fileLock) {
        if (!categoriesFile.exists()) return "[]"
        val raw = categoriesFile.readText(Charsets.UTF_8)
        try {
            JSONArray(raw).toString()
        } catch (_: Exception) {
            "[]"
        }
    }

    fun saveCategoriesJson(categoriesArray: JSONArray) = synchronized(fileLock) {
        val cleaned = JSONArray()
        val rootIds = HashSet<String>()

        // 第一遍：清理非法/自指 parent_id，收集所有一级分类 ID
        val normalizedList = ArrayList<JSONObject>(categoriesArray.length())
        for (i in 0 until categoriesArray.length()) {
            val obj = categoriesArray.optJSONObject(i) ?: continue
            val id = obj.optString("id", "").trim()
            if (id.isEmpty()) continue
            val copy = JSONObject(obj.toString())
            val parentRaw = if (copy.isNull("parent_id")) "" else copy.optString("parent_id", "").trim()
            if (parentRaw.isEmpty() || parentRaw == id) {
                copy.remove("parent_id")
                rootIds.add(id)
            } else {
                copy.put("parent_id", parentRaw)
            }
            normalizedList.add(copy)
        }

        // 第二遍：严格校验最多两级分类
        for (obj in normalizedList) {
            val parentId = if (obj.isNull("parent_id")) "" else obj.optString("parent_id", "").trim()
            if (parentId.isNotEmpty() && !rootIds.contains(parentId)) {
                throw IllegalArgumentException("最多支持两级分类，不能在二级分类下继续新建子分类")
            }
            cleaned.put(obj)
        }

        atomicWrite(categoriesFile, cleaned.toString(2))
    }

    fun loadAppStateJson(): String = synchronized(fileLock) {
        val state = if (!appStateFile.exists()) {
            JSONObject().apply {
                put("initialized", videosFile.exists())
                put("deleted_ids", JSONArray())
            }
        } else {
            val parsed = try {
                JSONObject(appStateFile.readText(Charsets.UTF_8))
            } catch (_: Exception) {
                JSONObject()
            }
            val initialized = parsed.optBoolean("initialized", false) || videosFile.exists()
            val rawDeleted = parsed.optJSONArray("deleted_ids") ?: JSONArray()
            val cleanedDeleted = JSONArray()
            val seen = HashSet<String>()
            for (i in 0 until rawDeleted.length()) {
                val id = rawDeleted.optString(i, "").trim()
                if (isValidVideoId(id) && seen.add(id)) {
                    cleanedDeleted.put(id)
                }
            }
            JSONObject().apply {
                put("initialized", initialized)
                put("deleted_ids", cleanedDeleted)
            }
        }
        state.toString()
    }

    fun saveAppStateJson(stateObj: JSONObject) = synchronized(fileLock) {
        val initialized = stateObj.optBoolean("initialized", false) || videosFile.exists()
        val rawDeleted = stateObj.optJSONArray("deleted_ids") ?: JSONArray()
        val cleanedDeleted = JSONArray()
        val seen = HashSet<String>()
        for (i in 0 until rawDeleted.length()) {
            val id = rawDeleted.optString(i, "").trim()
            if (isValidVideoId(id) && seen.add(id)) {
                cleanedDeleted.put(id)
            }
        }
        val normalized = JSONObject().apply {
            put("initialized", initialized)
            put("deleted_ids", cleanedDeleted)
        }
        atomicWrite(appStateFile, normalized.toString(2))
    }

    fun deleteVideoCover(awemeId: String): Boolean = synchronized(fileLock) {
        val cleanId = sanitizeAwemeId(awemeId)
        val dest = File(coversDir, "$cleanId.jpg")
        val destWide = File(coversDir, "${cleanId}_wide.jpg")
        val r1 = if (dest.exists()) dest.delete() else false
        if (destWide.exists()) destWide.delete()
        r1
    }

    fun deleteVideoCovers(awemeIds: List<String>): Int = synchronized(fileLock) {
        var removed = 0
        for (rawId in awemeIds) {
            val cleanId = runCatching { sanitizeAwemeId(rawId) }.getOrNull() ?: continue
            val dest = File(coversDir, "$cleanId.jpg")
            if (dest.exists() && dest.delete()) {
                removed += 1
            }
            val destWide = File(coversDir, "${cleanId}_wide.jpg")
            if (destWide.exists()) {
                destWide.delete()
            }
        }
        removed
    }

    suspend fun downloadSingleCover(
        awemeId: String,
        coverUrl: String,
        isWide: Boolean = false
    ): Pair<String, Boolean> =
        withContext(Dispatchers.IO) {
            val cleanId = sanitizeAwemeId(awemeId)
            val fileName = if (isWide) "${cleanId}_wide.jpg" else "$cleanId.jpg"
            val relPath = "covers/$fileName"
            val dest = File(coversDir, fileName)
            if (dest.exists() && dest.length() > 512) {
                return@withContext relPath to true
            }

            val trimmedUrl = coverUrl.trim()
            if (!trimmedUrl.startsWith("http://") && !trimmedUrl.startsWith("https://")) {
                throw IllegalArgumentException("封面地址不是有效的 HTTP(S) 链接")
            }

            val lowUrl = trimmedUrl.lowercase()
            val referer = if (cleanId.startsWith("heybox_") || lowUrl.contains("xiaoheihe") || lowUrl.contains("max-c.com")) {
                "https://www.xiaoheihe.cn/"
            } else {
                "https://www.douyin.com/"
            }
            val req = Request.Builder()
                .url(trimmedUrl)
                .header("User-Agent", DouyinScripts.DOUYIN_DESKTOP_UA)
                .header("Referer", referer)
                .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
                .build()

            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException("封面下载返回 HTTP ${resp.code}")
                }
                val bytes = resp.body?.bytes() ?: throw IllegalStateException("封面响应体为空")
                if (bytes.size < 256) {
                    throw IllegalStateException("封面文件内容异常偏小")
                }
                atomicWriteBytes(dest, bytes)
            }
            relPath to false
        }

    suspend fun downloadCoversBatch(
        tasks: List<Triple<String, String, Boolean>>,
        onProgress: (completed: Int, total: Int, awemeId: String, ok: Boolean) -> Unit
    ): JSONObject = coroutineScope {
        val total = tasks.size
        val downloaded = JSONArray()
        val failed = JSONArray()
        val skipped = AtomicInteger(0)
        if (total == 0) {
            return@coroutineScope JSONObject().apply {
                put("downloaded", downloaded)
                put("failed", failed)
                put("skipped", 0)
            }
        }

        val sem = Semaphore(4)
        val doneCounter = AtomicInteger(0)
        val results = tasks.map { (id, url, isWide) ->
            async(Dispatchers.IO) {
                sem.withPermit {
                    val outcome = runCatching { downloadSingleCover(id, url, isWide) }
                    val done = doneCounter.incrementAndGet()
                    onProgress(done, total, id, outcome.isSuccess)
                    Triple(id, isWide, outcome)
                }
            }
        }.awaitAll()

        for ((id, isWide, outcome) in results) {
            outcome.onSuccess { (relPath, wasSkipped) ->
                if (wasSkipped) skipped.incrementAndGet()
                downloaded.put(
                    JSONObject().apply {
                        put("aweme_id", id)
                        put("cover_local", relPath)
                        if (isWide) put("variant", "wide")
                    }
                )
            }.onFailure {
                failed.put(id)
            }
        }

        JSONObject().apply {
            put("downloaded", downloaded)
            put("failed", failed)
            put("skipped", skipped.get())
        }
    }

    suspend fun exportBackupJson(filename: String, content: String): String =
        withContext(Dispatchers.IO) {
            val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                .ifBlank { "douyin-private-backup.json" }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, "application/json")
                    put(
                        MediaStore.Downloads.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + "/DouyinPrivateFeed"
                    )
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("无法在系统下载目录创建备份文件")
                try {
                    resolver.openOutputStream(uri)?.use { out ->
                        out.write(content.toByteArray(Charsets.UTF_8))
                        out.flush()
                    } ?: throw IllegalStateException("无法写入备份输出流")
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                } catch (e: Exception) {
                    resolver.delete(uri, null, null)
                    throw e
                }
                "Download/DouyinPrivateFeed/$safeName"
            } else {
                val dir = File(
                    context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: dataDir,
                    "DouyinPrivateFeed"
                ).apply { mkdirs() }
                val dest = File(dir, safeName)
                atomicWrite(dest, content)
                dest.absolutePath
            }
        }

    private fun atomicWrite(target: File, content: String) {
        atomicWriteBytes(target, content.toByteArray(Charsets.UTF_8))
    }

    private fun atomicWriteBytes(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.tmp")
        FileOutputStream(tmp).use { fos ->
            fos.write(bytes)
            fos.flush()
            runCatching { fos.fd.sync() }
        }
        // POSIX 文件系统上 renameTo 可原子覆盖已有目标文件，绝不提前 delete() 制造丢库窗口
        if (!tmp.renameTo(target)) {
            FileOutputStream(target).use { fos ->
                fos.write(bytes)
                fos.flush()
                runCatching { fos.fd.sync() }
            }
            tmp.delete()
        }
    }
}
