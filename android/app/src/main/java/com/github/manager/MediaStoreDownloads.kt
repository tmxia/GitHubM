package com.github.manager

import android.content.ContentResolver
import android.provider.MediaStore

/**
 * MediaStore「下载」集合辅助查询。
 *
 * 背景：Downloads 记录的底层文件路径（files._data）带唯一约束，重复插入同名文件
 * 会抛 `UNIQUE constraint failed: files._data (Sqlite code 2067)`。落库前先查出现有
 * 文件名集合，配合 [FileUtils.resolveFileName] 追加后缀去重，避免与既有记录冲突。
 */
object MediaStoreDownloads {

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
}
