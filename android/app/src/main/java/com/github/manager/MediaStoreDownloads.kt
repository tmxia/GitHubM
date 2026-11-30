package com.github.manager

import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.net.Uri
import android.provider.MediaStore
import java.io.IOException

/**
 * MediaStore「下载」集合辅助查询与落库。
 *
 * 背景：Downloads 记录的底层文件路径（files._data）带唯一约束，重复插入同名文件
 * 会抛 `UNIQUE constraint failed: files._data (Sqlite code 2067)`。
 *
 * 残留问题：文件被删除/清理后，MediaStore 里可能留下指向失效路径的孤儿记录，其
 * `_data` 路径仍占用唯一约束；若只按 DISPLAY_NAME 判断占用，会把孤儿误当成真实文件，
 * 导致本地并无此文件却提示冲突、被错误追加 `(n)` 后缀。落库前先按流探测区分
 * 真实可读记录与孤儿残留，仅清理本包、非进行中的孤儿，释放被占用的路径。
 */
object MediaStoreDownloads {

    private const val MAX_INSERT_RETRY = 5

    private data class Occupant(
        val uri: Uri,
        val name: String,
        val owner: String?,
        val isPending: Boolean,
        val readable: Boolean,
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

    /** 查询与目标同主名（去掉扩展名与 `(n)` 序号）的占用记录，并探测是否可读。 */
    private fun inspectSameName(resolver: ContentResolver, targetName: String): List<Occupant> {
        val targetKey = FileUtils.baseKey(targetName)
        val out = mutableListOf<Occupant>()
        resolver.query(
            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            arrayOf(
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.OWNER_PACKAGE_NAME,
                MediaStore.Downloads.IS_PENDING,
            ),
            null,
            null,
            null
        )?.use { c ->
            val idIdx = c.getColumnIndex(MediaStore.MediaColumns._ID)
            val nameIdx = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
            val ownerIdx = c.getColumnIndex(MediaStore.MediaColumns.OWNER_PACKAGE_NAME)
            val pendIdx = c.getColumnIndex(MediaStore.Downloads.IS_PENDING)
            while (c.moveToNext()) {
                val name = if (nameIdx >= 0) c.getString(nameIdx) ?: continue else continue
                if (FileUtils.baseKey(name) != targetKey) continue
                val owner = if (ownerIdx >= 0) c.getString(ownerIdx) else null
                val pending = pendIdx >= 0 && c.getInt(pendIdx) == 1
                val id = if (idIdx >= 0) c.getLong(idIdx) else continue
                val uri = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id)
                out.add(Occupant(uri, name, owner, pending, probeReadable(resolver, uri)))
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
     * 清理同名孤儿残留。保护规则（命中任一即保留，不删除）：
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
                DebugLog.warn("download", "清理孤儿残留: ${o.name}")
                removed++
            } catch (e: Exception) {
                DebugLog.error("download", "清理残留失败: ${o.name} — ${e.message}")
            }
        }
        return removed
    }

    /**
     * 在「下载」集合插入一条记录；先清理同名孤儿残留，若底层 `files._data` 仍因
     * 真实占用触发唯一约束（2067 / UNIQUE），再重新查询现有名并递增候选名重试。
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
        // 探测并清理同名孤儿残留，避免失效路径占用 _data 导致本地无文件却误判冲突
        val initialOccupants = inspectSameName(resolver, fileName)
        val swept = sweepOrphans(resolver, initialOccupants, ownerPackage)
        DebugLog.info(
            "download",
            "落库候选: 原名=$fileName 同名记录=${initialOccupants.size} 已清理=$swept"
        )

        var existing = existingNames(resolver)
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
                DebugLog.warn("download", "2067/UNIQUE 冲突，换名重试: $candidate")
                // 兜底：再次清理同名孤儿，把上一候选名也计入占用后递增下一候选名
                val retryOccupants = inspectSameName(resolver, fileName)
                sweepOrphans(resolver, retryOccupants, ownerPackage)
                existing = existingNames(resolver) + candidate
                candidate = FileUtils.resolveFileName(candidate, existing)
            }
        }

        DebugLog.error("download", "落库重试耗尽: ${lastError?.message}")
        throw IOException("无法在下载目录保存: ${lastError?.message}")
    }
}
