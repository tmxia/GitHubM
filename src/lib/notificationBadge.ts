// 顶栏和通知页共享已确认的未读状态。null 要求重新查询收件箱。

const NOTIFICATION_UNREAD_EVENT = 'githubm:notification-unread';

// 本会话内已被本地成功标读的 thread：mutation 成功即视为已读，
// 后端最终一致延迟窗口内返回的旧未读响应不得把它翻回未读。
const readConfirmed = new Set<string>();

export function confirmNotificationRead(id: string): void {
  readConfirmed.add(id);
}

export function isNotificationReadConfirmed(id: string): boolean {
  return readConfirmed.has(id);
}

export function publishNotificationUnread(hasUnread: boolean | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<boolean | null>(NOTIFICATION_UNREAD_EVENT, { detail: hasUnread }));
}

export function subscribeNotificationUnread(listener: (hasUnread: boolean | null) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: Event) => {
    listener((event as CustomEvent<boolean | null>).detail);
  };
  window.addEventListener(NOTIFICATION_UNREAD_EVENT, handler);
  return () => window.removeEventListener(NOTIFICATION_UNREAD_EVENT, handler);
}
