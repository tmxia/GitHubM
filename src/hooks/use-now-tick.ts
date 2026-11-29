import { useEffect, useState } from 'react';

/**
 * 低频返回当前时间戳，驱动依赖“现在”的相对时间文案定时重算。
 * 页面不可见（后台）时不触发 tick，避免空转；返回可见时立即补一次。
 *
 * @param intervalMs 重算间隔，相对时间粒度为分钟/小时，默认 30s 足够。
 */
export function useNowTick(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      setNow(Date.now());
    };
    const timer = setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);

  return now;
}
