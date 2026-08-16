// Sync engine — plan §6.4. Singleton jobs that publish progress via
// `useSyncStore`, page the Up API with `forEachPage` + one `bulkPut` per page,
// reconcile vanished HELD transactions, and take a daily net-worth snapshot
// after every successful sync. Upserts are idempotent, so a failed sync keeps
// whatever landed — rows are never wiped on failure.

import { format, subDays, subMonths } from 'date-fns';
import { db, flattenAccount, flattenCategory, flattenTransaction, getMeta, setMeta } from './db';
import { seedDemoData } from './demo';
import { getSyncDepth, useSession, useSyncStore } from './settings';
import { forEachPage, qs, up, UpAuthError } from './upClient';
import type { UpTransaction } from './upTypes';

const AUTH_FAIL_MESSAGE = 'Your Up token was revoked or expired.';

// ---------------------------------------------------------------------------
// Cancellation (Contract #1) — bumped by cancelSync(); every sync job snapshots
// `generation` when it starts and compares against the live value at each
// Dexie-write checkpoint, so a cancelled job stops writing promptly instead of
// dirtying a database that was just wiped out from under it (e.g. sign-out).
// ---------------------------------------------------------------------------

let generation = 0;

function cancelled(gen: number): boolean {
  return gen !== generation;
}

/** Internal control-flow signal only — never surfaced to the sync store. */
class SyncCancelled extends Error {}

// ---------------------------------------------------------------------------
// Shared steps
// ---------------------------------------------------------------------------

function transactionsUrl(sinceIso: string): string {
  return '/transactions?' + qs({ 'page[size]': '100', 'filter[since]': sinceIso });
}

/**
 * Accounts endpoint always returns the account's full current set (unlike the
 * paginated, since-windowed transactions endpoint), so a successful fetch is
 * always authoritative: bulkPut the fresh rows, then delete any local
 * AccountRow the API didn't return (closed real accounts, or leftover demo
 * accounts after connecting a live token). Never runs if `up.accounts()`
 * throws partway, so a failed/partial fetch leaves local accounts untouched.
 */
async function syncAccounts(fetchedAt: string, gen: number): Promise<void> {
  const accounts = await up.accounts();
  if (cancelled(gen)) return;
  const rows = accounts.map((a) => flattenAccount(a, fetchedAt));
  const fetchedIds = new Set(rows.map((r) => r.id));
  await db.transaction('rw', db.accounts, async () => {
    await db.accounts.bulkPut(rows);
    await db.accounts.filter((a) => !fetchedIds.has(a.id)).delete();
  });
}

/** Page /transactions from `sinceIso`, bulkPut per page, publish progress. */
async function syncTransactionsSince(sinceIso: string, gen: number): Promise<Set<string>> {
  const fetchedIds = new Set<string>();
  try {
    await forEachPage<UpTransaction>(transactionsUrl(sinceIso), async (page) => {
      // Cancellation checkpoint — between page bulkPuts (Contract #1).
      if (cancelled(gen)) throw new SyncCancelled();
      const rows = page.map(flattenTransaction);
      await db.transactions.bulkPut(rows);
      for (const row of rows) fetchedIds.add(row.id);
      useSyncStore.getState().addFetched(rows.length);
    });
  } catch (e) {
    if (!(e instanceof SyncCancelled)) throw e;
  }
  return fetchedIds;
}

/**
 * Step S — snapshot Σ account balances for today, recomputed and OVERWRITTEN
 * on every successful sync (not just the first of the day): balances change
 * intraday, so re-deriving from the current accounts is always fresher than
 * whatever was written earlier today. Fixes both mid-day staleness and a
 * same-day demo→live transition leaving a fake demo snapshot in place.
 */
async function takeDailySnapshot(gen: number): Promise<void> {
  const today = format(new Date(), 'yyyy-MM-dd');
  const accounts = await db.accounts.toArray();
  if (accounts.length === 0) return;
  if (cancelled(gen)) return;
  const byAccount: Record<string, number> = {};
  let totalCents = 0;
  for (const a of accounts) {
    byAccount[a.id] = a.balanceCents;
    totalCents += a.balanceCents;
  }
  await db.snapshots.put({ date: today, totalCents, byAccount });
}

/** Mirror meta.lastSyncedAt into the store for the UI without running a sync. */
async function mirrorLastSyncedAt(): Promise<void> {
  const sync = useSyncStore.getState();
  if (sync.status !== 'idle' || sync.lastSyncedAt !== null) return;
  const last = await getMeta<string>('lastSyncedAt');
  if (last) sync.finish(last);
}

// ---------------------------------------------------------------------------
// Full / initial backfill
// ---------------------------------------------------------------------------

/**
 * Accounts → categories → transactions back to the configured depth.
 * `dropStale` (full re-sync / depth change / replacing demo rows): after the
 * backfill fully succeeds, delete local transactions the API did not return —
 * same end state as clear-then-refill, but nothing is wiped if the sync fails
 * partway. Budgets and snapshots are never touched.
 */
async function backfill(dropStale: boolean, gen: number): Promise<void> {
  const sync = useSyncStore.getState();
  sync.begin(); // status 'syncing', phase 'accounts'
  const startedAtIso = new Date().toISOString();

  await syncAccounts(startedAtIso, gen);
  if (cancelled(gen)) return;

  sync.setPhase('categories');
  const categories = await up.categories();
  if (cancelled(gen)) return;
  const categoryRows = categories.data.map(flattenCategory);
  await db.transaction('rw', db.categories, async () => {
    await db.categories.clear();
    await db.categories.bulkPut(categoryRows);
  });

  sync.setPhase('transactions');
  const depth = getSyncDepth();
  const sinceIso = subMonths(new Date(), depth).toISOString();
  const fetchedIds = await syncTransactionsSince(sinceIso, gen);
  if (cancelled(gen)) return;
  if (dropStale) {
    await db.transactions.filter((t) => !fetchedIds.has(t.id)).delete();
  }
  // Cancellation checkpoint — before snapshot/meta writes (Contract #1).
  if (cancelled(gen)) return;

  await setMeta('lastSyncedAt', startedAtIso);
  await setMeta('initialSyncDone', true);
  await setMeta('syncedDepthMonths', depth);
  await setMeta('demoSeeded', false); // tables now hold live data
  await takeDailySnapshot(gen);
  sync.finish(startedAtIso);
}

// ---------------------------------------------------------------------------
// Incremental refresh
// ---------------------------------------------------------------------------

async function incremental(lastSyncedAt: string, gen: number): Promise<void> {
  const sync = useSyncStore.getState();
  sync.begin();
  const startedAtIso = new Date().toISOString();

  // 1. Accounts always — balances are only available here.
  await syncAccounts(startedAtIso, gen);
  if (cancelled(gen)) return;

  // 2–3. Re-fetch a 14-day overlap window; upsert by id, so a HELD row becomes
  // SETTLED in place and amounts that changed on settlement are corrected.
  sync.setPhase('transactions');
  const windowStart = subDays(new Date(lastSyncedAt), 14);
  const fetchedIds = await syncTransactionsSince(windowStart.toISOString(), gen);
  if (cancelled(gen)) return;

  // 4. Reconcile deletions: a declined hold vanishes from the API, so any local
  // HELD row inside the window that was not re-fetched is a ghost — delete it.
  const heldRows = await db.transactions.where('status').equals('HELD').toArray();
  const ghosts = heldRows
    .filter((t) => !fetchedIds.has(t.id) && new Date(t.createdAt).getTime() >= windowStart.getTime())
    .map((t) => t.id);
  // Cancellation checkpoint — before snapshot/meta writes (Contract #1).
  if (cancelled(gen)) return;
  if (ghosts.length > 0) await db.transactions.bulkDelete(ghosts);

  await setMeta('lastSyncedAt', startedAtIso);
  await takeDailySnapshot(gen);
  sync.finish(startedAtIso);
}

// ---------------------------------------------------------------------------
// Error handling + single-flight
// ---------------------------------------------------------------------------

/**
 * 'light' = app-start / incremental (ensureInitialSync, incrementalSync).
 * 'full' = an explicit user-requested re-backfill (fullResync — token change,
 * sync-depth change). A 'full' request coalesces onto an already-running
 * 'full' job, but must never silently coalesce onto a running 'light' job —
 * see runExclusive below.
 */
type JobKind = 'light' | 'full';

let inFlight: Promise<void> | null = null;
let inFlightKind: JobKind | null = null;
/** A 'full' request queued behind a running 'light' job (see runExclusive). */
let queuedFull: Promise<void> | null = null;

/**
 * Run one sync job at a time. Concurrent callers of the same-or-lighter kind
 * share the running promise. A 'full' request that arrives while a 'light'
 * job is running is queued to run for real — a fresh `backfill(true)` — once
 * the current job exits, instead of silently attaching to the lighter job and
 * never actually re-backfilling.
 * Errors are published to the store (never rethrown): 401 leaves a one-shot
 * notice for Connect.tsx and clears the token but keeps cached data;
 * everything else surfaces as a retryable error banner.
 */
function runExclusive(kind: JobKind, job: (gen: number) => Promise<void>): Promise<void> {
  if (inFlight) {
    if (kind === 'full' && inFlightKind !== 'full') {
      if (!queuedFull) {
        const afterCurrent = inFlight;
        const queuedAtGen = generation;
        queuedFull = afterCurrent
          .then(() => {
            // If cancelSync() ran while we were waiting, the whole queue was
            // torn down (e.g. sign-out) — don't start a fresh job on its
            // behalf; cancelSync() awaits this promise too.
            if (generation !== queuedAtGen) return;
            return runExclusive('full', job);
          })
          .finally(() => {
            queuedFull = null;
          });
      }
      return queuedFull;
    }
    return inFlight;
  }
  const myGen = generation;
  inFlightKind = kind;
  inFlight = (async () => {
    try {
      await job(myGen);
    } catch (e) {
      if (e instanceof UpAuthError) {
        // Contract #2: set the notice BEFORE clearing the token — clearing it
        // flips hasSession() false, which immediately unmounts SyncBanner (the
        // only other reader of the sync-store error), so Connect.tsx needs its
        // own copy to show once the user lands there.
        useSession.getState().setNotice(AUTH_FAIL_MESSAGE);
        useSession.getState().setToken(null);
        useSyncStore.getState().fail(AUTH_FAIL_MESSAGE);
      } else {
        const message =
          e instanceof TypeError
            ? 'Sync failed — you appear to be offline.'
            : e instanceof Error && e.message
              ? e.message
              : 'Sync failed. Try again.';
        useSyncStore.getState().fail(message);
      }
    } finally {
      inFlight = null;
      inFlightKind = null;
    }
  })();
  return inFlight;
}

/**
 * Contract #1: cancel any in-flight sync job. Bumps the generation counter so
 * the running job (and any job queued behind it) stops writing to Dexie at
 * its next checkpoint, then waits for it to fully exit. Safe to call when
 * idle — resolves immediately. Deliberately leaves the sync store as-is
 * (callers like sign-out are about to tear down/navigate away regardless).
 */
export async function cancelSync(): Promise<void> {
  generation++;
  await inFlight;
  await queuedFull;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * App-start sync. Demo mode → seed the demo dataset (idempotent). Live: no-op
 * when the initial backfill is done and the sync depth is unchanged; otherwise
 * run a full backfill (also replaces leftover demo rows after connecting).
 */
export async function ensureInitialSync(): Promise<void> {
  const session = useSession.getState();
  if (session.demo) {
    await seedDemoData();
    await mirrorLastSyncedAt();
    return;
  }
  if (!session.token) return;
  return runExclusive('light', async (gen) => {
    const [initialDone, syncedDepth, demoSeeded] = await Promise.all([
      getMeta<boolean>('initialSyncDone'),
      getMeta<number>('syncedDepthMonths'),
      getMeta<boolean>('demoSeeded'),
    ]);
    if (initialDone === true && demoSeeded !== true && syncedDepth === getSyncDepth()) {
      await mirrorLastSyncedAt();
      return;
    }
    // Depth change or stale demo rows: drop whatever the backfill doesn't return.
    await backfill(initialDone === true || demoSeeded === true, gen);
  });
}

/** Pull-to-refresh / foreground / "Sync now". Demo mode resolves immediately. */
export async function incrementalSync(): Promise<void> {
  const session = useSession.getState();
  if (session.demo) return;
  if (!session.token) return;
  return runExclusive('light', async (gen) => {
    const [initialDone, lastSyncedAt, demoSeeded] = await Promise.all([
      getMeta<boolean>('initialSyncDone'),
      getMeta<string>('lastSyncedAt'),
      getMeta<boolean>('demoSeeded'),
    ]);
    if (initialDone !== true || !lastSyncedAt || demoSeeded === true) {
      await backfill(demoSeeded === true, gen);
      return;
    }
    await incremental(lastSyncedAt, gen);
  });
}

/**
 * "Force full re-sync" / sync-depth change. Re-backfills everything and drops
 * transactions outside the fresh result set; budgets and snapshots are kept.
 * Demo mode: regenerate the deterministic demo dataset. Kind 'full': if a
 * lighter job is already running, this queues a real backfill(true) to run
 * once it finishes rather than silently attaching to it (finding (d)).
 */
export async function fullResync(): Promise<void> {
  const session = useSession.getState();
  if (session.demo) {
    await setMeta('demoSeeded', false);
    await seedDemoData();
    await mirrorLastSyncedAt();
    return;
  }
  if (!session.token) return;
  return runExclusive('full', (gen) => backfill(true, gen));
}
