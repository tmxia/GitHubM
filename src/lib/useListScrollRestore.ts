import { useEffect, useRef } from 'react';
import type { DependencyList } from 'react';
import { ssGet, ssRemove } from '@/lib/storage';
import { clearListScroll, readListScroll } from '@/lib/scrollRestore';

/**
 * 列表页「返回恢复浏览位置」统一实现。
 *
 * 六处调用方（Repos / Search / UserRepos / More / Starred / Commits）原先各抄一份，
 * 恢复算法逐字相同：等两帧布局回流 → 首次定位 → 容差 2px 判到位 → 未到位 30ms 重试最多 120 次
 * → 到位或放弃后清掉存档。差异只在三个开关上，因此这里全部参数化，不抹平：
 *
 * 1. `ready`：何时算「列表已就绪」（有的看 loading + 非空，搜索页看是否已搜过，静态页只看 ref）；
 * 2. `deps`：各页原文的 effect 依赖数组，原样传入（含随查询/筛选变化的 key）；
 * 3. `onBeforeRestore`：可选，定位前先把内容补齐（提交历史页据此按离开时页数回补深页）。
 *
 * 语义与旧实现一一对应：非返回进入 → 复位顶部并清存档；返回进入 → 先消费返回标记再恢复。
 * 注意：deps 变化不会中断已启动的重试循环（旧实现同样不中断，靠 restoredRef 只跑一次）。
 */
export interface ListScrollRestoreOptions {
  /** 列表是否已就绪；false 时不消费返回标记，等下一次依赖变化再试 */
  ready: boolean;
  /** 返回标记的 sessionStorage key */
  returningKey: string;
  /** 滚动位置的 localStorage key（列表维度，如排序/筛选/分支/路径） */
  scrollKey: string;
  /** 触发重新判定的依赖，直接透传给内部 effect */
  deps: DependencyList;
  /** 定位前的补内容钩子（如按离开时的页数把深页拉回来），拿到目标 y，可异步 */
  onBeforeRestore?: (y: number) => Promise<void> | void;
}

export function useListScrollRestore({
  ready,
  returningKey,
  scrollKey,
  deps,
  onBeforeRestore,
}: ListScrollRestoreOptions): void {
  const restoredRef = useRef(false);
  // 用 ref 取最新的 key/钩子，避免把它们塞进 deps 改变各页原有的重跑时机
  const latestRef = useRef({ returningKey, scrollKey, onBeforeRestore });
  latestRef.current = { returningKey, scrollKey, onBeforeRestore };

  useEffect(() => {
    if (!ready || restoredRef.current) return;
    restoredRef.current = true;

    const current = latestRef.current;
    const isReturning = ssGet(current.returningKey) === '1';

    if (!isReturning) {
      window.scrollTo(0, 0);
      clearListScroll(current.scrollKey);
      return;
    }

    ssRemove(current.returningKey);
    const y = readListScroll(current.scrollKey);
    if (y <= 0) return;

    let attempts = 0;
    let frames = 0;

    const tryScroll = () => {
      window.scrollTo(0, y);
      document.documentElement.scrollTop = y;
      document.body.scrollTop = y;
      const actual = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
      if (Math.abs(actual - y) <= 2 || attempts >= 120) {
        clearListScroll(current.scrollKey);
      } else {
        attempts++;
        setTimeout(tryScroll, 30);
      }
    };

    // 等两帧布局回流后首次尝试，避免首帧高度不足被钳制；未到位再按 30ms 重试兜底
    const startRestore = () => {
      frames++;
      if (frames >= 2) tryScroll();
      else requestAnimationFrame(startRestore);
    };

    if (current.onBeforeRestore) {
      // 先把内容补够高度，再进入两帧回流后的定位循环
      Promise.resolve()
        .then(() => current.onBeforeRestore?.(y))
        .catch(() => undefined)
        .then(() => startRestore());
    } else {
      startRestore();
    }
    // 依赖由调用方按页面语义显式给出，与旧实现逐页一致
  }, deps);
}
