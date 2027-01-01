import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { Layout } from './components/Layout';
import { ProtectedRoute } from './components/ProtectedRoute';
import { useAuthStore } from './lib/auth-store';
import { useThemeStore } from './lib/theme';
import { ForbiddenPage } from './pages/ForbiddenPage';
import { LoginPage } from './pages/LoginPage';
import {
  allAppRoutes,
  firstAccessibleRoute,
  routeAllowed,
  type AppRoute,
} from './routes.config';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: 1,
    },
  },
});

function HomeRedirect(): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  const home = user ? firstAccessibleRoute(user) : null;
  return <Navigate to={home ?? '/403'} replace />;
}

function RouteGuard({
  route,
  children,
}: {
  route: AppRoute;
  children: ReactNode;
}): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  if (!routeAllowed(route, user)) return <Navigate to="/403" replace />;
  return <>{children}</>;
}

export function App(): React.JSX.Element {
  const theme = useThemeStore((state) => state.theme);
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              <Route index element={<HomeRedirect />} />
              <Route path="/403" element={<ForbiddenPage />} />
              {allAppRoutes.map((route) => (
                <Route
                  key={route.path}
                  path={route.path}
                  element={<RouteGuard route={route}>{route.element}</RouteGuard>}
                />
              ))}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Route>
        </Routes>
      </BrowserRouter>
      <Toaster
        theme={theme}
        position="top-right"
        richColors
        closeButton
        mobileOffset={{
          top: 'max(16px, env(safe-area-inset-top))',
          right: 'max(16px, env(safe-area-inset-right))',
          bottom: 'max(16px, env(safe-area-inset-bottom))',
          left: 'max(16px, env(safe-area-inset-left))',
        }}
      />
    </QueryClientProvider>
  );
}
