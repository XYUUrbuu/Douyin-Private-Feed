package com.xyuurbuu.douyinprivatefeed

import android.content.Context

object DouyinScripts {
    const val DOUYIN_DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"

    const val DOUYIN_MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

    private var syncInitCache: String? = null
    private var extractCache: String? = null
    private var resolverInitCache: String? = null
    private var heyboxSyncInitCache: String? = null
    private var heyboxExtractCache: String? = null
    private var heyboxResolverInitCache: String? = null

    fun syncInit(context: Context): String {
        return syncInitCache ?: readAsset(context, "scripts/sync_init.js").also { syncInitCache = it }
    }

    fun extract(context: Context): String {
        return extractCache ?: readAsset(context, "scripts/extract.js").also { extractCache = it }
    }

    fun resolverInit(context: Context): String {
        return resolverInitCache ?: readAsset(context, "scripts/resolver_init.js").also { resolverInitCache = it }
    }

    fun heyboxSyncInit(context: Context): String {
        return heyboxSyncInitCache
            ?: readAsset(context, "scripts/heybox_sync_init.js").also { heyboxSyncInitCache = it }
    }

    fun heyboxExtract(context: Context): String {
        return heyboxExtractCache
            ?: readAsset(context, "scripts/heybox_extract.js").also { heyboxExtractCache = it }
    }

    fun heyboxResolverInit(context: Context): String {
        return heyboxResolverInitCache
            ?: readAsset(context, "scripts/heybox_resolver_init.js").also { heyboxResolverInitCache = it }
    }

    private fun readAsset(context: Context, path: String): String {
        return context.assets.open(path).bufferedReader(Charsets.UTF_8).use { it.readText() }
    }
}
