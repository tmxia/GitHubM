import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { useListScrollRestore } from '@/lib/useListScrollRestore';
import type { ListScrollRestoreOptions } from '@/lib/useListScrollRestore';

function Probe(props: ListScrollRestoreOptions) {
  useListScrollRestore(props);
  return null;
}

let scrollY = 0;
let maxScroll = 0;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  scrollY = 0;
  maxScroll = 0;
  vi.useFakeTimers();
  // jsdom 不实现布局，这里用 maxScroll 模拟「文档高度能滚到哪」
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
  window.scrollTo = vi.fn((_x: number, y: number) => {
    scrollY = Math.min(y, maxScroll);
  }) as unknown as typeof window.scrollTo;
});

describe('useListScrollRestore', () => {
  it('非返回进入：复位顶部并清掉存档', async () => {
    localStorage.setItem('k', '500');
    render(<Probe ready={true} returningKey="r" scrollKey="k" deps={[true]} />);
    await vi.advanceTimersByTimeAsync(100);

    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(localStorage.getItem('k')).toBeNull();
  });

  it('返回进入：恢复到存档位置并消费标记', async () => {
    sessionStorage.setItem('r', '1');
    localStorage.setItem('k', '800');
    maxScroll = 5000;

    render(<Probe ready={true} returningKey="r" scrollKey="k" deps={[true]} />);
    await vi.advanceTimersByTimeAsync(100);

    expect(scrollY).toBe(800);
    expect(sessionStorage.getItem('r')).toBeNull();
    expect(localStorage.getItem('k')).toBeNull();
  });

  it('未就绪时不消费返回标记，就绪后才恢复', async () => {
    sessionStorage.setItem('r', '1');
    localStorage.setItem('k', '600');
    maxScroll = 5000;

    const { rerender } = render(
      <Probe ready={false} returningKey="r" scrollKey="k" deps={[false]} />,
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(sessionStorage.getItem('r')).toBe('1');
    expect(window.scrollTo).not.toHaveBeenCalled();

    rerender(<Probe ready={true} returningKey="r" scrollKey="k" deps={[true]} />);
    await vi.advanceTimersByTimeAsync(100);
    expect(scrollY).toBe(600);
    expect(sessionStorage.getItem('r')).toBeNull();
  });

  it('文档高度不足时按 30ms 重试，高度补齐后到位', async () => {
    sessionStorage.setItem('r', '1');
    localStorage.setItem('k', '1500');
    maxScroll = 300; // 首帧高度不足，会被钳在 300

    render(<Probe ready={true} returningKey="r" scrollKey="k" deps={[true]} />);
    await vi.advanceTimersByTimeAsync(20);
    expect(scrollY).toBe(300);

    maxScroll = 5000; // 内容补齐
    await vi.advanceTimersByTimeAsync(200);
    expect(scrollY).toBe(1500);
    expect(localStorage.getItem('k')).toBeNull();
  });

  it('onBeforeRestore 先把深页补回来，再定位', async () => {
    sessionStorage.setItem('r', '1');
    localStorage.setItem('k', '2400');
    maxScroll = 300; // 只重建第一页时高度不够

    const beforeRestore = vi.fn(async () => {
      await Promise.resolve();
      maxScroll = 5000; // 模拟补拉后续页后高度足够
    });

    render(
      <Probe ready={true} returningKey="r" scrollKey="k" deps={[true]} onBeforeRestore={beforeRestore} />,
    );
    await vi.advanceTimersByTimeAsync(100);

    expect(beforeRestore).toHaveBeenCalledWith(2400);
    expect(scrollY).toBe(2400);
  });
});
