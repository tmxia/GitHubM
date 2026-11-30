package com.github.manager

import android.content.ContentResolver
import android.content.ContentValues
import android.net.Uri
import android.provider.MediaStore
import java.io.IOException

/**
 * MediaStore「下载」集合辅助查询与落库。
 *
 * 背景：Downloads 记录的底层文件路径（files._data）带唯一约束，重复插入同名文件
 * 会抛 `UNIQUE constraint failed: files._data (Sqlite code 2067)`。落库前先查出现有
 * 文件名集合，配合 [FileUtils.resolveFileName] 追加后缀去重，避免与既有记录冲突。
 */
object MediaStoreDownloads {

    private const val MAX_INSERT_RETRY = 5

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

    /**
     * 在「下载」集合插入一条记录；若底层 `files._data` 因残留 / 孤儿记录触发唯一约束
     * （2067 / UNIQUE），自动重新查询现有名并递增候选名重试。
     *
     * 背景：单次 [existingNames] 查询在部分 ROM / scoped storage 场景下可能漏算已占用
     * 名称，导致首次未追加后缀、insert 仍撞 `_data` 唯一约束。此处以插入现场的约束冲突
     * 为准做兜底换名，避免重复下载同名产物落库失败。
     *
     * @param extra 写入额外的列（如 RELATIVE_PATH、IS_PENDING），接收者为待写入的 ContentValues
     * @return 实际落库使用的 DISPLAY_NAME 与记录 Uri
     */
    fun insertWithConflictRetry(
        resolver: ContentResolver,
        fileName: String,
        mimeType: String,
        extra: ContentValues.() -> Unit = {}
    ): Pair<String, Uri> {
        var existing = existingNames(resolver)
        var candidate = FileUtils.resolveFileName(fileName, existing)
        var lastError: Exception? = null
        DebugLog.info("download", "落库候选: 原名=$fileName 现有占用=${existing.size} 候选=$candidate")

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
                // 查询可能漏算：把上一候选名也计入占用，继续递增下一个候选名
                existing = existingNames(resolver) + candidate
                candidate = FileUtils.resolveFileName(candidate, existing)
            }
        }

        DebugLog.error("download", "落库重试耗尽: ${lastError?.message}")
        throw IOException("无法在下载目录保存: ${lastError?.message}")
    }
}
