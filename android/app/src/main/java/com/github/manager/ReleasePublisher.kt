package com.github.manager

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * 把本地文件上传为 GitHub Release Asset。
 *
 * 浏览器（含 WebView）无法直传 uploads.github.com —— 该域不支持 CORS 预检，
 * 因此由产物页把本地文件分块交给原生层、落盘后再用原生 HTTP 上传。
 */
object ReleasePublisher {
    data class Result(
        val success: Boolean,
        val message: String,
        val assetName: String,
        val browserDownloadUrl: String = "",
    )

    /** 上传已落盘的临时文件；token 为空直接失败，文件为空视为错误。 */
    suspend fun publishFile(
        uploadUrl: String,
        fileName: String,
        mimeType: String,
        source: File,
        token: String,
    ): Result = withContext(Dispatchers.IO) {
        if (token.isBlank()) return@withContext Result(false, "缺少 GitHub Token", fileName)
        try {
            if (source.length() <= 0L) throw IOException("文件内容为空")
            uploadAsset(uploadUrl, token, source, fileName, mimeType)
        } catch (e: Exception) {
            Result(false, e.message ?: "上传失败", fileName)
        }
    }

    private fun uploadAsset(
        uploadUrl: String,
        token: String,
        file: File,
        fileName: String,
        mimeType: String = "application/octet-stream",
    ): Result {
        val contentType = mimeType.ifBlank { "application/octet-stream" }
        val conn = (URL(uploadUrl).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            requestMethod = "POST"
            doOutput = true
            setFixedLengthStreamingMode(file.length())
            connectTimeout = 30_000
            readTimeout = 180_000
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("Content-Type", contentType)
            setRequestProperty("User-Agent", "GitHubM-Android/ReleasePublisher")
        }
        conn.connect()
        FileInputStream(file).buffered().use { input ->
            conn.outputStream.buffered().use { output ->
                input.copyTo(output, 64 * 1024)
            }
        }
        val code = conn.responseCode
        val response = (if (code in 200..299) conn.inputStream else conn.errorStream)
            ?.bufferedReader()?.use { it.readText() }.orEmpty()
        conn.disconnect()
        if (code !in 200..299) {
            throw IOException("上传失败 HTTP $code${if (response.isBlank()) "" else "：${response.take(300)}"}")
        }
        val downloadUrl = Regex("\"browser_download_url\"\\s*:\\s*\"([^\"]+)\"")
            .find(response)?.groupValues?.getOrNull(1).orEmpty()
        return Result(true, "上传成功", fileName, downloadUrl)
    }
}
