package com.github.manager

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentLinkedDeque

/**
 * 原生侧调试日志环形缓冲（内存态，不落盘）。
 *
 * 仅在调试模式下由 Web 桥接读取导出；记录下载链路关键节点（开始、落库候选名、
 * 冲突重试、完成、异常），用于定位产物下载 / 重名后缀问题。
 */
object DebugLog {

    private const val MAX_ENTRIES = 500
    private val entries = ConcurrentLinkedDeque<Entry>()

    data class Entry(val ts: Long, val level: String, val tag: String, val msg: String)

    @Synchronized
    fun append(level: String, tag: String, msg: String) {
        entries.addLast(Entry(System.currentTimeMillis(), level, tag, msg))
        while (entries.size > MAX_ENTRIES) entries.removeFirst()
    }

    fun info(tag: String, msg: String) = append("info", tag, msg)
    fun warn(tag: String, msg: String) = append("warn", tag, msg)
    fun error(tag: String, msg: String) = append("error", tag, msg)

    @Synchronized
    fun clear() {
        entries.clear()
    }

    /** JSON 字符串：[{ts,level,tag,msg},...]，供 Web 端解析。 */
    @Synchronized
    fun toJson(): String {
        val arr = JSONArray()
        for (e in entries) {
            arr.put(JSONObject().apply {
                put("ts", e.ts)
                put("level", e.level)
                put("tag", e.tag)
                put("msg", e.msg)
            })
        }
        return arr.toString()
    }

    /** 纯文本段落，供 Web 端直接拼进导出的日志文件。 */
    @Synchronized
    fun toText(): String {
        if (entries.isEmpty()) return "(暂无原生侧日志)"
        val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
        val sb = StringBuilder()
        for (e in entries) {
            sb.append(fmt.format(Date(e.ts)))
                .append(" [").append(e.level.uppercase(Locale.US)).append("] ")
                .append(e.tag).append(": ").append(e.msg).append('\n')
        }
        return sb.toString().trimEnd()
    }
}
