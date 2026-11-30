package com.github.manager

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.*
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max

object FastDownloader {
    private const val THREAD_COUNT = 8
    private const val NOTIFICATION_ID_BASE = 1000

    @Volatile
    var notifyDownloadDone: Boolean = true

    suspend fun download(
        context: Context,
        originalUrl: String,
        fileName: String,
        originalToken: String
    ) = withContext(Dispatchers.IO) {
        val safeFileName = fileName
            .replace(Regex("[/\\\\:*?\"<>|]"), "_")
            .trim()
            .takeIf { it.isNotBlank() } ?: "download_${System.currentTimeMillis()}"
        DebugLog.info("download", "开始下载: $safeFileName url=$originalUrl")

        val notificationManager = NotificationManagerCompat.from(context)
        val channelId = "fast_download_channel"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId, "快速下载", NotificationManager.IMPORTANCE_LOW
            )
            notificationManager.createNotificationChannel(channel)
        }

        val notifyId = NOTIFICATION_ID_BASE + (Math.abs(safeFileName.hashCode()) % 10000)
        var currentNotifyId = notifyId
        var lastAccent = -1 // 记录上一次的颜色
        val accent = ThemeUtils.accentFromPrefs(context)
        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_notification)
            // 通知图标着色跟随当前主题强调色；未保存时兜底品牌纯紫
            .setColor(accent)
            // 主动提供主题色大图，覆盖系统回退的旧 launcher 缓存图标
            .setLargeIcon(NotificationIcons.largeIconBitmap(context, accent))
            .setContentTitle("正在下载: $safeFileName")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setOnlyAlertOnce(true)

        fun updateNotification(buildAction: NotificationCompat.Builder.() -> Unit) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                // 👇 新增：每次更新通知，都重新读取最新主题色，强制覆盖大图标
                val latestAccent = ThemeUtils.accentFromPrefs(context)
                builder.setColor(latestAccent)
                builder.setLargeIcon(NotificationIcons.largeIconBitmap(context, latestAccent))
                builder.buildAction()
                
                // 👇 核心破缓存：如果颜色变了，强制取消旧通知并更换全新的 ID
                if (lastAccent != latestAccent) {
                    notificationManager.cancel(currentNotifyId)
                    if (lastAccent != -1) {
                        // 利用当前颜色的哈希值作为新 ID 偏移量，确保每次变色 ID 都不同
                        currentNotifyId = notifyId + (latestAccent and 0xFFFFFF)
                    }
                    lastAccent = latestAccent
                }
                notificationManager.notify(currentNotifyId, builder.build())
            }
        }

        updateNotification {
            setProgress(100, 0, true)
            setContentText("解析下载地址...")
        }

        try {
            // 1. Resolve URL
            var currentUrl = originalUrl
            var currentToken = originalToken
            var hops = 0
            var contentLength = -1L
            var acceptRanges = false

            while (hops < 5) {
                val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                    val host = URL(currentUrl).host
                    if (currentToken.isNotBlank() && (host == "api.github.com" || host == "raw.githubusercontent.com")) {
                        setRequestProperty("Authorization", "Bearer $currentToken")
                    }
                    if (host == "api.github.com" && currentUrl.contains("/releases/assets/")) {
                        setRequestProperty("Accept", "application/octet-stream")
                    }
                    setRequestProperty("User-Agent", "GitHub Manager Android/FastDownloader")
                    instanceFollowRedirects = false
                    requestMethod = "GET"
                    connectTimeout = 20_000
                    readTimeout = 20_000
                }
                conn.connect()
                val code = conn.responseCode
                val location = conn.getHeaderField("Location")
                
                if (code in 301..308 && !location.isNullOrBlank()) {
                    val isGitHubApi = location.startsWith("https://api.github.com")
                    currentToken = if (isGitHubApi) currentToken else ""
                    currentUrl = location
                    hops++
                    conn.disconnect()
                } else if (code == 200 || code == 206) {
                    val lenHeader = conn.getHeaderField("Content-Length")
                    if (!lenHeader.isNullOrBlank()) {
                        contentLength = lenHeader.toLongOrNull() ?: -1L
                    }
                    val rangeHeader = conn.getHeaderField("Accept-Ranges")
                    acceptRanges = rangeHeader?.equals("bytes", ignoreCase = true) == true
                    conn.disconnect()
                    break
                } else {
                    conn.disconnect()
                    throw Exception("意外状态码: $code")
                }
            }

            val cacheFile = File(context.cacheDir, safeFileName)
            val metaFile = File(context.cacheDir, "$safeFileName.meta")

            // Multi-thread with resume
            if (contentLength > 0 && acceptRanges) {
                // Check meta file
                var isResume = false
                if (metaFile.exists()) {
                    val savedLength = metaFile.readText().toLongOrNull() ?: -1L
                    if (savedLength == contentLength) {
                        isResume = true
                    }
                }

                if (!isResume) {
                    // Clean up old chunks and files
                    if (cacheFile.exists()) cacheFile.delete()
                    for (i in 0 until THREAD_COUNT) {
                        val chunkFile = File(context.cacheDir, "$safeFileName.part$i")
                        if (chunkFile.exists()) chunkFile.delete()
                    }
                    metaFile.writeText(contentLength.toString())
                }

                val chunkSize = contentLength / THREAD_COUNT
                val downloadedBytes = AtomicLong(0)
                
                // Calculate already downloaded bytes
                for (i in 0 until THREAD_COUNT) {
                    val chunkFile = File(context.cacheDir, "$safeFileName.part$i")
                    if (chunkFile.exists()) {
                        val end = if (i == THREAD_COUNT - 1) contentLength - 1 else (i + 1) * chunkSize - 1
                        val start = i * chunkSize
                        val expected = end - start + 1
                        if (chunkFile.length() > expected) {
                            chunkFile.delete() // Invalid size, restart chunk
                        } else {
                            downloadedBytes.addAndGet(chunkFile.length())
                        }
                    }
                }

                var lastBytes = downloadedBytes.get()
                var lastTime = System.currentTimeMillis()

                val progressJob = launch {
                    while (isActive) {
                        delay(1000)
                        val currentBytes = downloadedBytes.get()
                        val now = System.currentTimeMillis()
                        val speed = (currentBytes - lastBytes) * 1000 / max(1, now - lastTime)
                        lastBytes = currentBytes
                        lastTime = now
                        val progress = (currentBytes * 100 / contentLength).toInt()
                        val speedStr = formatBytes(speed) + "/s"
                        updateNotification {
                            setProgress(100, progress, false)
                            setContentText("$speedStr - 已下载 ${progress}%")
                        }
                    }
                }

                coroutineScope {
                    val deferreds = (0 until THREAD_COUNT).map { i ->
                        async(Dispatchers.IO) {
                            val start = i * chunkSize
                            val end = if (i == THREAD_COUNT - 1) contentLength - 1 else (i + 1) * chunkSize - 1
                            val chunkFile = File(context.cacheDir, "$safeFileName.part$i")
                            downloadChunk(currentUrl, currentToken, start, end, chunkFile, downloadedBytes)
                        }
                    }
                    deferreds.awaitAll()
                }
                progressJob.cancel()

                // Merge chunks
                updateNotification {
                    setProgress(100, 100, true)
                    setContentText("正在合并文件...")
                }
                
                if (cacheFile.exists()) cacheFile.delete()
                FileOutputStream(cacheFile).use { output ->
                    for (i in 0 until THREAD_COUNT) {
                        val chunkFile = File(context.cacheDir, "$safeFileName.part$i")
                        if (chunkFile.exists()) {
                            FileInputStream(chunkFile).use { input ->
                                input.copyTo(output)
                            }
                            chunkFile.delete()
                        }
                    }
                }
                metaFile.delete()
            } else {
                // Single thread fallback
                if (!acceptRanges) {
                    if (cacheFile.exists()) cacheFile.delete()
                    if (metaFile.exists()) metaFile.delete()
                }
                
                updateNotification {
                    setProgress(100, 0, contentLength <= 0)
                    setContentText("单线程下载中...")
                }
                downloadSingle(currentUrl, currentToken, cacheFile, contentLength) { current, total ->
                    if (total > 0) {
                        val progress = (current * 100 / total).toInt()
                        updateNotification {
                            setProgress(100, progress, false)
                            setContentText("已下载: ${formatBytes(current)}")
                        }
                    }
                }
            }

            updateNotification {
                setProgress(100, 100, true)
                setContentText("正在保存到下载目录...")
            }

            val finalUri = moveToDownloads(context, cacheFile, safeFileName)
            DebugLog.info("download", "下载完成: $safeFileName -> $finalUri")
            cacheFile.delete()

            val ext = File(safeFileName).extension.lowercase()
            var mimeType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
            if (mimeType == null) {
                if (ext == "apk") mimeType = "application/vnd.android.package-archive"
                else mimeType = "*/*"
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(finalUri, mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val pendingIntent = PendingIntent.getActivity(context, currentNotifyId, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

            if (notifyDownloadDone) {
                updateNotification {
                    setContentTitle("下载完成: $safeFileName")
                    setContentText("点击打开")
                    setProgress(0, 0, false)
                    setOngoing(false)
                    setSmallIcon(R.drawable.ic_notification)
                    setContentIntent(pendingIntent)
                    setAutoCancel(true)
                }
            } else {
                notificationManager.cancel(currentNotifyId)
            }

            withContext(Dispatchers.Main) {
                Toast.makeText(context, "$safeFileName 下载完成", Toast.LENGTH_SHORT).show()
            }

        } catch (e: Exception) {
            e.printStackTrace()
            DebugLog.error("download", "下载异常: $safeFileName — ${e.message}")

            val resumeIntent = Intent(context, MainActivity::class.java).apply {
                action = "ACTION_RESUME_DOWNLOAD"
                putExtra("url", originalUrl)
                putExtra("fileName", fileName)
                putExtra("token", originalToken)
                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            val resumePendingIntent = PendingIntent.getActivity(context, currentNotifyId, resumeIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

            updateNotification {
                setContentTitle("下载暂停: $safeFileName")
                setContentText("网络问题，再次点击下载可继续: ${e.message}")
                setProgress(0, 0, false)
                setOngoing(false)
                setSmallIcon(R.drawable.ic_notification)
                setContentIntent(resumePendingIntent)
                setAutoCancel(true)
            }
            withContext(Dispatchers.Main) {
                Toast.makeText(context, "下载异常，已暂停: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun downloadChunk(url: String, token: String, start: Long, end: Long, file: File, downloadedBytes: AtomicLong) {
        val expectedSize = end - start + 1
        var currentStart = start + file.length()
        
        if (file.length() == expectedSize) {
            return // Already downloaded
        }
        
        var retryCount = 0
        val maxRetries = 20
        var retryDelay = 2000L
        
        while (currentStart <= end) {
            try {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    val host = URL(url).host
                    if (token.isNotBlank() && (host == "api.github.com" || host == "raw.githubusercontent.com")) {
                        setRequestProperty("Authorization", "Bearer $token")
                    }
                    if (host == "api.github.com" && url.contains("/releases/assets/")) {
                        setRequestProperty("Accept", "application/octet-stream")
                    }
                    setRequestProperty("Range", "bytes=$currentStart-$end")
                    setRequestProperty("User-Agent", "GitHub Manager Android/FastDownloader")
                    connectTimeout = 30000
                    readTimeout = 30000
                }
                conn.connect()
                val code = conn.responseCode
                if (code != 206 && code != 200) {
                    if (code == 416) {
                        return
                    }
                    throw Exception("Chunk error code: $code")
                }
                
                conn.inputStream.use { input ->
                    FileOutputStream(file, true).use { output ->
                        val buffer = ByteArray(65536) // 64KB buffer
                        var read: Int
                        while (input.read(buffer).also { read = it } != -1) {
                            output.write(buffer, 0, read)
                            downloadedBytes.addAndGet(read.toLong())
                            currentStart += read
                            retryCount = 0
                            retryDelay = 2000L
                        }
                    }
                }
            } catch (e: Exception) {
                retryCount++
                if (retryCount >= maxRetries) {
                    throw Exception("网络连接超时")
                }
                Thread.sleep(retryDelay)
                retryDelay = (retryDelay * 1.5).toLong().coerceAtMost(10000L)
            }
        }
    }

    private fun downloadSingle(url: String, token: String, file: File, totalLength: Long, onProgress: (Long, Long) -> Unit) {
        val maxRetries = 20
        var retryCount = 0
        var retryDelay = 2000L
        
        while (retryCount < maxRetries) {
            try {
                var currentStart = file.length()
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    val host = URL(url).host
                    if (token.isNotBlank() && (host == "api.github.com" || host == "raw.githubusercontent.com")) {
                        setRequestProperty("Authorization", "Bearer $token")
                    }
                    if (host == "api.github.com" && url.contains("/releases/assets/")) {
                        setRequestProperty("Accept", "application/octet-stream")
                    }
                    if (currentStart > 0 && totalLength > 0) {
                        setRequestProperty("Range", "bytes=$currentStart-")
                    }
                    setRequestProperty("User-Agent", "GitHub Manager Android/FastDownloader")
                    connectTimeout = 30000
                    readTimeout = 30000
                }
                conn.connect()
                val code = conn.responseCode
                if (code != 200 && code != 206) {
                    if (code == 416) return
                    throw Exception("Download error code: $code")
                }
                
                if (code == 200 && currentStart > 0) {
                    file.delete()
                    currentStart = 0
                }

                conn.inputStream.use { input ->
                    FileOutputStream(file, true).use { output ->
                        val buffer = ByteArray(65536)
                        var read: Int
                        var lastTime = System.currentTimeMillis()
                        while (input.read(buffer).also { read = it } != -1) {
                            output.write(buffer, 0, read)
                            currentStart += read
                            retryCount = 0
                            retryDelay = 2000L
                            
                            val now = System.currentTimeMillis()
                            if (now - lastTime > 500) {
                                onProgress(currentStart, totalLength)
                                lastTime = now
                            }
                        }
                    }
                }
                return
            } catch (e: Exception) {
                retryCount++
                if (retryCount >= maxRetries) {
                    throw Exception("网络连接超时")
                }
                Thread.sleep(retryDelay)
                retryDelay = (retryDelay * 1.5).toLong().coerceAtMost(10000L)
            }
        }
    }

    private fun moveToDownloads(context: Context, source: File, fileName: String): Uri {
        val resolver = context.contentResolver
        val ext = File(fileName).extension.lowercase()
        var mimeType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
        if (mimeType == null) {
            if (ext == "apk") mimeType = "application/vnd.android.package-archive"
            else mimeType = "application/octet-stream"
        }
        
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // 重名追加后缀；insert 撞 files._data 唯一约束(2067)时由共享函数换名自愈重试
            val (_, uri) = MediaStoreDownloads.insertWithConflictRetry(
                resolver, fileName, mimeType, context.packageName
            ) {
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            }
            // 写流失败必须回滚刚插入的 files 记录，否则留下指向不存在路径的空行，
            // 后续同名 insert 会被 files._data 唯一约束(2067)拒绝且上层查询不可见。
            var written = false
            try {
                resolver.openOutputStream(uri)?.use { output ->
                    FileInputStream(source).use { input ->
                        input.copyTo(output)
                    }
                } ?: throw IOException("无法打开下载输出流: $uri")
                written = true
            } finally {
                if (!written) {
                    runCatching { resolver.delete(uri, null, null) }
                }
            }
            return uri
        } else {
            val destDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            if (!destDir.exists()) destDir.mkdirs()
            val destFile = File(destDir, fileName)
            source.copyTo(destFile, overwrite = true)
            return FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", destFile)
        }
    }

    private fun formatBytes(bytes: Long): String {
        if (bytes < 1024) return "$bytes B"
        val exp = (Math.log(bytes.toDouble()) / Math.log(1024.0)).toInt()
        val pre = "KMGTPE"[exp - 1]
        return String.format("%.1f %cB", bytes / Math.pow(1024.0, exp.toDouble()), pre)
    }
}
