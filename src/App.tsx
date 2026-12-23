import React, { useEffect, Suspense, lazy } from 'react';
import { HashRouter as Router, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Toaster } from '@/components/ui/sonner';
import { ConfirmDialogHost } from '@/components/ui/confirm-dialog';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import MainLayout from '@/components/layouts/MainLayout';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { NetworkStatusBanner } from '@/components/NetworkStatusBanner';
import { routes } from './routes';
import { recordVisit } from '@/lib/visitStats';
import { startPolling } from '@/lib/compilePoller';
import RouteScrollManager from '@/components/system/RouteScrollManager';

const CommitDetailPage = lazy(() => import('./pages/CommitDetailPage'));

function RouteGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) {
    return <FullScreenLoading />;
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

/** 内容区骨架：切页时只替换这一块，侧边栏/顶栏始终保持挂载 */
function PageFallback() {
  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto" aria-busy="true" aria-live="polite">
      <div className="h-6 w-32 rounded-md bg-secondary/60 animate-pulse" />
      <div className="mt-4 space-y-3">
        <div className="h-20 rounded-xl bg-secondary/40 animate-pulse" />
        <div className="h-20 rounded-xl bg-secondary/40 animate-pulse" />
        <div className="h-20 rounded-xl bg-secondary/40 animate-pulse" />
      </div>
    </div>
  );
}

function FullScreenLoading() {
  return (
    <div className="flex items-center justify-center min-h-screen bg-background">
      <div className="w-8 h-8 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
    </div>
  );
}

/**
 * 登录后外壳：RouteGuard + MainLayout 只在这一个布局路由里挂一次，
 * 侧边栏、顶栏、通知轮询、头像等不再随页面切换卸载重建。
 */
function ShellLayout() {
  return (
    <RouteGuard>
      <MainLayout>
        <Suspense fallback={<PageFallback />}>
          <Outlet />
        </Suspense>
      </MainLayout>
    </RouteGuard>
  );
}

function VisitTracker() {
  const location = useLocation();

  useEffect(() => {
    const path = location.pathname || '/';
    recordVisit(path);
  }, [location.pathname]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        const path = location.pathname || '/';
        recordVisit(path);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [location.pathname]);

  return null;
}

function AppContent() {
  const { loading } = useAuth();

  useEffect(() => {
    if (loading) return;
    startPolling();
  }, [loading]);

  useEffect(() => {
    if (!loading) {
      (window as any).AndroidBridge?.notifyReady();
    }
  }, [loading]);

  return (
    <>
      <VisitTracker />
      <RouteScrollManager />

      <Routes>
        {routes
          .filter((r) => r.public)
          .map((route) => (
            <Route
              key={route.path}
              path={route.path}
              element={<Suspense fallback={<FullScreenLoading />}>{route.element}</Suspense>}
            />
          ))}

        <Route element={<ShellLayout />}>
          {routes
            .filter((r) => !r.public)
            .map((route) => (
              <Route key={route.path} path={route.path} element={route.element} />
            ))}

          <Route path="/repos/:owner/:repo/commits/:sha" element={<CommitDetailPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <NetworkStatusBanner />
      <Toaster
        position="top-center"
        expand={false}
        offset={18}
        toastOptions={{
          style: {
            width: 'fit-content',
            maxWidth: '90vw',
            margin: '0 auto',
            borderRadius: '24px',
            background: 'rgba(255, 255, 255, 0.75)',
            border: '1px solid rgba(255, 255, 255, 0.5)',
            backdropFilter: 'blur(16px) saturate(180%)',
            WebkitBackdropFilter: 'blur(16px) saturate(180%)',
            boxShadow: '0 10px 30px -10px rgba(0, 0, 0, 0.1)',
            color: '#1e293b',
            padding: '12px 24px',
            fontSize: '15px',
            fontWeight: 600,
          },
        }}
      />
      <ConfirmDialogHost />
    </>
  );
}

const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <Router>
        <AuthProvider>
          <AppContent />
        </AuthProvider>
      </Router>
    </ErrorBoundary>
  );
};

export default App;
