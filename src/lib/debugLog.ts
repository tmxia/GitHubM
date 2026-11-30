import { FEATURE_FLAGS, getFeatureFlag } from '@/lib/preferences';

export type DebugLevel = 'info' | 'warn' | 'error';

export interface DebugEntry {
  ts: number;
  level: DebugLevel;
  tag: string;
  msg: string;
}

const MAX_ENTRIES = 500;

let buffer: DebugEntry[] = [];

/** 调试模式是否开启；关闭时丢弃采集，避免占用内存。 */
export function debugEnabled(): boolean {
  return getFeatureFlag(FEATURE_FLAGS.debugMode, false);
}

/** 记录一条调试日志；调试模式关闭时直接忽略。 */
export function logDebug(level: DebugLevel, tag: string, msg: string): void {
  if (!debugEnabled()) return;
  buffer.push({ ts: Date.now(), level, tag, msg });
  if (buffer.length > MAX_ENTRIES) buffer = buffer.slice(-MAX_ENTRIES);
}

/** 只读快照，避免外部直接改写内部缓冲。 */
export function getDebugLogs(): DebugEntry[] {
  return [...buffer];
}

export function clearDebugLogs(): void {
  buffer = [];
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * 格式化为可读文本。`extra` 用于拼接原生侧回传的日志段落。
 */
export function formatDebugLogs(extra?: string): string {
  const body = buffer.length
    ? buffer.map(e => `${fmtTime(e.ts)} [${e.level.toUpperCase()}] ${e.tag}: ${e.msg}`).join('\n')
    : '(暂无日志)';
  return extra ? `${body}\n\n--- 原生侧日志 ---\n${extra}` : body;
}

/** 导出到系统下载目录时使用的日志文件名。 */
export function debugLogFileName(): string {
  const d = new Date();
  return `githubm-debug-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.log`;
}
