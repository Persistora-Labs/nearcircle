import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { Navigate, Outlet, RouterProvider, createBrowserRouter, useLocation } from 'react-router';
import { AppShell } from './layout/AppShell';
import { useSession, SessionProvider } from './lib/session';
import Home from './pages/Home';
import Landing from './pages/Landing';
import { ToastProvider } from './ui/overlays';
import { Skeleton } from './ui/primitives';
import './styles.css';

const Onboarding = lazy(() => import('./pages/Onboarding'));
const Explore = lazy(() => import('./pages/Explore'));
const Create = lazy(() => import('./pages/Create'));
const CirclesPage = lazy(() => import('./pages/Circles').then((m) => ({ default: m.CirclesPage })));
const CircleDetail = lazy(() => import('./pages/Circles').then((m) => ({ default: m.CircleDetail })));
const ActivityPage = lazy(() => import('./pages/Detail').then((m) => ({ default: m.ActivityPage })));
const PostPage = lazy(() => import('./pages/Detail').then((m) => ({ default: m.PostPage })));
const TagPage = lazy(() => import('./pages/Detail').then((m) => ({ default: m.TagPage })));
const ProfilePage = lazy(() => import('./pages/Profile').then((m) => ({ default: m.ProfilePage })));
const MePage = lazy(() => import('./pages/Profile').then((m) => ({ default: m.MePage })));
const Settings = lazy(() => import('./pages/Settings'));
const Notifications = lazy(() => import('./pages/Profile').then((m) => ({ default: m.NotificationsPage })));
const Admin = lazy(() => import('./pages/Admin'));
const CityPage = lazy(() => import('./pages/Public').then((m) => ({ default: m.CityPage })));
const InterestPage = lazy(() => import('./pages/Public').then((m) => ({ default: m.InterestPage })));
const DocPage = lazy(() => import('./pages/Public').then((m) => ({ default: m.DocPage })));
const AuthCallback = lazy(() => import('./pages/Public').then((m) => ({ default: m.AuthCallback })));

function Loading() {
  return (
    <div className="mx-auto max-w-2xl space-y-3 p-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-32 w-full rounded-3xl" />
      <Skeleton className="h-32 w-full rounded-3xl" />
    </div>
  );
}

/** Signed-out visitors get the landing page; new accounts go through onboarding first. */
function Gate() {
  const { me, loading, signedIn } = useSession();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!signedIn) return loc.pathname === '/' ? <Landing /> : <Navigate to={`/?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (me && !me.onboarded) return <Navigate to="/welcome" replace />;
  return <Outlet />;
}

function Lazy() {
  return (
    <Suspense fallback={<Loading />}>
      <Outlet />
    </Suspense>
  );
}

const publicRoutes = [
  { path: '/a/:id', element: <ActivityPage /> },
  { path: '/p/:id', element: <PostPage /> },
  { path: '/c/:slug', element: <CircleDetail /> },
  { path: '/u/:username', element: <ProfilePage /> },
  { path: '/tags/:tag', element: <TagPage /> },
  { path: '/city/:placeId', element: <CityPage /> },
  { path: '/i/:interestId', element: <InterestPage /> },
  { path: '/guidelines', element: <DocPage doc="guidelines" /> },
  { path: '/privacy', element: <DocPage doc="privacy" /> },
  { path: '/terms', element: <DocPage doc="terms" /> },
];

const memberRoutes = [
  { path: '/', element: <Home /> },
  { path: '/explore', element: <Explore /> },
  { path: '/create', element: <Create /> },
  { path: '/circles', element: <CirclesPage /> },
  { path: '/me', element: <MePage /> },
  { path: '/settings', element: <Settings /> },
  { path: '/notifications', element: <Notifications /> },
  { path: '/admin', element: <Admin /> },
];

const router = createBrowserRouter([
  { path: '/welcome', element: <Suspense fallback={<Loading />}><OnboardingGate /></Suspense> },
  { path: '/auth/callback', element: <Suspense fallback={<Loading />}><AuthCallback /></Suspense> },
  // Shareable pages work signed out too (read-only).
  { element: <AppShell />, children: [{ element: <Lazy />, children: publicRoutes }] },
  // Everything else needs an account; signed-out visitors see the landing page instead.
  { element: <Gate />, children: [{ element: <AppShell />, children: [{ element: <Lazy />, children: memberRoutes }] }] },
  { path: '*', element: <AppShell />, children: [{ path: '*', element: <NotFound /> }] },
]);

function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="text-5xl">🧭</p>
      <h1 className="mt-4 text-2xl font-extrabold">This page wandered off</h1>
      <p className="mt-2 text-muted">The link may be broken, or the content was removed.</p>
      <a href="/" className="mt-6 inline-block font-semibold text-brand hover:underline">Back to NearCircle</a>
    </div>
  );
}

function OnboardingGate() {
  const { me, loading, signedIn } = useSession();
  if (loading) return <Loading />;
  if (!signedIn) return <Navigate to="/" replace />;
  if (me?.onboarded) return <Navigate to="/" replace />;
  return <Onboarding />;
}

// Referral attribution: remember ?ref=username for the session that signs up.
const ref = new URLSearchParams(location.search).get('ref');
if (ref && /^[a-z0-9._]{3,24}$/.test(ref)) sessionStorage.setItem('nc.ref', ref);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: (n, e) => n < 2 && !(e && 'status' in e && (e as { status: number }).status < 500 && (e as { status: number }).status > 0), refetchOnWindowFocus: false },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
}
