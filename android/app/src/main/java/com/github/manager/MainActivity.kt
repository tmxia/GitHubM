package com.github.manager

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.NotificationCompat
import android.app.PendingIntent
import android.app.NotificationManager
import android.app.NotificationChannel
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.animation.ArgbEvaluator
import android.animation.ValueAnimator
import com.google.android.material.bottomnavigation.BottomNavigationView
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var splashOverlay: View
    private lateinit var bottomNav: BottomNavigationView
    private lateinit var bottomNavCustom: android.widget.LinearLayout
    private var customNavButtons: List<Pair<android.view.View, Int>> = emptyList()
    private var useCustomBottomNav = false
    private lateinit var bottomNavContainer: android.widget.LinearLayout
    private lateinit var navDivider: View
    private lateinit var navBarSpacer: View
    private lateinit var statusBarSpacer: View
    private var splashDismissed = false

    // ── 启动画面双条件门禁 ──────────────────────────────────────────
    /** true = 3s 最小展示时间已到 */
    private var splashMinTimeReached = false
    /** true = React 首屏已就绪（notifyReady 已回调） */
    private var webViewReadyReceived = false
    /** 启动画面专用 Handler：管理打字动画、光标闪烁、定时任务 */
    private val splashHandler = Handler(Looper.getMainLooper())
    /** 光标闪烁 Runnable，dismissSplash 时停止 */
    private var cursorBlinkRunnable: Runnable? = null

    // ── 底部导航：hash 路径 → 菜单项 ID 映射 ───────────────────────
    /**
     * HashRouter 路径前缀 → BottomNavigationView 菜单项 ID。
     * 使用前缀匹配，确保仓库详情等子页面也能正确高亮「仓库」Tab。
     * 顺序很重要：精确路径（"/"）必须排在最后，避免被子路径误命中。
     */
    /** lite 版标记：assets/lite.marker 存在时为精简版，隐藏 AI 相关入口。
     *  必须在 onCreate 中检测（attachBaseContext 之前 assets 不可用）。 */
    private var isLiteBuild: Boolean = false

    private val navPathMap: Map<String, Int> by lazy {
        buildMap {
        put("/repos", R.id.nav_repos)
        put("/search", R.id.nav_search)
        if (!isLiteBuild) put("/ai-assistant", R.id.nav_ai)
        put("/settings", R.id.nav_settings)
        put("/", R.id.nav_home)
        }
    }
    /** 当前激活的菜单项，避免重复导航 */
    private var currentNavItemId: Int = R.id.nav_home
    /** 当前底部导航栏选中色（由 notifyAccent 更新，随主题色方案变化） */
    private var currentAccentColor: Int = ThemeUtils.DEFAULT_BRAND_PURPLE  // 默认品牌纯紫，Web 回调后覆盖为当前主题色
    /** 当前是否为深色模式（用于 notifyAccent 确定未选中色；默认浅色） */
    private var darkTheme: Boolean = false
    /** 广播接收器是否已注册（防止 onDestroy 中 unregisterReceiver 二次崩溃） */


    // ── 文件上传 ────────────────────────────────────────────────────
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var cameraImageUri: Uri? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uris: Array<Uri>? = if (result.resultCode == RESULT_OK) {
            result.data?.let { data ->
                when {
                    data.clipData != null ->
                        Array(data.clipData!!.itemCount) { i ->
                            data.clipData!!.getItemAt(i).uri
                        }
                    data.data != null -> arrayOf(data.data!!)
                    else -> cameraImageUri?.let { arrayOf(it) }
                }
            }
        } else null
        fileChooserCallback?.onReceiveValue(uris)
        fileChooserCallback = null
    }

    // ── 按需权限：相机 ──────────────────────────────────────────────
    private var pendingFileChooserParams: WebChromeClient.FileChooserParams? = null
    private var pendingFilePathCallback: ValueCallback<Array<Uri>>? = null

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val params = pendingFileChooserParams
        val callback = pendingFilePathCallback
        pendingFileChooserParams = null
        pendingFilePathCallback = null
        if (params != null && callback != null) {
            if (granted) launchFileChooser(params, callback)
            else launchFileChooserWithoutCamera(params, callback)
        }
    }

    // ── 按需权限：写存储（仅 API 26–28） ───────────────────────────
    private var pendingDownloadUrl: String = ""
    private var pendingDownloadFileName: String = ""
    private var pendingDownloadToken: String = ""

    private val writeStoragePermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            Toast.makeText(this, "准备加速下载：$pendingDownloadFileName", Toast.LENGTH_SHORT).show()
            startDownloadService(pendingDownloadUrl, pendingDownloadFileName, pendingDownloadToken)
        } else {
            Toast.makeText(this, "存储权限被拒绝，无法保存文件", Toast.LENGTH_LONG).show()
        }
        pendingDownloadUrl = ""; pendingDownloadFileName = ""; pendingDownloadToken = ""
    }

    // ── 通知权限 ────────────────────────────────────────────────
    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            Toast.makeText(this, "通知权限已授予", Toast.LENGTH_SHORT).show()
            // 补发权限未授予时缓存的通知
            pendingCompileNotif?.let {
                NotificationGateway.tryNotify(this, it.runKey, it.title, it.body, it.deepLink)
            }
            pendingCompileNotif = null
        } else {
            Toast.makeText(this, "未授予通知权限，编译完成将无法提醒", Toast.LENGTH_SHORT).show()
        }
    }

    /** 权限未授予时暂存待发送的通知 */
    private data class PendingNotification(
        val runKey: String,
        val title: String,
        val body: String,
        val deepLink: String,
    )
    private var pendingCompileNotif: PendingNotification? = null

    /** 手动上传产物到 Release 的分块上传会话（前端 Base64 分块 → 临时文件 → 原生上传） */
    private data class ReleaseUpload(
        val file: java.io.File,
        val fileName: String,
        val mimeType: String,
        val output: java.io.OutputStream,
    )

    private val releaseUploads = mutableMapOf<String, ReleaseUpload>()

    // ── JS 桥接口 ───────────────────────────────────────────────────
    inner class WebAppBridge {

        /**
         * 原生层 GET 文本（用于绕过 WebView file:// 的 CORS / Origin:null 限制）。
         * 自动跟随 302 且重定向后丢弃 Authorization（Azure 预签名 URL 不接受 GitHub token）。
         *
         * 调用：window.AndroidBridge.httpGetText(url, token)
         * 返回：JSON 字符串 {"status":200,"body":"..."} 或 {"status":-1,"error":"..."}
         */
        /** 返回当前系统深色/浅色（供 Web 端读取，绕过 WebView matchMedia 限制） */
        @JavascriptInterface
        fun getSystemTheme(): String {
            val nightMode = resources.configuration.uiMode and
                android.content.res.Configuration.UI_MODE_NIGHT_MASK
            return if (nightMode == android.content.res.Configuration.UI_MODE_NIGHT_YES) "dark" else "light"
        }

        /**
         * 读取系统剪贴板文本。WebView 的 navigator.clipboard.readText() 在
         * file:// 页面常被拒，用原生兜底。
         */
        @JavascriptInterface
        fun writeClipboard(text: String) {
            runOnUiThread {
                val clipboard = getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                val clip = android.content.ClipData.newPlainText("GitHubM", text)
                clipboard.setPrimaryClip(clip)
            }
        }

        @JavascriptInterface
        fun readClipboard(): String {
            return try {
                val cm = getSystemService(android.content.Context.CLIPBOARD_SERVICE)
                    as android.content.ClipboardManager
                cm.primaryClip?.getItemAt(0)?.text?.toString() ?: ""
            } catch (e: Exception) {
                ""
            }
        }

        /**
         * 手动上传产物到 Release：前端把本地文件按 Base64 分块传入，原生层落盘后上传到 uploads.github.com。
         * 浏览器（含 WebView）无法直传 uploads.github.com（该域不支持 CORS 预检），因此由原生层完成。
         */
        @JavascriptInterface
        fun startReleaseUpload(fileName: String, mimeType: String): String = synchronized(releaseUploads) {
            runCatching {
                val id = java.util.UUID.randomUUID().toString()
                val file = java.io.File.createTempFile("release-upload-", ".bin", cacheDir)
                releaseUploads[id] = ReleaseUpload(file, fileName, mimeType, file.outputStream().buffered())
                id
            }.getOrElse { "error:" + (it.message ?: "无法创建上传文件") }
        }

        @JavascriptInterface
        fun appendReleaseUpload(id: String, base64: String): String = synchronized(releaseUploads) {
            val upload = releaseUploads[id] ?: return@synchronized "上传已取消"
            runCatching {
                require(base64.length <= 350_000) { "上传数据块过大" }
                upload.output.write(Base64.decode(base64, Base64.DEFAULT))
                ""
            }.getOrElse { it.message ?: "写入上传文件失败" }
        }

        @JavascriptInterface
        fun cancelReleaseUpload(id: String) {
            val upload = synchronized(releaseUploads) { releaseUploads.remove(id) } ?: return
            runCatching { upload.output.close() }
            runCatching { upload.file.delete() }
        }

        @JavascriptInterface
        fun finishReleaseUpload(id: String, uploadUrl: String, token: String) {
            val upload = synchronized(releaseUploads) { releaseUploads.remove(id) } ?: return
            val closed = runCatching { upload.output.close() }.isSuccess
            if (!closed) {
                runCatching { upload.file.delete() }
                emitReleaseUploadResult(false, "写入上传文件失败", upload.fileName)
                return
            }
            lifecycleScope.launch {
                val result = ReleasePublisher.publishFile(uploadUrl, upload.fileName, upload.mimeType, upload.file, token)
                runCatching { upload.file.delete() }
                withContext(Dispatchers.Main) { emitReleaseUploadResult(result) }
            }
        }

        private fun emitReleaseUploadResult(result: ReleasePublisher.Result) {
            runOnUiThread {
                val detail = org.json.JSONObject().apply {
                    put("success", result.success)
                    put("message", result.message)
                    put("assetName", result.assetName)
                    put("browserDownloadUrl", result.browserDownloadUrl)
                }.toString()
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('releaseUploadResult', { detail: $detail }));",
                    null,
                )
                Toast.makeText(
                    this@MainActivity,
                    if (result.success) "已上传到 Release" else "上传失败：${result.message}",
                    Toast.LENGTH_SHORT,
                ).show()
            }
        }

        private fun emitReleaseUploadResult(success: Boolean, message: String, assetName: String) {
            emitReleaseUploadResult(ReleasePublisher.Result(success, message, assetName))
        }

        @JavascriptInterface
        fun httpGetText(url: String, token: String): String {
            return try {
                val (code, body) = httpGetFollow(url, token, 0)
                org.json.JSONObject().apply {
                    put("status", code)
                    put("body", body)
                }.toString()
            } catch (e: Exception) {
                org.json.JSONObject().apply {
                    put("status", -1)
                    put("error", e.message ?: "unknown")
                }.toString()
            }
        }

        private fun httpGetFollow(url: String, token: String, depth: Int): Pair<Int, String> {
            if (depth > 5) throw IOException("Too many redirects")
            val conn = java.net.URL(url).openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 30000
            conn.readTimeout = 60000
            conn.setRequestProperty("User-Agent", "GitHubManagerApp")
            if (token.isNotEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer $token")
                conn.setRequestProperty("Accept", "application/vnd.github+json")
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location") ?: throw IOException("Redirect without Location")
                conn.disconnect()
                return httpGetFollow(loc, "", depth + 1)
            }
            val body = if (code in 200..299) {
                conn.inputStream.bufferedReader().use { it.readText() }
            } else {
                conn.errorStream?.bufferedReader()?.use { it.readText() } ?: ""
            }
            conn.disconnect()
            return code to body
        }

        /** 通用 GET，支持自定义 Accept header（用于 ghcr.io 的 Docker Registry API） */
        @JavascriptInterface
        fun httpGetRaw(url: String, authHeader: String, accept: String): String {
            return try {
                val (code, body) = httpGetFollowRaw(url, authHeader, accept, 0)
                org.json.JSONObject().apply {
                    put("status", code)
                    put("body", body)
                }.toString()
            } catch (e: Exception) {
                org.json.JSONObject().apply {
                    put("status", -1)
                    put("error", e.message ?: "unknown")
                }.toString()
            }
        }

        private fun httpGetFollowRaw(url: String, authHeader: String, accept: String, depth: Int): Pair<Int, String> {
            if (depth > 5) throw IOException("Too many redirects")
            val conn = java.net.URL(url).openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 30000
            conn.readTimeout = 60000
            conn.setRequestProperty("User-Agent", "GitHubManagerApp")
            if (authHeader.isNotEmpty()) {
                conn.setRequestProperty("Authorization", authHeader)
            }
            if (accept.isNotEmpty()) {
                conn.setRequestProperty("Accept", accept)
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location") ?: throw IOException("Redirect without Location")
                conn.disconnect()
                return httpGetFollowRaw(loc, authHeader, accept, depth + 1)
            }
            val body = if (code in 200..299) {
                conn.inputStream.bufferedReader().use { it.readText() }
            } else {
                conn.errorStream?.bufferedReader()?.use { it.readText() } ?: ""
            }
            conn.disconnect()
            return code to body
        }



        /** React 首屏就绪后调用，与 3s 最小时间共同触发启动遮罩淡出 */
        @JavascriptInterface
        fun notifyReady() {
            webViewReadyReceived = true
            runOnUiThread { tryDismissSplash() }
        }

        /**
         * 主题切换时由 ThemeContext 调用，同步更新原生状态栏与底部导航栏外观。
         *
         * 调用：window.AndroidBridge.notifyTheme(isDark: boolean)
         * @param isDark true = 深色主题，false = 浅色主题
         */
        @JavascriptInterface
        fun notifyTheme(isDark: Boolean) {
            runOnUiThread {
                // 直接应用原生颜色，彻底切断系统的 DayNight 干预
                applyNativeTheme(isDark)
            }
        }

        /** 用户显式指定主题模式（light/dark/system），供 JS 调用以锁定原生主题 */
        @JavascriptInterface
        fun notifyThemeMode(mode: String) {
            runOnUiThread {
                getSharedPreferences("gm_prefs", MODE_PRIVATE)
                    .edit().putString("theme_mode", mode).apply()
                
                val isDark = when (mode) {
                    "light" -> false
                    "dark"  -> true
                    else -> (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES
                }
                
                // 安全执行：确保 View 已经实例化后才更新颜色
                if (::bottomNav.isInitialized) {
                    applyNativeTheme(isDark)
                    // ★ 关键修复：利用 post 延迟一帧执行，强行压过系统的重绘周期，防止被覆盖
                    window.decorView.postDelayed({
                        if (::bottomNavContainer.isInitialized) {
                            bottomNavContainer.setBackgroundColor(if (isDark) 0xFF0D0D11.toInt() else 0xFFF6F4FA.toInt())
                        }
                        if (::bottomNav.isInitialized) {
                            bottomNav.setBackgroundColor(if (isDark) 0xFF0D0D11.toInt() else 0xFFF6F4FA.toInt())
                        }
                    }, 50)
                }
            }
        }

        /**
         * 强调色方案切换时由 ThemeContext 调用，同步更新底部导航栏选中图标/文字颜色，
         * 并将 hex 持久化到 SharedPreferences，供下次冷启动时还原到启动画面。
         *
         * 调用：window.AndroidBridge.notifyAccent(primaryHex: string)
         * @param primaryHex 当前方案的主色调 hex 值，如 "#7c3aed"
         */
        @JavascriptInterface
        fun notifyAccent(primaryHex: String) {
            // 持久化 accent hex，供下次冷启动还原到启动画面
            getSharedPreferences("gm_prefs", MODE_PRIVATE)
                .edit().putString("accent_hex", primaryHex).apply()
            runOnUiThread {
                val color = ThemeUtils.parseColorSafe(primaryHex) ?: return@runOnUiThread
                val unselected = ThemeUtils.unselectedNavColor(darkTheme)
                val iconColors = android.content.res.ColorStateList(
                    arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                    intArrayOf(color, unselected)
                )
                bottomNav.itemIconTintList = iconColors
                bottomNav.itemTextColor   = iconColors
                currentAccentColor = color
                // Active Indicator 透明：选中仅靠图标/文字强调色区分
                bottomNav.itemActiveIndicatorColor = android.content.res.ColorStateList.valueOf(android.graphics.Color.TRANSPARENT)
                
                // 👇 新增：发送广播通知后台服务刷新正在显示的通知
                sendBroadcast(android.content.Intent("com.github.manager.ACTION_THEME_CHANGED"))
                // 💥 暴力清理：取消所有可能残留的旧通知，迫使系统重新用新颜色构建
                androidx.core.app.NotificationManagerCompat.from(this@MainActivity).cancelAll()
            }
        }

        /**
         * 强调色方案切换时由 ThemeContext 调用，更新最近任务栏卡片的主色调。
         * Android 5.0+ 通过 setTaskDescription() 可动态改变任务卡头部颜色。
         *
         * 调用：window.AndroidBridge.notifyAccentIcon(primaryHex: string)
         * @param primaryHex 当前方案的主色调 hex 值，如 "#7c3aed"
         */
        @JavascriptInterface
        fun notifyAccentIcon(primaryHex: String) {
            runOnUiThread {
                applyTaskDescriptionColor(primaryHex)
            }
        }

        /**
         * ArtifactsPage 调用：传原始 GitHub URL + token，由原生完成"解析重定向 → 下载"流程。
         *
         * GitHub 所有下载链接（releases/archive/artifacts）均会 302 重定向到
         * S3/CDN 预签名 URL。直接把 Authorization header 转发给预签名 URL 会
         * 触发 S3 签名冲突，导致下载失败。此方法先解析最终 URL 再下载，避免此问题。
         *
         * 调用：window.AndroidBridge.downloadFile(url, fileName, token)
         */
        @JavascriptInterface
        fun downloadFile(url: String, fileName: String, token: String) {
            runOnUiThread {
                checkStoragePermissionAndDownload(url, fileName, token)
            }
        }

        /**
         * 检查是否有新版本可用，结果通过 JS CustomEvent 'appUpdateAvailable' 异步推送给前端。
         * 调用方：SettingsPage 或应用冷启动后延迟调用。
         *
         * 调用：window.AndroidBridge.checkUpdate()
         */
        @JavascriptInterface
        fun checkUpdate() {
            checkUpdateInternal()
        }

        /**
         * ExportPage 调用：传内存文本内容（Base64 编码），由原生写入「下载」文件夹。
         * 适用于 JSON/CSV 导出等纯文本内容，不经过 DownloadManager。
         *
         * 调用：window.AndroidBridge.saveBlobData(fileName, mimeType, base64Content)
         * 此方法运行在 JavascriptInterface 后台线程。
         */
        @JavascriptInterface
        fun setDownloadNotify(enabled: Boolean) {
            FastDownloader.notifyDownloadDone = enabled
        }

        @JavascriptInterface
        fun notifyCompileDone(runKey: String, title: String, body: String, deepLink: String) {
            runOnUiThread {
                if (Build.VERSION.SDK_INT >= 33) {
                    val granted = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.POST_NOTIFICATIONS
                    ) == PackageManager.PERMISSION_GRANTED
                    if (!granted) {
                        // 缓存本次通知，权限授予后补发
                        pendingCompileNotif = PendingNotification(runKey, title, body, deepLink)
                        notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        return@runOnUiThread
                    }
                }
                // 走统一网关：原子去重 + 发送
                NotificationGateway.tryNotify(this@MainActivity, runKey, title, body, deepLink)
            }
        }

        /** 检查通知权限是否已授予（前端可用于展示权限状态） */
        @JavascriptInterface
        fun checkNotificationPermission(): Boolean {
            return if (Build.VERSION.SDK_INT >= 33) {
                ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
            } else {
                NotificationManagerCompat.from(this@MainActivity).areNotificationsEnabled()
            }
        }

        /** 主动请求通知权限（Android 13+ 弹系统框；低版本跳系统设置） */
        @JavascriptInterface
        fun requestNotificationPermission() {
            runOnUiThread {
                if (Build.VERSION.SDK_INT >= 33) {
                    notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    openNotificationSettings()
                }
            }
        }

        /** 跳系统通知设置页（永久拒绝时的引导） */
        @JavascriptInterface
        fun openNotificationSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                        putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                    })
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                            data = Uri.parse("package:$packageName")
                        })
                    } catch (_: Exception) {}
                }
            }
        }

        /** 同步编译看板监控配置给后台 WorkManager */
        @JavascriptInterface
        fun syncMonitorConfig(json: String) {
            try {
                getSharedPreferences("gm_monitor", MODE_PRIVATE).edit()
                    .putString("config", json)
                    .putLong("updated_at", System.currentTimeMillis())
                    .apply()
                // 立即触发一次检查（App 进入后台后 WebView 轮询会被节流）
                try {
                    val oneShot = androidx.work.OneTimeWorkRequestBuilder<CompileMonitorWorker>()
                        .setInitialDelay(5, java.util.concurrent.TimeUnit.SECONDS)
                        .build()
                    androidx.work.WorkManager.getInstance(this@MainActivity)
                        .enqueueUniqueWork(
                            "CompileMonitorOnce",
                            androidx.work.ExistingWorkPolicy.REPLACE,
                            oneShot,
                        )
                } catch (e2: Exception) {
                    android.util.Log.e("GM_MONITOR", "enqueue one-shot failed: ${e2.message}")
                }
            } catch (e: Exception) {
                android.util.Log.e("GM_MONITOR", "syncMonitorConfig failed: ${e.message}")
            }
        }

        @JavascriptInterface
        fun saveBlobData(fileName: String, mimeType: String, base64Content: String) {
            if (base64Content.isEmpty()) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "保存失败：内容为空", Toast.LENGTH_SHORT).show()
                }
                return
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                val granted = checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
                    PackageManager.PERMISSION_GRANTED
                if (!granted) {
                    runOnUiThread {
                        Toast.makeText(this@MainActivity, "请授予存储权限后重试", Toast.LENGTH_LONG).show()
                    }
                    return
                }
            }
            runCatching {
                val bytes = Base64.decode(base64Content, Base64.DEFAULT)
                val savedName = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    saveToMediaStore(bytes, fileName, mimeType)
                } else {
                    saveToLegacyStorage(bytes, fileName)
                }
                runOnUiThread {
                    Toast.makeText(
                        this@MainActivity,
                        "✓ 已保存至「下载」文件夹：$savedName",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }.onFailure { e ->
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "保存失败：${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }

        // #162 调试日志桥接：必须位于 WebAppBridge 内部类内，才会被注入 window.AndroidBridge
        /**
         * 回传原生侧调试日志（纯文本段落），供 Web 调试面板合并导出。
         * 调用：window.AndroidBridge.getDebugLogs()
         */
        @JavascriptInterface
        fun getDebugLogs(): String = DebugLog.toText()

        /** 清空原生侧调试日志。调用：window.AndroidBridge.clearDebugLogs() */
        @JavascriptInterface
        fun clearDebugLogs() {
            DebugLog.clear()
        }
    }

    // ── MediaStore / Legacy 存储写入 ────────────────────────────────

    private fun ensureCompileChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                COMPILE_CHANNEL_ID,
                "编译完成通知",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "workflow 编译完成或失败时提醒"
                setShowBadge(true)
            }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    /** 发送编译完成通知（抽出供权限回调与正常路径共用） */
    private fun sendCompileNotification(title: String, body: String, deepLink: String) {
        try {
            ensureCompileChannel()
            val intent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                data = Uri.parse(deepLink)
            }
            val pi = PendingIntent.getActivity(
                this,
                System.currentTimeMillis().toInt(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notif = NotificationCompat.Builder(this, COMPILE_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification)
                // 通知图标着色跟随当前主题强调色；未保存时由 currentAccentColor 兜底纯紫
                .setColor(currentAccentColor)
                // 主动提供主题色大图，覆盖系统回退的旧 launcher 缓存图标
                .setLargeIcon(NotificationIcons.largeIconBitmap(this, currentAccentColor))
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build()
            NotificationManagerCompat.from(this).notify(System.currentTimeMillis().toInt(), notif)
        } catch (e: Exception) {
            android.util.Log.e("GM_NOTIFY", "sendCompileNotification failed: ${e.message}")
        }
    }

    /**
     * 检查 GitHub Releases 最新版本，若有新版本则通过 JS 事件通知前端展示更新提示。
     *
     * 调用方式：window.AndroidBridge.checkUpdate()
     *
     * 前端监听事件（三种结果）：
     *   appUpdateAvailable  → { version, downloadUrl, releaseNotes }  有新版本
     *   appUpdateLatest     → { currentVersion }                       已是最新
     *   appUpdateError      → { message }                              检查失败
     *
     * 版本比较策略：
     *   - 从 localStorage 读取当前 App 版本（由 CI 注入 VITE_APP_VERSION）
     *   - 与 GitHub Releases latest tag 比较（去掉前缀 'v'）
     *   - 任何网络/解析错误均通过 appUpdateError 事件通知前端
     */
    private fun checkUpdateInternal() {
        lifecycleScope.launch {
            withContext(Dispatchers.IO) {
                // 网络/解析异常通过 appUpdateError 事件通知前端
                val result: Result<Triple<String, String, String>> = runCatching {
                    val conn = (URL("https://api.github.com/repos/qq5855144/GitHubM/releases/latest")
                        .openConnection() as HttpURLConnection).apply {
                        setRequestProperty("Accept", "application/vnd.github.v3+json")
                        setRequestProperty("User-Agent", "GitHubM-Android-UpdateChecker")
                        connectTimeout = 10_000
                        readTimeout = 10_000
                        instanceFollowRedirects = true
                    }
                    conn.connect()
                    val code = conn.responseCode
                    if (code != 200) {
                        conn.disconnect()
                        throw IOException("GitHub API 返回 $code")
                    }
                    val body = conn.inputStream.bufferedReader().use { it.readText() }
                    conn.disconnect()

                    // 简单 JSON 解析：避免引入额外依赖，只提取需要的字段
                    val tagMatch = Regex(""""tag_name"\s*:\s*"([^"]+)"""").find(body)
                    val urlMatch = Regex(""""browser_download_url"\s*:\s*"([^"]+\.apk)"""").find(body)
                    val notesMatch = Regex(""""body"\s*:\s*"((?:[^"\\]|\\.)*)"""").find(body)
                    val latestTag = tagMatch?.groupValues?.getOrNull(1)
                        ?: throw IOException("解析版本号失败")
                    val downloadUrl = urlMatch?.groupValues?.getOrNull(1) ?: ""
                    val releaseNotes = notesMatch?.groupValues?.getOrNull(1)
                        ?.replace("\\n", "\n")?.replace("\\\"", "\"") ?: ""
                    Triple(latestTag, downloadUrl, releaseNotes)
                }

                withContext(Dispatchers.Main) {
                    result.onFailure { err ->
                        // 网络/解析失败 → 通知前端显示错误
                        val safeMsg = (err.message ?: "未知错误")
                            .replace("\\", "\\\\").replace("'", "\\'").take(200)
                        val js = "window.dispatchEvent(new CustomEvent('appUpdateError', { detail: { message: '$safeMsg' } }));"
                        webView.evaluateJavascript(js, null)
                    }
                    result.onSuccess { (latestTag, downloadUrl, releaseNotes) ->
                        // 读取前端存储的当前版本
                        val jsExpr = "(function(){ try { return localStorage.getItem('app_version') || '' } catch(e){ return '' } })()"
                        webView.evaluateJavascript(jsExpr) { rawVersion ->
                            val currentVersion = rawVersion?.removeSurrounding("\"")?.trim() ?: ""
                            val latest = latestTag.trimStart('v')
                            val current = currentVersion.trimStart('v')
                            if (latest.isNotBlank() && latest != current) {
                                // 有新版本
                                val safeTag = latestTag.replace("'", "\\'")
                                val safeUrl = downloadUrl.replace("'", "\\'")
                                val safeNotes = releaseNotes
                                    .replace("\\", "\\\\")
                                    .replace("'", "\\'")
                                    .replace("\n", "\\n")
                                    .take(500)
                                val js = """
                                    window.dispatchEvent(new CustomEvent('appUpdateAvailable', {
                                        detail: {
                                            version: '$safeTag',
                                            downloadUrl: '$safeUrl',
                                            releaseNotes: '$safeNotes'
                                        }
                                    }));
                                """.trimIndent()
                                webView.evaluateJavascript(js, null)
                            } else {
                                // 已是最新版本
                                val safeCurrent = currentVersion.replace("'", "\\'")
                                val js = "window.dispatchEvent(new CustomEvent('appUpdateLatest', { detail: { currentVersion: '$safeCurrent' } }));"
                                webView.evaluateJavascript(js, null)
                            }
                        }
                    }
                }
            }
        }
    }

    private fun saveToMediaStore(bytes: ByteArray, fileName: String, mimeType: String): String {
        val effectiveMime = FileUtils.normalizeMimeType(mimeType)
        val resolver = contentResolver
        // 重名追加后缀；insert 撞 files._data 唯一约束(2067)时换名自愈重试
        val (safeName, uri) = MediaStoreDownloads.insertWithConflictRetry(
            resolver, fileName, effectiveMime, packageName
        ) {
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        // 写流失败回滚刚插入的 files 记录，避免留下指向不存在路径的空行被 2067 占用
        var written = false
        try {
            resolver.openOutputStream(uri)?.use { it.write(bytes) }
                ?: throw IOException("无法打开输出流: $uri")
            written = true
        } finally {
            if (!written) {
                runCatching { resolver.delete(uri, null, null) }
            }
        }
        if (written) {
            val visible = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
            resolver.update(uri, visible, null, null)
        }
        return safeName
    }

    private fun saveToLegacyStorage(bytes: ByteArray, fileName: String): String {
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        dir.mkdirs()
        val existingNames = dir.listFiles()?.map { it.name }?.toSet() ?: emptySet()
        val safeName = FileUtils.resolveFileName(fileName, existingNames)
        File(dir, safeName).writeBytes(bytes)
        return safeName
    }

    /**
     * 双条件门禁：只有「3s 最小展示时间到达」且「React 已就绪」同时满足才消除启动画面。
     * 任意一方先到达时只记录状态等待另一方，保证动画完整播放且不出现白屏闪烁。
     */
    private fun tryDismissSplash() {
        if (splashMinTimeReached && webViewReadyReceived) dismissSplash()
    }

    private fun dismissSplash() {
        if (splashDismissed) return
        splashDismissed = true
        // 停止光标闪烁，取消所有启动画面相关的 Handler 消息
        cursorBlinkRunnable?.let { splashHandler.removeCallbacks(it) }
        splashHandler.removeCallbacksAndMessages(null)

        // 恢复状态栏：启动画面结束，主界面需要显示状态栏
        val ctrl = WindowInsetsControllerCompat(window, window.decorView)
        ctrl.show(WindowInsetsCompat.Type.statusBars())
        ctrl.isAppearanceLightStatusBars = !darkTheme

        // 淡出 + 轻微放大，营造优雅的启动画面消散效果
        splashOverlay.animate()
            .alpha(0f)
            .scaleX(1.04f)
            .scaleY(1.04f)
            .setDuration(380)
            .withEndAction { splashOverlay.visibility = View.GONE }
            .start()
    }

    /**
     * 启动画面打字动画：
     * · 先停顿 300ms（光标独自闪烁，给 Logo/标题渲染留余量）
     * · 随后逐字符顺序填入，每字符间隔 119ms，21 字符共 2499ms
     * · 总时长约 2800ms，与 3s 最小展示窗口对齐，末字出现在 dismiss 之前
     * 使用顺序回调（而非批量投递），保证每字符都在上一帧渲染后才调度下一字符。
     */
    private fun startSplashTypingAnimation() {
        val terminalTextView = splashOverlay.findViewById<TextView>(R.id.splashTerminalText)
            ?: return
        val cursorView = splashOverlay.findViewById<View>(R.id.splashCursor)

        val fullText    = "git clone your_future"
        val startDelayMs = 300L   // 入场停顿：Logo/标题渲染完后才开始打字
        val charDelayMs  = 119L   // 每字符间隔（2499ms / 21 chars ≈ 119ms）

        // 初始清空
        terminalTextView.text = ""

        // 顺序回调：typeChar(0) → typeChar(1) → … 每次只调度下一个字符
        fun typeChar(index: Int) {
            if (splashDismissed || index >= fullText.length) return
            terminalTextView.text = fullText.substring(0, index + 1)
            splashHandler.postDelayed({ typeChar(index + 1) }, charDelayMs)
        }

        // 入场停顿后开始第一个字符
        splashHandler.postDelayed({ typeChar(0) }, startDelayMs)

        // 光标从一开始就闪烁（入场停顿期间也在跳动，增加生命感）
        if (cursorView != null) startCursorBlink(cursorView)
    }

    /** 光标闪烁：每 480ms 切换可见性，dismissSplash 时自动停止 */
    private fun startCursorBlink(cursor: View) {
        val runnable = object : Runnable {
            override fun run() {
                if (splashDismissed) return
                cursor.visibility =
                    if (cursor.visibility == View.VISIBLE) View.INVISIBLE else View.VISIBLE
                splashHandler.postDelayed(this, 480)
            }
        }
        cursorBlinkRunnable = runnable
        splashHandler.post(runnable)
    }

    /**
     * 读取 SharedPreferences 中上次保存的 accent hex，将主题色同步注入启动画面视图。
     * 首次安装或未存储时使用默认紫色（与 Web 端初始主题一致）。
     * 应在 setContentView 之后、WebView 加载之前调用。
     */
    private fun applySavedAccentToSplash() {
        val hex = getSharedPreferences("gm_prefs", MODE_PRIVATE)
            .getString("accent_hex", "#7c3aed") ?: "#7c3aed"  // 兜底品牌纯紫，Web 回调后覆盖为当前主题色
        try {
            val color = Color.parseColor(hex)
            val tintList = android.content.res.ColorStateList.valueOf(color)

            // 进度条
            splashOverlay.findViewById<android.widget.ProgressBar>(R.id.splashProgress)
                ?.let { pb ->
                    pb.indeterminateTintList = tintList
                    pb.progressTintList      = tintList
                }

            // 光标块
            splashOverlay.findViewById<View>(R.id.splashCursor)
                ?.setBackgroundColor(color)

            // 终端提示符 $
            splashOverlay.findViewById<android.widget.TextView>(R.id.splashPrompt)
                ?.setTextColor(color)

            // 浅色模式：Octocat 图标跟随 accent 色；深色模式：用资源色 splash_icon_tint（淡紫白），
            // 在深色背景上散发光感，比纯白更协调
            val nightMask = resources.configuration.uiMode and
                android.content.res.Configuration.UI_MODE_NIGHT_MASK
            val isNight = nightMask == android.content.res.Configuration.UI_MODE_NIGHT_YES
            splashOverlay.findViewById<android.widget.ImageView>(R.id.splashLogo)
                ?.imageTintList = if (isNight) {
                    android.content.res.ColorStateList.valueOf(getColor(R.color.splash_icon_tint))
                } else {
                    tintList
                }

            // 四角装饰线：深色下用资源色（更高透明度紫色）；浅色下注入 accent + 透明度
            val cornerColor = if (isNight) {
                getColor(R.color.splash_corner_line)
            } else {
                val cornerAlpha = 0x40  // 25% 透明度
                (cornerAlpha shl 24) or (color and 0x00FFFFFF)
            }
            listOf(
                R.id.splashCornerTL, R.id.splashCornerTR,
                R.id.splashCornerBL, R.id.splashCornerBR
            ).forEach { id ->
                splashOverlay.findViewById<android.view.ViewGroup>(id)?.let { group ->
                    for (i in 0 until group.childCount) {
                        group.getChildAt(i).setBackgroundColor(cornerColor)
                    }
                }
            }
        } catch (_: Exception) { /* 非法 hex，使用 XML 默认色，静默忽略 */ }
    }

    // ── 生命周期 ────────────────────────────────────────────────────

    companion object {
        private const val COMPILE_CHANNEL_ID = "compile_done"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 此处 assets 已可用：检测 lite.marker 是否存在
        isLiteBuild = runCatching {
            assets.open("lite.marker").use { true }
        }.getOrDefault(false)
        android.util.Log.d("GM_LITE", "isLiteBuild=$isLiteBuild")

        // 冷启动时读取上次保存的主题，默认浅色（light 模式）
        val savedTheme = getSharedPreferences("gm_prefs", MODE_PRIVATE)
            .getString("theme_mode", "system") ?: "system"
        val isInitialDark = when (savedTheme) {
            "light" -> false
            "dark"  -> true
            else    -> { // system
                val nightMode = resources.configuration.uiMode and
                    android.content.res.Configuration.UI_MODE_NIGHT_MASK
                nightMode == android.content.res.Configuration.UI_MODE_NIGHT_YES
            }
        }
        // 同步 darkTheme 与系统/用户偏好的初始值，避免 setupWebViewSettings 使用错误颜色
        darkTheme = isInitialDark

        // 恢复安全的主题初始化，不再强制开启系统 DayNight 避免重绘白底
        darkTheme = isInitialDark

        // ── Android 15 边到边适配 ────────────────────────────────────
        // API 35 强制边到边（edge-to-edge），窗口内容延伸至系统栏后方。
        // 显式声明不由框架自动 fit，由我们手动通过 WindowInsets 处理 padding。
        WindowCompat.setDecorFitsSystemWindows(window, false)

        // ── 修复 Issue #5：底部"大块黑色空白"（REDMI K80 / Android 16） ──
        // 边到边模式下 API 29+ 默认启用系统栏对比度 scrim：系统会在导航条
        // 区域叠加半透明黑罩以"保证对比度"。浅色主题下底部容器是浅色，
        // 被黑罩压暗后用户看到的即是一大块黑色的空。显式关闭两个 scrim，
        // 让 bottomNavContainer 自身的颜色完整接管该区域。
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
        }

        // 系统栏颜色设为透明：边到边模式下内容填充整个窗口，
        // 颜色外观由 WindowInsetsControllerCompat 控制（浅色/深色图标）
        @Suppress("DEPRECATION")
        window.statusBarColor     = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT

        // 用 WindowInsetsControllerCompat 统一处理系统栏图标颜色（替代已废弃的 systemUiVisibility）
        val insetsController = WindowInsetsControllerCompat(window, window.decorView)
        insetsController.isAppearanceLightStatusBars     = !isInitialDark
        insetsController.isAppearanceLightNavigationBars = !isInitialDark

        // ── 启动画面沉浸全屏：隐藏状态栏 ────────────────────────────
        // shortEdges 模式 + 状态栏隐藏 = 内容延伸至刘海区域，视觉完全全屏。
        // dismissSplash 时自动恢复，避免主界面也无状态栏。
        insetsController.hide(WindowInsetsCompat.Type.statusBars())
        insetsController.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE

        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        splashOverlay = findViewById(R.id.splashOverlay)
        bottomNav = findViewById(R.id.bottomNav)
        bottomNavContainer = findViewById(R.id.bottomNavContainer)
        navDivider = findViewById(R.id.navDivider)
        navBarSpacer = findViewById(R.id.navBarSpacer)
        statusBarSpacer = findViewById(R.id.statusBarSpacer)

        // ── 边到边 Insets 处理 ──────────────────────────────────────
        // 【顶部】将系统状态栏高度同步给 statusBarSpacer，确保 WebView 内容
        //   从状态栏下方开始，不与状态栏时钟/电量图标重叠。
        //   启动画面期间状态栏被隐藏，insets.top = 0，spacer 高度 = 0 不占空间；
        //   dismissSplash 恢复状态栏后 insets 重新派发，spacer 自动撑开正确高度。
        ViewCompat.setOnApplyWindowInsetsListener(statusBarSpacer) { _, insets ->
            // 防御异常 inset：部分 ROM 可能派发远超实际状态栏的高度，上限 120dp
            val statusBarHeight = insets.getInsets(WindowInsetsCompat.Type.statusBars()).top
            val capPx = (120 * resources.displayMetrics.density).toInt()
            val lp = statusBarSpacer.layoutParams
            val height = statusBarHeight.coerceAtMost(capPx)
            if (lp.height != height) {
                lp.height = height
                statusBarSpacer.layoutParams = lp
            }
            insets
        }

        // 【底部】将系统导航条高度同步给 navBarSpacer，使底部容器自然撑开，
        //   BottomNavigationView 始终保持固定 62dp，图标与文字不会因 padding 压缩而重叠。
        //   Kotlin 2.0 K2 编译器对 Java SAM 推断更严格：用 _ 丢弃未使用的 view 参数。
        //
        //   修复 Issue #5（底部大块黑色空白）：
        //   1) 仅当系统导航条真正可见时才占位（手势条隐藏、IME 弹出等场景收起），
        //      避免残留一块与导航栏同色、却没有任何内容的"空"区域；
        //   2) 高度上限 200dp：部分 ROM 在分屏/转场时会派发异常大的 inset，
        //      直接信任会撑出大面积纯色块；
        //   3) 高度变化不影响 BottomNavigationView 自身（62dp）。
        ViewCompat.setOnApplyWindowInsetsListener(navBarSpacer) { _, insets ->
            val navVisible = insets.isVisible(WindowInsetsCompat.Type.navigationBars())
            val rawBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            val capPx = (200 * resources.displayMetrics.density).toInt()
            val height = if (navVisible) rawBottom.coerceAtMost(capPx) else 0
            val lp = navBarSpacer.layoutParams
            if (lp.height != height) {
                lp.height = height
                navBarSpacer.layoutParams = lp
            }
            insets
        }

        // ── 【输入法】键盘避让 ──────────────────────────────────────
        //   真机结论：
        //   ① 边到边之后系统不会缩小 WebView，键盘弹出时页面底部（输入条）直接被盖住；
        //   ② 给 WebView 加 paddingBottom 无效 —— padding 只裁剪绘制区域，不改变 WebView
        //      的实际布局高度，Chromium 拿不到新视口，页面不会重排；
        //   ③ 正解是改布局参数：把「键盘高度 - 底部导航容器高度」作为 WebView 的
        //      bottomMargin，WebView 真正变短 → 视口变化 → 页面重排，底部输入条浮到键盘之上。
        //   键盘高度用 windowVisibleDisplayFrame 计算，不依赖 ime inset 是否派发（兼容性最好）；
        //   前端另有 useKeyboardInset() 兜底：margin 生效后 innerHeight 会同步缩小，
        //   前端算出的差值自动归零，不会双倍补偿。
        val imeContentRoot = findViewById<View>(android.R.id.content)
        imeContentRoot.viewTreeObserver.addOnGlobalLayoutListener {
            val visible = android.graphics.Rect()
            imeContentRoot.getWindowVisibleDisplayFrame(visible)
            val keyboardHeight = (imeContentRoot.rootView.height - visible.bottom).coerceAtLeast(0)
            val navHeight = if (bottomNavContainer.visibility == View.VISIBLE) bottomNavContainer.height else 0
            val target = (keyboardHeight - navHeight).coerceAtLeast(0)
            val lp = webView.layoutParams as android.view.ViewGroup.MarginLayoutParams
            if (lp.bottomMargin != target) {
                lp.bottomMargin = target
                webView.layoutParams = lp
            }
        }

        // 读取上次持久化的主题色，并同步应用到启动画面各元素
        applySavedAccentToSplash()
        // 冷启动时同步最近任务栏卡片颜色（与主题色方案保持一致）
        val savedHexForTask = getSharedPreferences("gm_prefs", MODE_PRIVATE)
            .getString("accent_hex", "#7c3aed") ?: "#7c3aed"
        applyTaskDescriptionColor(savedHexForTask)
        // 启动打字动画（与 WebView 加载并行进行）
        startSplashTypingAnimation()

        // ── WebView 预加载优化 ───────────────────────────────────────
        // 先完成所有 WebView 配置，再尽早调用 loadUrl，
        // 确保 JS bundle 解析可以在启动画面展示的 3s 内完成。
        setupWebViewSettings()
        setupWebViewClient()
        setupWebChromeClient()
        setupDownloadListener()
        webView.addJavascriptInterface(WebAppBridge(), "AndroidBridge")
        webView.addJavascriptInterface(AndroidBatteryPlugin(), "AndroidBattery")

        // WebView 最早时机开始加载，充分利用 3s 启动时间预热 React
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl("https://appassets.androidplatform.net/assets/index.html")
        }


        bottomNavCustom = findViewById(R.id.bottomNavCustom)
        useCustomBottomNav = isHarmonyOS()
        if (useCustomBottomNav) {
            bottomNav.visibility = android.view.View.GONE
            bottomNavCustom.visibility = android.view.View.VISIBLE
            currentNavItemId = R.id.nav_home
            setupCustomBottomNav()
        } else {
            setupBottomNav()
        }

        // 首屏立即应用主题（避免底部导航栏停留在 XML 默认色）
        // 等 View 树 attach 后再应用，避免颜色被后续布局重置
        window.decorView.post { applyThemeImmediately(isInitialDark) }

        // 使用 OnBackPressedDispatcher 替代废弃的 onBackPressed，兼容 Android 13+ 预测性返回手势
        onBackPressedDispatcher.addCallback(this) {
            webView.evaluateJavascript(
                "(function(){ var s=window.history.state; return (s&&s.idx>0)?'1':'0'; })()"
            ) { result ->
                runOnUiThread {
                    if (result?.trim('"') == "1") {
                        webView.evaluateJavascript("window.history.back()", null)
                    } else {
                        handleExitOnBack()
                    }
                }
            }
        }

        // 3s 最小展示时间到达后更新门禁状态，与 notifyReady 共同决定是否消除启动画面
        splashHandler.postDelayed({
            splashMinTimeReached = true
            tryDismissSplash()
        }, 3000L)

        // 6s 硬兜底：防止 notifyReady 永不触发（如 JS 崩溃）时启动画面卡死
        splashHandler.postDelayed({ dismissSplash() }, 6000L)

        intent?.let { handleIntent(it) }

        // ── 首次启动主动请求通知权限（延迟 3 秒避开冷启动高峰）──────────
        if (Build.VERSION.SDK_INT >= 33) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                val prefs = getSharedPreferences("gm_prefs", MODE_PRIVATE)
                val asked = prefs.getBoolean("notif_permission_asked", false)
                if (!asked) {
                    prefs.edit().putBoolean("notif_permission_asked", true).apply()
                    splashHandler.postDelayed({
                        notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }, 3000L)
                }
            }
        }

        // ── 注册 WorkManager 后台编译监控（每 15 分钟）────────────────
        try {
            val workRequest = androidx.work.PeriodicWorkRequestBuilder<CompileMonitorWorker>(
                15, java.util.concurrent.TimeUnit.MINUTES
            ).build()
            androidx.work.WorkManager.getInstance(this).enqueueUniquePeriodicWork(
                "compile_monitor",
                androidx.work.ExistingPeriodicWorkPolicy.UPDATE,
                workRequest
            )
        } catch (e: Exception) {
            android.util.Log.e("GM_WORK", "enqueue WorkManager failed: ${e.message}")
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent) {
        if (intent.action == "ACTION_RESUME_DOWNLOAD") {
            val url = intent.getStringExtra("url") ?: return
            val fileName = intent.getStringExtra("fileName") ?: return
            val token = intent.getStringExtra("token") ?: ""
            checkStoragePermissionAndDownload(url, fileName, token)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        super.onDestroy()
        splashHandler.removeCallbacksAndMessages(null)
        // webView 为 lateinit，若 onCreate 未完成初始化需防止 NPE
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.destroy()
        }
    }

    /** 双击退出逻辑：2 秒内连按两次返回键才退出，避免误触。 */
    private var backPressedOnce = false
    private val backHandler = Handler(Looper.getMainLooper())

    private fun handleExitOnBack() {
        if (backPressedOnce) {
            // 第二次按下：退出应用
            backHandler.removeCallbacksAndMessages(null)
            finish()
            return
        }
        backPressedOnce = true
        Toast.makeText(this, "再按一次退出应用", Toast.LENGTH_SHORT).show()
        // 2 秒后重置标志
        backHandler.postDelayed({ backPressedOnce = false }, 2000)
    }

    // ── WebView 配置 ────────────────────────────────────────────────

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebViewSettings() {
        // WebView 背景色按 darkTheme 直接选取，避免 getColor 依赖系统 Configuration
        val initBg = if (darkTheme) 0xFF111117.toInt() else 0xFFF8F8FB.toInt()
        webView.setBackgroundColor(initBg)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            // 允许 file:// 页面访问其他 file:// 资源（同目录下 CSS/JS），
            // 解决 Vite 打包后相对路径资源在 WebView 中被跨域拦截导致的白屏问题
            @Suppress("SetJavaScriptEnabled")
            allowFileAccessFromFileURLs = true
            // file:// 页面（index.html）向本机 http 服务（如 127.0.0.1:17890）发请求时，
            // 本地反代往往不返回 CORS 响应头；API 29 及以下需放开 file:// 的跨域访问，
            // 否则 fetch 只会得到笼统的 “Failed to fetch”。（API 30+ 该开关会被系统忽略）
            @Suppress("SetJavaScriptEnabled")
            allowUniversalAccessFromFileURLs = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            displayZoomControls = false
            builtInZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            // window.open / target=_blank 由 WebChromeClient.onCreateWindow 接管，
            // 否则 JS window.open 在 WebView 中静默失效（PC 可用、Android 无反应）
            setSupportMultipleWindows(true)
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                isAlgorithmicDarkeningAllowed = true
            } else {
                @Suppress("DEPRECATION")
                androidx.webkit.WebSettingsCompat.setForceDark(
                    this,
                    androidx.webkit.WebSettingsCompat.FORCE_DARK_ON,
                )
            }
        }

    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    private fun setupWebViewClient() {
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                
                // 如果非本地资源，直接交给系统
                if (!url.startsWith("http://localhost") && !url.contains("appassets.androidplatform.net")) {
                    
                    // 特殊处理：如果是 GitHub 链接，转换为 github:// 协议
                    if (url.contains("github.com")) {
                        try {
                            // 大部分情况下 github:// 能直接唤醒 App
                            val schemeUrl = url.replace("https://github.com", "github://github.com").replace("http://github.com", "github://github.com")
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(schemeUrl))
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            startActivity(intent)
                            return true
                        } catch (e: Exception) {
                            // 如果 scheme 失败，回退到普通的 https 链接（让系统自己选）
                            try {
                                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                startActivity(intent)
                            } catch (e2: Exception) {}
                            return true
                        }
                    } else {
                        // 其他外链
                        try {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            startActivity(intent)
                        } catch (e: Exception) {}
                        return true
                    }
                }
                return false
            }
            
            // 拦截外部链接，强制丢给 Android 系统
            


            override fun shouldInterceptRequest(
                view: WebView?,
                request: android.webkit.WebResourceRequest?,
            ): WebResourceResponse? {
                val url = request?.url ?: return null
                return assetLoader.shouldInterceptRequest(url)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                android.util.Log.d("WebView", "开始加载: $url")
            }

            /**
             * 主资源（index.html）加载失败时显示原生错误提示并尝试重新加载。
             * 子资源（JS/CSS）失败不阻断页面，由 React 自行处理。
             */
            override fun onReceivedError(
                view: WebView?,
                request: android.webkit.WebResourceRequest?,
                error: android.webkit.WebResourceError?,
            ) {
                super.onReceivedError(view, request, error)
                val url = request?.url?.toString() ?: ""
                val desc = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
                    error?.description?.toString() ?: "未知错误"
                } else "加载失败"
                android.util.Log.e("WebView", "资源加载失败: $url — $desc")

                // 仅主 HTML 文件失败时展示 Toast 并触发兜底 dismiss（防止卡在启动画面）
                if (request?.isForMainFrame == true) {
                    android.util.Log.e("WebView", "主页面加载失败，触发启动画面兜底关闭")
                    runOnUiThread { dismissSplash() }
                }
            }

            

            /**
             * 每次页面导航完成后，从 URL fragment（HashRouter）中解析当前路径，
             * 并同步更新底部导航栏的选中状态。
             * 例如：file:///android_asset/index.html#/repos/owner/name → path = "/repos/..."
             */
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val hash = url?.substringAfter("#", "") ?: return
                val path = if (hash.startsWith("/")) hash else "/$hash"
                syncBottomNavSelection(path)

                // 首次加载完成后从 localStorage 读取主题并同步原生颜色
                // github_manager_theme 是 ThemeContext 使用的 key
                view?.evaluateJavascript(
                    "(function(){ return localStorage.getItem('github_manager_theme') || ''; })()"
                ) { result ->
                    val raw = result?.trim('"')?.takeIf { it.isNotEmpty() } ?: "system"
                    // 只在合法值时覆盖 SharedPreferences，避免 Web 未写入时用错误默认污染
                    if (raw == "light" || raw == "dark" || raw == "system") {
                        getSharedPreferences("gm_prefs", MODE_PRIVATE)
                            .edit().putString("theme_mode", raw).apply()
                    }
                    val resolved = when (raw) {
                        "light" -> false
                        "dark"  -> true
                        else    -> { // system
                            val nightMode = resources.configuration.uiMode and
                                android.content.res.Configuration.UI_MODE_NIGHT_MASK
                            nightMode == android.content.res.Configuration.UI_MODE_NIGHT_YES
                        }
                    }
                    runOnUiThread { applyNativeTheme(resolved) }

                    // 读取强调色：优先使用 SharedPreferences 中 notifyAccent 已持久化的 hex，
                    // 避免维护枚举映射表——无论增加多少颜色方案都无需改原生代码
                    val savedAccentHex = getSharedPreferences("gm_prefs", MODE_PRIVATE)
                        .getString("accent_hex", null)

                    if (savedAccentHex != null) {
                        // SharedPreferences 有存储值：直接使用，跳过 localStorage 读取
                        try {
                            val color = Color.parseColor(savedAccentHex)
                            val isDark = darkTheme
                            val unselected = if (isDark) 0xFF9292A8.toInt() else 0xFF64748B.toInt()
                            val iconColors = android.content.res.ColorStateList(
                                arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                                intArrayOf(color, unselected)
                            )
                            runOnUiThread {
                                currentAccentColor = color
                                bottomNav.itemIconTintList = iconColors
                                bottomNav.itemTextColor   = iconColors
                                bottomNav.itemActiveIndicatorColor =
                                    android.content.res.ColorStateList.valueOf(android.graphics.Color.TRANSPARENT)
                                // 同步更新最近任务栏卡片颜色
                                applyTaskDescriptionColor(savedAccentHex)
                            }
                        } catch (_: Exception) { /* 非法 hex，静默忽略 */ }
                    } else {
                        // 首次安装/未存储：读 localStorage 并写入 SharedPreferences
                        view?.evaluateJavascript(
                            "(function(){ return localStorage.getItem('github_manager_accent') || 'purple'; })()"
                        ) { accentResult ->
                            val accentId = accentResult?.trim('"') ?: "purple"
                            // 完整映射表，与 ThemeContext.tsx ACCENT_SCHEMES 保持同步
                            val accentMap = mapOf(
                                "purple"  to "#7c3aed",
                                "blue"    to "#1d6be3",
                                "green"   to "#16a34a",
                                "orange"  to "#f97316",
                                "rose"    to "#e11d48",
                                "cyan"    to "#0891b2",
                                "indigo"  to "#4f46e5",
                                "sky"     to "#0ea5e9",
                                "emerald" to "#059669",
                                "teal"    to "#0d9488",
                                "amber"   to "#d97706",
                                "pink"    to "#ec4899",
                                "violet"  to "#8b5cf6",
                                "gold"    to "#ca8a04",
                                "coral"   to "#f0572a",
                                "lime"    to "#65a30d",
                            )
                            val hex = accentMap[accentId] ?: "#7c3aed"
                            // 持久化，下次冷启动直接读取
                            getSharedPreferences("gm_prefs", MODE_PRIVATE)
                                .edit().putString("accent_hex", hex).apply()
                            try {
                                val color = Color.parseColor(hex)
                                val isDark = darkTheme
                                val unselected = if (isDark) 0xFF9292A8.toInt() else 0xFF64748B.toInt()
                                val iconColors = android.content.res.ColorStateList(
                                    arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                                    intArrayOf(color, unselected)
                                )
                                runOnUiThread {
                                    currentAccentColor = color
                                    bottomNav.itemIconTintList = iconColors
                                    bottomNav.itemTextColor   = iconColors
                                    bottomNav.itemActiveIndicatorColor =
                                        android.content.res.ColorStateList.valueOf(android.graphics.Color.TRANSPARENT)
                                    applyTaskDescriptionColor(hex)
                                }
                            } catch (_: Exception) { /* 静默忽略 */ }
                        }
                    }
                }
            }
        }
    }

    /**
     * 根据当前路径前缀匹配导航菜单项，并更新 BottomNavigationView 选中状态。
     * 采用静默更新方式（禁用监听器 → 修改选中项 → 恢复监听器），避免触发重复导航。
     */
    private fun syncBottomNavSelection(path: String) {
        val targetId = NavUtils.resolveNavItemId(path)

        if (targetId == currentNavItemId) return
        currentNavItemId = targetId

        // 静默更新：临时移除监听器，防止 setSelectedItemId 触发重复路由跳转
        if (useCustomBottomNav) {
            syncCustomNavSelection(targetId, darkTheme)
        } else {
            bottomNav.setOnItemSelectedListener(null)
            bottomNav.selectedItemId = targetId
            setupBottomNavListener()
        }
    }

    /**
     * 初始化底部导航栏：绑定点击监听，通过 evaluateJavascript 修改 HashRouter location。
     * 仅在目标 Tab 与当前页面不同时才执行导航，避免重刷当前页。
     */
    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        val systemDark = (newConfig.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
                         android.content.res.Configuration.UI_MODE_NIGHT_YES

        // ★ 读取用户保存的主题，重新应用原生颜色
        val savedTheme = getSharedPreferences("gm_prefs", MODE_PRIVATE)
            .getString("theme_mode", "system") ?: "system"
        val effectiveDark = when (savedTheme) {
            "light" -> false
            "dark"  -> true
            else    -> systemDark
        }
        
        // 如果当前是 system 模式，才响应系统夜间变化
        if (savedTheme == "system") {
            applyNativeTheme(effectiveDark)
        } else {
            // 手动指定模式时，只用真实硬编码颜色，并强制同步状态
            applyNativeTheme(savedTheme == "dark")
        }

        // 通知 Web 端系统主题变化（仅 theme=system 时 React 才响应）
        webView?.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('system-theme-change', { detail: { dark: $systemDark } }))",
            null,
        )
    }

    /** 检测 HarmonyOS / 华为设备（这些 ROM 的 Material 库有兼容问题，用纯 LinearLayout 底部导航） */
    private fun isHarmonyOS(): Boolean {
        return try {
            val brand = android.os.Build.BRAND ?: ""
            val mfr = android.os.Build.MANUFACTURER ?: ""
            val brandHit = brand.contains("huawei", true) || brand.contains("honor", true)
            val mfrHit = mfr.contains("huawei", true) || mfr.contains("honor", true)
            (brandHit || mfrHit)
        } catch (_: Throwable) { false }
    }

    /** 构建鸿蒙兼容的底部导航栏 */
    private fun setupCustomBottomNav() {
        val navs = buildList {
            add(Triple("首页", R.id.nav_home, R.drawable.ic_nav_home))
            add(Triple("仓库", R.id.nav_repos, R.drawable.ic_nav_repos))
            if (!isLiteBuild) add(Triple("AI助手", R.id.nav_ai, R.drawable.ic_nav_ai))
            add(Triple("搜索", R.id.nav_search, R.drawable.ic_nav_search))
            add(Triple("我的", R.id.nav_settings, R.drawable.ic_nav_settings))
        }
        val density = resources.displayMetrics.density

        customNavButtons = navs.map { (label, navId, iconRes) ->
            val item = android.widget.LinearLayout(this).apply {
                orientation = android.widget.LinearLayout.VERTICAL
                gravity = android.view.Gravity.CENTER
                layoutParams = android.widget.LinearLayout.LayoutParams(
                    0, android.widget.LinearLayout.LayoutParams.MATCH_PARENT, 1f
                )
                isClickable = true
                isFocusable = true
            }

            val icon = android.widget.ImageView(this).apply {
                setImageResource(iconRes)
                val sz = (20 * density).toInt()
                layoutParams = android.widget.LinearLayout.LayoutParams(sz, sz)
                scaleType = android.widget.ImageView.ScaleType.FIT_CENTER
            }

            val text = android.widget.TextView(this).apply {
                this.text = label
                textSize = 10f
                gravity = android.view.Gravity.CENTER
                layoutParams = android.widget.LinearLayout.LayoutParams(
                    android.widget.LinearLayout.LayoutParams.WRAP_CONTENT,
                    android.widget.LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = (2 * density).toInt() }
            }

            item.addView(icon)
            item.addView(text)
            item.setOnClickListener {
                val path = navPathMap.entries.firstOrNull { it.value == navId }?.key ?: "/"
                if (navId == currentNavItemId) return@setOnClickListener
                val safeHash = path.replace("'", "\\'")
                webView.evaluateJavascript(
                    "(function(){ window.location.hash = '$safeHash'; })()", null
                )
            }
            bottomNavCustom.addView(item)
            item to navId
        }
    }

    /** 同步自定义导航栏选中态 */
    private fun syncCustomNavSelection(navId: Int, isDark: Boolean) {
        if (customNavButtons.isEmpty()) return
        val unselected = if (isDark) 0xFF9292A8.toInt() else 0xFF64748B.toInt()
        customNavButtons.forEach { (view, id) ->
            val color = if (id == navId) currentAccentColor else unselected
            (view as android.widget.LinearLayout).let { ll ->
                (ll.getChildAt(0) as android.widget.ImageView).setColorFilter(color)
                (ll.getChildAt(1) as android.widget.TextView).setTextColor(color)
            }
        }
    }

    private fun setupBottomNav() {
        // lite 版隐藏 AI 菜单项
        if (isLiteBuild) {
            bottomNav.menu.removeItem(R.id.nav_ai)
        }
        bottomNav.selectedItemId = R.id.nav_home
        setupBottomNavListener()
    }

    private fun setupBottomNavListener() {
        bottomNav.setOnItemSelectedListener { item ->
            val path = navPathMap.entries.firstOrNull { it.value == item.itemId }?.key ?: "/"
            val targetId = item.itemId
            if (targetId == currentNavItemId) return@setOnItemSelectedListener false

            // 通过修改 location.hash 触发 HashRouter 路由跳转。
            // WebView 在 hash 变化后可能沿用上一个页面的原生滚动偏移，
            // 因此显式多次归零，避免底部导航切换后停留在上一页的滚动位置。
            val safeHash = path.replace("'", "\\'")
            val js = """
                (function(){
                    window.location.hash = '$safeHash';
                    function resetScroll(){
                        try {
                            window.scrollTo(0, 0);
                            if (document.documentElement) document.documentElement.scrollTop = 0;
                            if (document.body) document.body.scrollTop = 0;
                        } catch (e) {}
                    }
                    resetScroll();
                    setTimeout(resetScroll, 60);
                    setTimeout(resetScroll, 180);
                })();
            """.trimIndent()
            webView.evaluateJavascript(js, null)
            true
        }
    }

    /**
     * 将最近任务栏（Overview）卡片头部颜色更新为当前强调色。
     * Android 5.0+ (API 21) 通过 ActivityManager.TaskDescription 实现。
     * API 33+ 对应使用新构造函数（仅设 primaryColor，其他参数用默认值）。
     */
    private fun applyTaskDescriptionColor(hex: String) {
        val color = ThemeUtils.parseColorSafe(hex) ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                // API 33+：TaskDescription.Builder
                setTaskDescription(
                    android.app.ActivityManager.TaskDescription.Builder()
                        .setPrimaryColor(color)
                        .build()
                )
            } else {
                // API 21–32：旧构造函数（label=null 保持应用名，icon=null 保持启动图标）
                @Suppress("DEPRECATION")
                setTaskDescription(
                    android.app.ActivityManager.TaskDescription(null, null, color)
                )
            }
        } catch (_: Exception) { /* 旧 ROM 兼容，静默忽略 */ }
    }

    /**
     * 根据 Web 端传来的主题信号，同步更新原生系统 UI 颜色：     *  - 状态栏背景色 & 图标颜色（深色主题用浅色图标，浅色主题用深色图标）
     *  - 系统导航栏（手势条/按键条）背景色
     *  - 底部导航栏背景色及图标/文字颜色
     *
     * 颜色值与 Web 端 index.css 的 HSL 变量保持一致：
     *   深色：background=#111117，sidebar-background=#0d0d11
     *   浅色：background=#f8f8fb，sidebar-background=#f6f4fa
     * 主题切换时通过 ValueAnimator 平滑过渡颜色，消除生硬跳变。
     */
    /** 首次启动同步应用主题（无动画，避免 ValueAnimator 在视图未 attach 时失效） */
    private fun applyThemeImmediately(isDark: Boolean) {
        darkTheme = isDark
        val targetMainBg     = if (isDark) 0xFF111117.toInt() else 0xFFF8F8FB.toInt()
        val targetSidebarBg  = if (isDark) 0xFF0D0D11.toInt() else 0xFFF6F4FA.toInt()
        val targetDivider    = if (isDark) 0xFF21212B.toInt() else 0xFFE2DDF5.toInt()
        val targetUnselected = if (isDark) 0xFF9292A8.toInt() else 0xFF64748B.toInt()

        webView.setBackgroundColor(targetMainBg)
        statusBarSpacer.setBackgroundColor(targetMainBg)
        bottomNavContainer.setBackgroundColor(targetSidebarBg)
        navBarSpacer.setBackgroundColor(targetSidebarBg)
        navDivider.setBackgroundColor(targetDivider)
        bottomNav.setBackgroundColor(targetSidebarBg)
        if (useCustomBottomNav) {
            bottomNavCustom.setBackgroundColor(targetSidebarBg)
            syncCustomNavSelection(currentNavItemId, isDark)
        }

        val insetsController = WindowInsetsControllerCompat(window, window.decorView)
        insetsController.isAppearanceLightStatusBars     = !isDark
        insetsController.isAppearanceLightNavigationBars = !isDark

        val iconColors = android.content.res.ColorStateList(
            arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
            intArrayOf(currentAccentColor, targetUnselected)
        )
        bottomNav.itemIconTintList = iconColors
        bottomNav.itemTextColor   = iconColors
        bottomNav.itemActiveIndicatorColor =
            android.content.res.ColorStateList.valueOf(android.graphics.Color.TRANSPARENT)
    }

    private fun applyNativeTheme(isDark: Boolean) {
        darkTheme = isDark

        // ── 目标颜色（直接按 isDark 选择，避免依赖 Android Configuration 的 day/night 资源。
        //    当 Web 端主题与系统主题不同步时（如系统浅色但用户切到深色），
        //    getColor(R.color.xxx) 会读取系统当前 Configuration 对应的资源而非 isDark 参数，
        //    导致颜色始终为系统主题色而非 Web 主题色。硬编码颜色保证 100% 与 Web 端一致。）─────
        val targetMainBg     = if (isDark) 0xFF111117.toInt() else 0xFFF8F8FB.toInt()
        val targetSidebarBg  = if (isDark) 0xFF0D0D11.toInt() else 0xFFF6F4FA.toInt()
        val targetDivider    = if (isDark) 0xFF21212B.toInt() else 0xFFE2DDF5.toInt()
        val targetUnselected = if (isDark) 0xFF9292A8.toInt() else 0xFF64748B.toInt()

        // ── 辅助：从 View 当前 ColorDrawable 中提取颜色，缺省 fallback ─
        fun View.currentBgColor(fallback: Int): Int =
            (background as? android.graphics.drawable.ColorDrawable)?.color ?: fallback

        // ── WebView 背景：平滑过渡，消除主题切换时的白/黑闪烁 ─────────
        val fromWebBg = webView.solidColor.takeIf { it != 0 } ?: targetMainBg
        ValueAnimator.ofObject(ArgbEvaluator(), fromWebBg, targetMainBg).apply {
            duration = 250
            addUpdateListener { webView.setBackgroundColor(it.animatedValue as Int) }
            start()
        }

        // ── 状态栏占位区域背景：与 WebView 背景保持一致，同步切换 ────────
        val fromStatusBg = statusBarSpacer.currentBgColor(targetMainBg)
        ValueAnimator.ofObject(ArgbEvaluator(), fromStatusBg, targetMainBg).apply {
            duration = 250
            addUpdateListener { statusBarSpacer.setBackgroundColor(it.animatedValue as Int) }
            start()
        }

        // ── 系统栏图标颜色（浅色图标=深色主题，深色图标=浅色主题）──────
        val insetsController = WindowInsetsControllerCompat(window, window.decorView)
        insetsController.isAppearanceLightStatusBars     = !isDark
        insetsController.isAppearanceLightNavigationBars = !isDark

        // ── 底部导航栏背景直接赋值（使用 Tint 压制 Material 3 默认色）────────────
        bottomNavContainer.setBackgroundColor(targetSidebarBg)
        navBarSpacer.setBackgroundColor(targetSidebarBg)
        navDivider.setBackgroundColor(targetDivider)
        
        // 核心绝杀：BottomNavigationView 必须用 backgroundTintList 才能覆盖主题背景
        bottomNav.backgroundTintList = android.content.res.ColorStateList.valueOf(targetSidebarBg)
        
        // 底部自定义导航（鸿蒙兼容版）
        if (::bottomNavCustom.isInitialized) {
            bottomNavCustom.setBackgroundColor(targetSidebarBg)
        }
        
        // 兜底：把整个 Window 的根视图背景也涂了，彻底断绝底层漏白
        window.decorView.setBackgroundColor(targetMainBg)

        // ── 底部导航栏图标与文字颜色（选中色保持 accent，未选中色跟随主题）
        val iconColors = android.content.res.ColorStateList(
            arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
            intArrayOf(currentAccentColor, targetUnselected)
        )
        bottomNav.itemIconTintList = iconColors
        bottomNav.itemTextColor   = iconColors

        // ── M3 Active Indicator 设为透明：选中状态仅通过图标/文字强调色区分，
        //    点击涟漪覆盖整个 item 区域（图标+文字视为整体）
        bottomNav.itemActiveIndicatorColor = android.content.res.ColorStateList.valueOf(android.graphics.Color.TRANSPARENT)
    }

    private fun setupWebChromeClient() {
        webView.webChromeClient = object : WebChromeClient() {

            /**
             * window.open / target=_blank 兜底：WebView 默认不创建新窗口，
             * 导致 JS window.open 静默失效（PC 端可用、Android 端无反应的功能缺口）。
             * 统一交给系统浏览器处理，与 shouldOverrideUrlLoading 的策略一致，
             * 避免外部页面破坏 React 应用的历史栈。
             */
            override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: android.os.Message?): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport
                val url = view?.hitTestResult?.extra
                
                if (!url.isNullOrBlank() && (url.startsWith("http://") || url.startsWith("https://"))) {
                    
                            val isGithub = url.contains("github.com")
                            if (isGithub) {
                                // 策略1：强行转换为 github:// Scheme
                                try {
                                    val schemeUrl = url.replace("https://github.com", "github://github.com").replace("http://github.com", "github://github.com")
                                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(schemeUrl))
                                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    startActivity(intent)
                                    android.util.Log.d("WebViewJump", "唤起成功: github:// scheme")
                                    return true
                                } catch (e: Exception) {
                                    android.util.Log.e("WebViewJump", "github:// 唤起失败", e)
                                }
                                // 策略2：强行用 https + 包名唤起
                                try {
                                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                    intent.setPackage("com.github.android")
                                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    startActivity(intent)
                                    android.util.Log.d("WebViewJump", "唤起成功: https + setPackage")
                                    return true
                                } catch (e: Exception) {
                                    android.util.Log.e("WebViewJump", "setPackage 唤起失败", e)
                                }
                            }
                            
                            // 策略3：普通链接或 GitHub 唤起失败，走浏览器
                            try {
                                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                startActivity(intent)
                            } catch (e: Exception) {}
                            return true

                }
                transport?.webView = null
                resultMsg?.sendToTarget()
                return true
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams,
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback

                val acceptTypes = fileChooserParams.acceptTypes?.toList() ?: emptyList()
                val needsCamera = acceptTypes.any { it.contains("image") || it.isEmpty() }
                val cameraGranted = checkSelfPermission(Manifest.permission.CAMERA) ==
                    PackageManager.PERMISSION_GRANTED

                return when {
                    needsCamera && !cameraGranted -> {
                        pendingFileChooserParams = fileChooserParams
                        pendingFilePathCallback = filePathCallback
                        fileChooserCallback = null
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                        true
                    }
                    else -> launchFileChooser(fileChooserParams, filePathCallback)
                }
            }
        }
    }

    /**
     * DownloadListener：拦截 WebView 触发的下载。
     *
     * 两种场景：
     * 1. blob: URL（安全网）——前端通常已通过 AndroidBridge 处理，此处作为兜底。
     * 2. https: URL——从 localStorage 读取 token，走"解析重定向 → DownloadManager"流程。
     */
    private fun setupDownloadListener() {
        webView.setDownloadListener { url, _, contentDisposition, mimetype, _ ->
            val fileName = URLUtil.guessFileName(url, contentDisposition, mimetype)

            if (url.startsWith("blob:")) {
                // blob: URL 安全网：通过 JS 读内容再传给 saveBlobData
                val safeUrl = url.replace("\\", "\\\\").replace("'", "\\'")
                val safeName = fileName.replace("\\", "\\\\").replace("'", "\\'")
                val safeMime = mimetype.replace("\\", "\\\\").replace("'", "\\'")
                val js = """
                    (function(){
                        fetch('$safeUrl')
                            .then(function(r){return r.blob();})
                            .then(function(blob){
                                var reader=new FileReader();
                                reader.onloadend=function(){
                                    var b64=(reader.result||'').toString().split(',')[1]||'';
                                    window.AndroidBridge&&window.AndroidBridge.saveBlobData('$safeName','$safeMime',b64);
                                };
                                reader.readAsDataURL(blob);
                            })
                            .catch(function(e){
                                console.warn('[AndroidDownload] blob fetch failed:',e.message);
                                window.AndroidBridge&&window.AndroidBridge.saveBlobData('$safeName','','');
                            });
                    })()
                """.trimIndent()
                webView.evaluateJavascript(js, null)
                return@setDownloadListener
            }

            // https: URL：读取 token 后解析重定向再下载
            webView.evaluateJavascript(
                "(function(){ try { return localStorage.getItem('github_manager_token') || '' } catch(e){ return '' } })()"
            ) { result ->
                val token = result?.removeSurrounding("\"")?.trim() ?: ""
                checkStoragePermissionAndDownload(url, fileName, token)
            }
        }
    }

    // ── 下载流程 ────────────────────────────────────────────────────

    private fun checkStoragePermissionAndDownload(url: String, fileName: String, token: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            val granted = checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
                PackageManager.PERMISSION_GRANTED
            if (!granted) {
                pendingDownloadUrl = url
                pendingDownloadFileName = fileName
                pendingDownloadToken = token
                writeStoragePermissionLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                return
            }
        }
        
        Toast.makeText(this, "准备加速下载：$fileName", Toast.LENGTH_SHORT).show()
        startDownloadService(url, fileName, token)
    }

    /** 启动前台下载服务，确保 APP 退到后台后下载不中断 */
    private fun startDownloadService(url: String, fileName: String, token: String) {
        val intent = Intent(this, DownloadService::class.java).apply {
            action = DownloadService.ACTION_START
            putExtra("url", url)
            putExtra("fileName", fileName)
            putExtra("token", token)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent)
        } else {
            androidx.core.content.ContextCompat.startForegroundService(this, intent)
        }
    }



    // ── 文件选择辅助 ────────────────────────────────────────────────

    private fun launchFileChooser(
        fileChooserParams: WebChromeClient.FileChooserParams,
        filePathCallback: ValueCallback<Array<Uri>>,
    ): Boolean {
        fileChooserCallback = filePathCallback
        val fileIntent = runCatching { fileChooserParams.createIntent() }.getOrNull()
            ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                type = "*/*"; addCategory(Intent.CATEGORY_OPENABLE)
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
        val cameraIntent = createCameraIntent()
        val chooserIntent = Intent.createChooser(fileIntent, "选择文件或拍照").apply {
            val extras = listOfNotNull(cameraIntent).toTypedArray()
            if (extras.isNotEmpty()) putExtra(Intent.EXTRA_INITIAL_INTENTS, extras)
        }
        return runCatching { fileChooserLauncher.launch(chooserIntent); true }
            .getOrElse { fileChooserCallback = null; false }
    }

    private fun launchFileChooserWithoutCamera(
        fileChooserParams: WebChromeClient.FileChooserParams,
        filePathCallback: ValueCallback<Array<Uri>>,
    ): Boolean {
        fileChooserCallback = filePathCallback
        val fileIntent = runCatching { fileChooserParams.createIntent() }.getOrNull()
            ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                type = "*/*"; addCategory(Intent.CATEGORY_OPENABLE)
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
        return runCatching {
            fileChooserLauncher.launch(Intent.createChooser(fileIntent, "选择文件"))
            true
        }.getOrElse { fileChooserCallback = null; false }
    }

    private fun createCameraIntent(): Intent? = runCatching {
        val imageFile = File.createTempFile("camera_capture_", ".jpg", externalCacheDir)
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", imageFile)
        cameraImageUri = uri
        Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(android.provider.MediaStore.EXTRA_OUTPUT, uri)
        }
    }.getOrNull()



    inner class AndroidBatteryPlugin {
        @android.webkit.JavascriptInterface
        fun isIgnoringBatteryOptimizations(): Boolean {
            val pm = getSystemService(android.content.Context.POWER_SERVICE) as android.os.PowerManager
            return pm.isIgnoringBatteryOptimizations(packageName)
        }

        @android.webkit.JavascriptInterface
        fun requestIgnoreBatteryOptimizations() {
            runOnUiThread {
                try {
                    val pm = getSystemService(android.content.Context.POWER_SERVICE) as android.os.PowerManager
                    // 已在白名单则不再重复拉起授权页
                    if (pm.isIgnoringBatteryOptimizations(packageName)) return@runOnUiThread
                    val intent = android.content.Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                    intent.data = android.net.Uri.parse("package:$packageName")
                    intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(intent)
                } catch (e: Exception) {
                    // 如果失败，降级打开电池优化设置列表
                    try {
                        val intent = android.content.Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                        startActivity(intent)
                    } catch (e2: Exception) {}
                }
            }
        }

        @android.webkit.JavascriptInterface
        fun openBatteryOptimizationSettings() {
            runOnUiThread {
                try {
                    val intent = android.content.Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                    startActivity(intent)
                } catch (e: Exception) {}
            }
        }

    }
}
