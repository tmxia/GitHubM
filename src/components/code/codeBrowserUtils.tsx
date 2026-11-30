// 代码浏览页共享的纯展示工具（文件大小格式化、文件图标）。
// 导航栈、base64 转换等与本仓会话存储/上传链路耦合的工具仍保留在页面内联，避免覆盖本地定制。
import { getFileIconInfo } from '@/components/common/FileIcon';

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

// 文件图标组件
export function FileItemIcon({ filename, isDir, isOpen = false, size = 'w-4 h-4' }: {
  filename: string;
  isDir: boolean;
  isOpen?: boolean;
  size?: string;
}) {
  const { Icon, color } = getFileIconInfo(filename, isDir, isOpen);
  return <Icon className={`${size} ${color} shrink-0`} />;
}
