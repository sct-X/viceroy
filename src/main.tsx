// App entry — providers, hash router, authed layout, and the PIN gate.
// See .build-contracts.md "Layout contract" / "Integration notes" for the spec
// this file implements.

import { lazy, StrictMode, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createHashRouter,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigationType,
} from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import './styles.css';
import SyncBanner from './components/SyncBanner';
import TabBar from './components/TabBar';
import PrivacyShield from './components/PrivacyShield';
import PinPad from './components/PinPad';
import { hasSession, useSession, useSyncStore } from './lib/settings';
import { verifyPin } from './lib/pin';
import { ensureInitialSync, incrementalSync } from './lib/sync';

const Connect = lazy(() => import('./screens/Connect'));
const Home = lazy(() => import('./screens/Home'));
const Accounts = lazy(() => import('./screens/Accounts'));
const AccountDetail = lazy(() => import('./screens/AccountDetail'));
const Activity = lazy(() => import('./screens/Activity'));
const TxDetail = lazy(() => import('./screens/TxDetail'));
const Budget = lazy(() => import('./screens/Budget'));
const Insights = lazy(() => import('./screens/Insights'));
const Recurring = lazy(() => import('./screens/Recurring'));
const Ask = lazy(() => import('./screens/Ask'));
const Settings = lazy(() => import('./screens/Settings'));

/** Full-screen skeleton shown while a lazy screen chunk loads. */
function RouteFallback() {
  return (
    <div className="chrome flex h-full min-h-[60dvh] w-full flex-col items-center justify-center gap-3 bg-bg px-6">
      <div className="skeleton h-10 w-10 rounded-full" />
      <div className="skeleton h-4 w-32 rounded" />
    </div>
  );
}

/** Re-sync at most once every 5 minutes when the app returns to the foreground. */
const VISIBILITY_SYNC_THROTTLE_MS = 5 * 60 * 1000;

/**
 * Renders while a session (token or demo mode) is active: SyncBanner above the
 * scroll area, screens inside `.screen-scroll`, TabBar fixed at the bottom, and
 * the full-screen PIN gate overlay when locked. Kicks off the initial sync on
 * mount and a throttled incremental sync whenever the tab regains visibility.
 */
function AuthedLayout() {
  const locked = useSession((s) => s.locked);
  const pinIsSet = useSession((s) => s.hasPin);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Per-route scroll memory: `.screen-scroll` is one persistent div shared by
  // every route (only the Outlet's child swaps), so without this the browser
  // just clamps the outgoing screen's scrollTop into the new screen's shorter
  // content instead of resetting it. Keyed by history entry (location.key) so
  // back/forward restores where the user left off, while forward navigation
  // always starts a screen at the top.
  const scrollPositions = useRef(new Map<string, number>());
  const location = useLocation();
  const navType = useNavigationType();

  useEffect(() => {
    void ensureInitialSync();
  }, []);

  // Continuously record the current route's scroll offset so the last known
  // value is already in hand the instant a navigation swaps the content —
  // capturing it only on unmount would be too late (the DOM/scrollTop for the
  // outgoing screen is already gone by then).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const key = location.key;
    const onScroll = () => {
      scrollPositions.current.set(key, el.scrollTop);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [location.key]);

  // Apply the restore/reset synchronously before paint so the browser's
  // scrollTop clamp from the outgoing screen is never visible.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (navType === 'POP') {
      el.scrollTop = scrollPositions.current.get(location.key) ?? 0;
    } else {
      el.scrollTop = 0;
    }
  }, [location.key, navType]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const lastSyncedAt = useSyncStore.getState().lastSyncedAt;
      const lastMs = lastSyncedAt ? new Date(lastSyncedAt).getTime() : 0;
      if (Date.now() - lastMs >= VISIBILITY_SYNC_THROTTLE_MS) {
        void incrementalSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  return (
    <div className="app-frame">
      <SyncBanner />
      <div className="screen-scroll" ref={scrollRef}>
        <Suspense fallback={<RouteFallback />}>
          <Outlet />
        </Suspense>
      </div>
      <TabBar />
      {locked && pinIsSet ? (
        <PinPad
          title="Enter your PIN"
          subtitle="Viceroy is locked"
          onComplete={async (pin) => {
            const ok = await verifyPin(pin);
            if (ok) useSession.getState().setLocked(false);
            return ok;
          }}
        />
      ) : null}
    </div>
  );
}

/** Route guard: no token and demo mode off → send the user to Connect. */
function RequireSession() {
  // Subscribe so this re-renders on session changes (e.g. a 401 clearing the
  // token mid-session), not just on navigation.
  useSession((s) => s.token);
  useSession((s) => s.demo);
  if (!hasSession()) return <Navigate to="/connect" replace />;
  return <AuthedLayout />;
}

const router = createHashRouter([
  {
    path: '/connect',
    element: (
      <Suspense fallback={<RouteFallback />}>
        <Connect />
      </Suspense>
    ),
  },
  {
    element: <RequireSession />,
    children: [
      { index: true, element: <Home /> },
      { path: 'accounts', element: <Accounts /> },
      { path: 'accounts/:id', element: <AccountDetail /> },
      { path: 'activity', element: <Activity /> },
      { path: 'tx/:id', element: <TxDetail /> },
      { path: 'budget', element: <Budget /> },
      { path: 'insights', element: <Insights /> },
      { path: 'insights/recurring', element: <Recurring /> },
      { path: 'ask', element: <Ask /> },
      { path: 'settings', element: <Settings /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <PrivacyShield />
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
