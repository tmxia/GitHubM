import { describe, it, expect, vi, beforeEach } from 'vitest';
import { lazy, Suspense, useEffect } from 'react';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Outlet, useNavigate } from 'react-router-dom';

// 复刻 App.tsx 的外壳结构：布局路由常驻、Suspense 只包内容区。
// 回归点：切页时侧边栏/顶栏不能跟着页面一起卸载重建（那就是切页闪屏的来源）。

const shellMounts = vi.fn();

function Shell() {
  useEffect(() => {
    shellMounts();
  }, []);
  return (
    <div data-testid="shell">
      <nav>sidebar</nav>
      <main>
        <Suspense fallback={<div data-testid="fallback">loading</div>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}

const PageA = () => <div data-testid="page-a">A</div>;
const PageB = lazy(async () => ({ default: () => <div data-testid="page-b">B</div> }));

function NavButtons() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate('/b')}>go-b</button>
      <button type="button" onClick={() => navigate(-1)}>go-back</button>
    </>
  );
}

function mountHarness() {
  return render(
    <MemoryRouter initialEntries={['/a']}>
      <NavButtons />
      <Routes>
        <Route element={<Shell />}>
          <Route path="/a" element={<PageA />} />
          <Route path="/b" element={<PageB />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  shellMounts.mockClear();
});

describe('布局外壳常驻', () => {
  it('侧边栏切页后外壳只挂载一次，不随页面重建', async () => {
    mountHarness();
    expect(screen.getByTestId('page-a')).toBeInTheDocument();
    expect(shellMounts).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByText('go-b'));
    });

    expect(await screen.findByTestId('page-b')).toBeInTheDocument();
    expect(screen.getByText('sidebar')).toBeInTheDocument();
    expect(shellMounts).toHaveBeenCalledTimes(1);
  });

  it('切回已访问页面时外壳仍然只有一次挂载', async () => {
    mountHarness();
    await act(async () => {
      fireEvent.click(screen.getByText('go-b'));
    });
    expect(await screen.findByTestId('page-b')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('go-back'));
    });

    expect(await screen.findByTestId('page-a')).toBeInTheDocument();
    expect(shellMounts).toHaveBeenCalledTimes(1);
  });
});
