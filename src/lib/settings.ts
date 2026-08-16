import { create } from 'zustand';

// localStorage keys — settings never live in Dexie, so "clear cached data" can
// keep the session and vice versa.
const K = {
  token: 'viceroy.token',
  demo: 'viceroy.demo',
  depth: 'viceroy.syncDepthMonths',
  pin: 'viceroy.pin',
} as const;

export type SyncDepth = 3 | 6 | 12 | 24;
export interface PinRecord {
  saltB64: string;
  hashB64: string;
}

// Guarded so lib code can load outside a browser (unit tests; Node exposes a
// non-functional localStorage global unless started with --localstorage-file).
const store: Storage | null = (() => {
  try {
    if (typeof localStorage === 'undefined') return null;
    localStorage.getItem('viceroy.probe');
    return localStorage;
  } catch {
    return null;
  }
})();

export function getToken(): string | null {
  return store?.getItem(K.token) ?? null;
}
export function getDemo(): boolean {
  return store?.getItem(K.demo) === '1';
}
export function getSyncDepth(): SyncDepth {
  const n = Number(store?.getItem(K.depth));
  return n === 3 || n === 6 || n === 12 || n === 24 ? n : 12;
}
export function getPinRecord(): PinRecord | null {
  const raw = store?.getItem(K.pin);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as PinRecord;
    return p && typeof p.saltB64 === 'string' && typeof p.hashB64 === 'string' ? p : null;
  } catch {
    return null;
  }
}
export function storePinRecord(rec: PinRecord | null): void {
  if (rec) store?.setItem(K.pin, JSON.stringify(rec));
  else store?.removeItem(K.pin);
}

/**
 * Session/settings store. Reads initialise from localStorage; every setter
 * persists. `hasSession` = token present or demo mode on.
 */
interface SessionState {
  token: string | null;
  demo: boolean;
  syncDepth: SyncDepth;
  hasPin: boolean;
  /** true while the PIN gate should cover the app */
  locked: boolean;
  /**
   * One-shot, memory-only message for a screen to surface after the session
   * store itself already changed shape (e.g. sync.ts sets this before a 401
   * clears the token, since RequireSession unmounts SyncBanner the instant
   * hasSession() goes false — see Contract #2). Never persisted.
   */
  notice: string | null;
  setToken: (t: string | null) => void;
  setDemo: (on: boolean) => void;
  setSyncDepth: (d: SyncDepth) => void;
  setHasPin: (on: boolean) => void;
  setLocked: (l: boolean) => void;
  setNotice: (n: string | null) => void;
  /** wipe token + demo flag (used by sign-out and 401 handling) */
  clearSession: () => void;
}

export const useSession = create<SessionState>((set) => ({
  token: getToken(),
  demo: getDemo(),
  syncDepth: getSyncDepth(),
  hasPin: getPinRecord() !== null,
  locked: getPinRecord() !== null,
  notice: null,
  setToken: (t) => {
    if (t) store?.setItem(K.token, t);
    else store?.removeItem(K.token);
    set({ token: t });
  },
  setDemo: (on) => {
    store?.setItem(K.demo, on ? '1' : '0');
    set({ demo: on });
  },
  setSyncDepth: (d) => {
    store?.setItem(K.depth, String(d));
    set({ syncDepth: d });
  },
  setHasPin: (on) => set(on ? { hasPin: true } : { hasPin: false, locked: false }),
  setLocked: (l) => set({ locked: l }),
  setNotice: (n) => set({ notice: n }),
  clearSession: () => {
    store?.removeItem(K.token);
    store?.setItem(K.demo, '0');
    set({ token: null, demo: false });
  },
}));

export function hasSession(): boolean {
  const s = useSession.getState();
  return s.token !== null || s.demo;
}

/** Sync progress store — written by lib/sync.ts, read by SyncBanner and screens. */
export type SyncPhase = 'accounts' | 'categories' | 'transactions';
interface SyncState {
  status: 'idle' | 'syncing' | 'error';
  phase: SyncPhase | null;
  /** transactions fetched so far in the running sync */
  fetched: number;
  error: string | null;
  /** ISO timestamp of last successful sync (mirrors meta.lastSyncedAt for UI) */
  lastSyncedAt: string | null;
  begin: () => void;
  setPhase: (p: SyncPhase) => void;
  addFetched: (n: number) => void;
  finish: (lastSyncedAt: string) => void;
  fail: (message: string) => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  status: 'idle',
  phase: null,
  fetched: 0,
  error: null,
  lastSyncedAt: null,
  begin: () => set({ status: 'syncing', phase: 'accounts', fetched: 0, error: null }),
  setPhase: (p) => set({ phase: p }),
  addFetched: (n) => set((s) => ({ fetched: s.fetched + n })),
  finish: (lastSyncedAt) => set({ status: 'idle', phase: null, lastSyncedAt }),
  fail: (message) => set({ status: 'error', error: message }),
}));
