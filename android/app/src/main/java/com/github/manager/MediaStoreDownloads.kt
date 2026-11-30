package com.github.manager

import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * MediaStore「下载」集合辅助查询与落库。
 *
 * 背景：Downloads 记录的底层文件路径（files._data）带唯一约束，重复插入同名文件
 * 会抛 `UNIQUE constraint failed: files._data (Sqlite code 2067)`。
 *
 * 残留问题：文件被删除/清理后，MediaStore 里可能留下指向失效路径的孤儿记录，其
 * `_data` 路径仍占用唯一约束。分区存储下本包只能看到自己插入的记录，跨包残留或
 * 「记录名已与路径不一致」的脏数据，按 DISPLAY_NAME 同名探测时不可见，于是出现
 * 「DB 查不到同名记录，insert 仍撞 2067」。落库前除同名探测外，再按目标绝对路径
 * 跨 Downloads / Files 集合反查占用者；仅清理本包、非进行中、流不可读的孤儿，
 * 真实文件、进行中记录、其他应用记录一律保留。
 */
object MediaStoreDownloads {

    private const val MAX_INSERT_RETRY = 5

    private data class Occupant(
        val uri: Uri,
        val name: String?,
        val owner: String?,
        val isPending: Boolean,
        val readable: Boolean,
        val relPath: String?,
        val data: String?,
        val collection: String,
    )

    /** 返回「下载」集合中已存在的全部文件名（DISPLAY_NAME），用于重名去重。 */
    fun existingNames(resolver: ContentResolver): Set<String> {
        val names = mutableSetOf<String>()
        resolver.query(
            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.Downloads.DISPLAY_NAME),
            null,
            null,
            null
        )?.use { cursor ->
            val idx = cursor.getColumnIndex(MediaStore.Downloads.DISPLAY_NAME)
            if (idx < 0) return emptySet()
            while (cursor.moveToNext()) {
                cursor.getString(idx)?.let { names.add(it) }
            }
        }
        return names
    }

    /** Download 公共目录下物理已存在的文件名（分区扫描未同步进 DB 时兜底去重）。 */
    private fun physicalNames(): Set<String> {
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        return dir.listFiles()?.map { it.name }?.toSet() ?: emptySet()
    }

    private fun targetAbsolutePath(fileName: String): String =
        File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), fileName)
            .absolutePath

    /**
     * 跨 Downloads 与 Files 集合反查与目标同源（主名相同）或占用同一绝对路径的记录。
     * 分区存储下跨包记录可能不可见；能查到的本包残留都会逐条标注可读/归属/进行中。
     */
    private fun inspectOccupants(resolver: ContentResolver, targetName: String): List<Occupant> {
        val targetKey = FileUtils.baseKey(targetName)
        val targetData = targetAbsolutePath(targetName)
        val out = mutableListOf<Occupant>()

        val collections = listOf(
            "Downloads" to MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            "Files" to MediaStore.Files.getContentUri("external")
        )

        val projection = arrayOf(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.OWNER_PACKAGE_NAME,
            MediaStore.Downloads.IS_PENDING,
            MediaStore.MediaColumns.RELATIVE_PATH,
            MediaStore.MediaColumns.DATA,
        )

        for ((collection, uri) in collections) {
            try {
                resolver.query(uri, projection, null, null, null)?.use { c ->
                    val idIdx = c.getColumnIndex(MediaStore.MediaColumns._ID)
                    val nameIdx = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
                    val ownerIdx = c.getColumnIndex(MediaStore.MediaColumns.OWNER_PACKAGE_NAME)
                    val pendIdx = c.getColumnIndex(MediaStore.Downloads.IS_PENDING)
                    val relIdx = c.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
                    val dataIdx = c.getColumnIndex(MediaStore.MediaColumns.DATA)
                    while (c.moveToNext()) {
                        val name = if (nameIdx >= 0) c.getString(nameIdx) else null
                        val data = if (dataIdx >= 0) c.getString(dataIdx) else null
                        val sameName = name != null && FileUtils.baseKey(name) == targetKey
                        val samePath = data != null && data == targetData
                        if (!sameName && !samePath) continue
                        val owner = if (ownerIdx >= 0) c.getString(ownerIdx) else null
                        val pending = pendIdx >= 0 && c.getInt(pendIdx) == 1
                        val relPath = if (relIdx >= 0) c.getString(relIdx) else null
                        val id = if (idIdx >= 0) c.getLong(idIdx) else continue
                        val rowUri = ContentUris.withAppendedId(uri, id)
                        out.add(
                            Occupant(
                                uri = rowUri,
                                name = name,
                                owner = owner,
                                isPending = pending,
                                readable = probeReadable(resolver, rowUri),
                                relPath = relPath,
                                data = data,
                                collection = collection,
                            )
                        )
                    }
                }
            } catch (e: Exception) {
                DebugLog.warn("download", "反查$collection 集合失败: ${e.message}")
            }
        }
        return out
    }

    /** 打开记录流探测是否真实可读；异常或无流视为不可读（孤儿候选）。 */
    private fun probeReadable(resolver: ContentResolver, uri: Uri): Boolean = try {
        resolver.openInputStream(uri)?.use { true } ?: false
    } catch (_: Exception) {
        false
    }

    /**
     * 清理孤儿残留。保护规则（命中任一即保留，不删除）：
     *  - 流可读（真实文件）；
     *  - IS_PENDING 进行中（内容尚未写完）；
     *  - 归属其他包（`OWNER_PACKAGE_NAME` 非空且不等于本包）。
     */
    private fun sweepOrphans(
        resolver: ContentResolver,
        occupants: List<Occupant>,
        ownerPackage: String
    ): Int {
        var removed = 0
        for (o in occupants) {
            if (o.readable) continue
            if (o.isPending) continue
            if (o.owner != null && o.owner != ownerPackage) continue
            try {
                resolver.delete(o.uri, null, null)
                DebugLog.warn("download", "清理孤儿残留: ${o.name ?: o.data}")
                removed++
            } catch (e: Exception) {
                DebugLog.error("download", "清理残留失败: ${o.name ?: o.data} — ${e.message}")
            }
        }
        return removed
    }

    /** 把占用者明细写入日志，便于真机定位不可见冲突来源。 */
    private fun logOccupants(occupants: List<Occupant>) {
        for (o in occupants) {
            DebugLog.info(
                "download",
                "占用[${o.collection}]: name=${o.name} owner=${o.owner} pending=${o.isPending} " +
                    "rel=${o.relPath} data=${o.data} readable=${o.readable}"
            )
        }
    }

    /**
     * 列出 Download 目录下与目标同主名的物理文件（原名及各 `(n)` 版本），含大小与
     * 修改时间。分区扫描未同步进 DB 时，物理残留只能通过列目录看到。
     */
    private fun logPhysicalPeers(targetName: String) {
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        val key = FileUtils.baseKey(targetName)
        val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.getDefault())
        val peers = dir.listFiles()?.filter { !it.isDirectory && FileUtils.baseKey(it.name) == key } ?: emptyList()
        if (peers.isEmpty()) {
            DebugLog.info("download", "物理同主名文件: 无")
            return
        }
        for (f in peers) {
            DebugLog.info(
                "download",
                "物理文件: name=${f.name} size=${f.length()} 修改=${fmt.format(Date(f.lastModified()))}"
            )
        }
    }

    /**
     * 在「下载」集合插入一条记录；先按同名/路径反查并清理孤儿残留，若底层
     * `files._data` 仍触发唯一约束（2067 / UNIQUE），再重新查询现有名并递增候选名重试。
     *
     * @param ownerPackage 本包名，用于归属校验，避免删除其他应用的下载记录
     * @param extra 写入额外的列（如 RELATIVE_PATH、IS_PENDING），接收者为待写入的 ContentValues
     * @return 实际落库使用的 DISPLAY_NAME 与记录 Uri
     */
    fun insertWithConflictRetry(
        resolver: ContentResolver,
        fileName: String,
        mimeType: String,
        ownerPackage: String,
        extra: ContentValues.() -> Unit = {}
    ): Pair<String, Uri> {
        // 反查同名/同路径占用记录，清理本包不可读的孤儿残留，释放被占用的路径
        val targetData = targetAbsolutePath(fileName)
        val initialOccupants = inspectOccupants(resolver, fileName)
        val swept = sweepOrphans(resolver, initialOccupants, ownerPackage)
        val physicalFile = File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            fileName
        )
        DebugLog.info(
            "download",
            "落库候选: 原名=$fileName 路径=$targetData 占用记录=${initialOccupants.size} " +
                "物理存在=${physicalFile.exists()} 已清理=$swept"
        )
        logOccupants(initialOccupants)
        logPhysicalPeers(fileName)

        var existing = existingNames(resolver) + physicalNames()
        var candidate = FileUtils.resolveFileName(fileName, existing)
        var lastError: Exception? = null

        repeat(MAX_INSERT_RETRY) {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, candidate)
                put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                extra()
            }
            try {
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IOException("无法创建 MediaStore 记录")
                DebugLog.info("download", "落库成功: $candidate")
                return candidate to uri
            } catch (e: Exception) {
                lastError = e
                val msg = e.message ?: ""
                val isUniqueConflict = msg.contains("2067") || msg.contains("UNIQUE", ignoreCase = true)
                if (!isUniqueConflict) {
                    DebugLog.error("download", "落库失败: $candidate — ${e.message}")
                    throw e
                }
                DebugLog.warn("download", "2067/UNIQUE 冲突，换名重试: $candidate — $msg")
                e.cause?.message?.let { DebugLog.error("download", "冲突根因: $it") }
                DebugLog.info("download", "DB 下载记录: ${existingNames(resolver).joinToString()}")
                logPhysicalPeers(fileName)
                // 兜底：再次反查同路径占用并清理孤儿，把上一候选名也计入占用后递增下一候选名
                val retryOccupants = inspectOccupants(resolver, fileName)
                sweepOrphans(resolver, retryOccupants, ownerPackage)
                logOccupants(retryOccupants)
                existing = existingNames(resolver) + physicalNames() + candidate
                candidate = FileUtils.resolveFileName(candidate, existing)
            }
        }

        DebugLog.error("download", "落库重试耗尽: ${lastError?.message}")
        throw IOException("无法在下载目录保存: ${lastError?.message}")
    }
}
