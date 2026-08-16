import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { differenceInCalendarDays, parseISO, startOfDay, subMonths } from 'date-fns';
import { ArrowDownRight, ArrowUpRight, Landmark, Settings as SettingsIcon } from 'lucide-react';
import { db } from '../lib/db';
import { formatCents, heroParts } from '../lib/money';
import { useSession, useSyncStore } from '../lib/settings';
import { incrementalSync } from '../lib/sync';
import {
  categoryColor,
  categoryRollup,
  isExternal,
  monthKeyOf,
  netWorthDaily,
  summarize,
} from '../lib/metrics';
import { detectRecurring, recurringMonthlyTotal } from '../lib/recurring';
import type { RecurringItem } from '../lib/recurring';
import Card from '../components/Card';
import TxRow from '../components/TxRow';
import AmountText from '../components/AmountText';
import Sparkline from '../components/Sparkline';
import EmptyState from '../components/EmptyState';
import PullToRefresh from '../components/PullToRefresh';

/** Time-of-day greeting used in the Home header. */
function greetingFor(date: Date): string {
  const h = date.getHours();
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 21) return 'Good evening';
  return 'Good night';
}

/**
 * Animated integer count-up. Starts at 0 on first mount, then eases from the
 * previously displayed value to any new target (e.g. after pull-to-refresh).
 * Respects prefers-reduced-motion by jumping straight to the target.
 */
function useCountUp(target: number, duration = 700): number {
  const [value, setValue] = useState(0);
  // Latest displayed value, updated synchronously (not just on render) so an
  // interrupted animation always resumes from what's currently on screen
  // rather than a stale baseline captured before the interruption.
  const valueRef = useRef(0);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const start = valueRef.current;

    if (prefersReduced || start === target) {
      valueRef.current = target;
      setValue(target);
      return;
    }

    let raf = 0;
    const startTime = performance.now();
    const delta = target - start;
    const tick = (now: number) => {
      const t = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(start + delta * eased);
      valueRef.current = next;
      setValue(next);
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return value;
}

function FlowStat({
  label,
  cents,
  color,
  sign = 'never',
}: {
  label: string;
  cents: number;
  color: string;
  sign?: 'never' | 'auto';
}) {
  return (
    <div className="text-center">
      <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-muted">{label}</p>
      <p className={`tabular text-[15px] font-semibold ${color}`}>
        {formatCents(cents, 'AUD', sign)}
      </p>
    </div>
  );
}

function DeltaBadge({ current, previous }: { current: number; previous: number | undefined }) {
  if (previous === undefined || previous === 0) {
    return <span className="flex-none text-[12px] font-medium text-muted">New</span>;
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return <span className="flex-none text-[12px] font-medium text-muted">Flat</span>;
  const up = pct > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  // More spend than last month reads as a regression (danger); less reads as good (positive).
  const color = up ? 'text-danger' : 'text-positive';
  return (
    <span className={`flex flex-none items-center gap-0.5 text-[12px] font-medium ${color}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {Math.abs(pct)}%
    </span>
  );
}

function dueLabel(item: RecurringItem): string {
  const days = differenceInCalendarDays(parseISO(item.nextDue), startOfDay(new Date()));
  if (item.status === 'overdue') return days === 0 ? 'Due today' : `${Math.abs(days)}d overdue`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return `Due in ${days}d`;
}

function HomeSkeleton() {
  return (
    <div className="px-4 pb-24 pt-[calc(env(safe-area-inset-top)+14px)]">
      <div className="flex items-center justify-between">
        <div className="skeleton h-7 w-40 rounded-lg" />
        <div className="skeleton h-10 w-10 rounded-full" />
      </div>
      <div className="mt-8 flex flex-col items-center gap-3">
        <div className="skeleton h-3 w-24 rounded" />
        <div className="skeleton h-11 w-52 rounded-lg" />
      </div>
      <div className="mt-6 space-y-2">
        <div className="skeleton h-2.5 w-full rounded-full" />
        <div className="mt-3 flex justify-center gap-8">
          <div className="skeleton h-8 w-14 rounded-lg" />
          <div className="skeleton h-8 w-14 rounded-lg" />
          <div className="skeleton h-8 w-14 rounded-lg" />
        </div>
      </div>
      <div className="mt-8 space-y-4">
        <div className="skeleton h-40 w-full rounded-card" />
        <div className="skeleton h-24 w-full rounded-card" />
        <div className="skeleton h-32 w-full rounded-card" />
        <div className="skeleton h-52 w-full rounded-card" />
      </div>
    </div>
  );
}

/**
 * Home — the signature screen. Hero net worth (count-up + 90-day sparkline
 * behind the number) with the month's flow bar beneath, then Spending /
 * Accounts / Recurring / Recent activity summary cards.
 */
export default function Home(): JSX.Element {
  const demo = useSession((s) => s.demo);
  const syncStatus = useSyncStore((s) => s.status);

  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const snapshots = useLiveQuery(() => db.snapshots.toArray(), []);

  const greeting = useMemo(() => greetingFor(new Date()), []);

  // Local day marker used to recompute month keys across a local midnight —
  // useMemo([]) would otherwise freeze "this/last month" at mount forever.
  // Refreshed whenever the tab becomes visible again (cheap, no timers).
  const [dayKey, setDayKey] = useState(() => new Date().toDateString());
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setDayKey(new Date().toDateString());
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    // Also roll over at local midnight while continuously foregrounded —
    // visibilitychange never fires for a screen that just stays open.
    // Re-armed via the dayKey dep once it fires (or a visibility bump lands).
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = window.setTimeout(
      () => setDayKey(new Date().toDateString()),
      nextMidnight.getTime() - now.getTime() + 1000,
    );
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearTimeout(timer);
    };
  }, [dayKey]);

  const totalCents = useMemo(
    () => (accounts ?? []).reduce((sum, a) => sum + a.balanceCents, 0),
    [accounts],
  );
  const animatedCents = useCountUp(totalCents);
  const hero = heroParts(animatedCents);

  const sparkPoints = useMemo(
    () => netWorthDaily(totalCents, transactions ?? [], 90, snapshots),
    [totalCents, transactions, snapshots],
  );

  const thisMonthKey = useMemo(() => monthKeyOf(new Date().toISOString()), [dayKey]);
  const lastMonthKey = useMemo(
    () => monthKeyOf(subMonths(new Date(), 1).toISOString()),
    [dayKey],
  );

  const thisMonthRows = useMemo(
    () => (transactions ?? []).filter((t) => monthKeyOf(t.createdAt) === thisMonthKey),
    [transactions, thisMonthKey],
  );
  const lastMonthRows = useMemo(
    () => (transactions ?? []).filter((t) => monthKeyOf(t.createdAt) === lastMonthKey),
    [transactions, lastMonthKey],
  );

  const monthSummary = useMemo(() => summarize(thisMonthRows), [thisMonthRows]);
  const flowScale = Math.max(monthSummary.incomeCents, monthSummary.spendingCents, 1);
  const incomePct = (monthSummary.incomeCents / flowScale) * 100;
  const spendingPct = Math.min((monthSummary.spendingCents / flowScale) * 100, 100);

  const catThis = useMemo(
    () => categoryRollup(thisMonthRows, categories ?? []).slice(0, 5),
    [thisMonthRows, categories],
  );
  const catLastMap = useMemo(() => {
    const rolled = categoryRollup(lastMonthRows, categories ?? []);
    return new Map(rolled.map((c) => [c.categoryId, c.cents]));
  }, [lastMonthRows, categories]);

  const spendingAccountsTotal = useMemo(
    () =>
      (accounts ?? [])
        .filter((a) => a.accountType === 'TRANSACTIONAL')
        .reduce((sum, a) => sum + a.balanceCents, 0),
    [accounts],
  );
  const saversAccountsTotal = useMemo(
    () =>
      (accounts ?? [])
        .filter((a) => a.accountType === 'SAVER')
        .reduce((sum, a) => sum + a.balanceCents, 0),
    [accounts],
  );

  const recurringItems = useMemo(() => detectRecurring(transactions ?? []), [transactions]);
  const recurringTotal = useMemo(() => recurringMonthlyTotal(recurringItems), [recurringItems]);
  const nextRecurring = recurringItems.slice(0, 2);

  const categoriesById = useMemo(
    () => new Map((categories ?? []).map((c) => [c.id, c])),
    [categories],
  );

  const recentActivity = useMemo(
    () =>
      [...(transactions ?? [])]
        .filter(isExternal)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 5),
    [transactions],
  );

  const header = (
    <>
      <div className="flex items-center justify-between px-4 pb-1 pt-[calc(env(safe-area-inset-top)+14px)]">
        <h1 className="text-[28px] font-bold leading-tight tracking-[-0.3px] text-ink">
          {greeting}
        </h1>
        <Link
          to="/settings"
          aria-label="Settings"
          className="pressable chrome grid h-10 w-10 flex-none place-items-center rounded-full bg-surface-2 text-ink"
        >
          <SettingsIcon className="h-5 w-5" aria-hidden="true" />
        </Link>
      </div>
      {demo ? (
        <div className="px-4 pb-1 pt-1">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-full bg-surface-2 px-3 py-1.5 text-[12px] font-medium text-muted">
            <span>Demo data — connect your Up account in</span>
            <Link to="/settings" className="font-semibold text-accent">
              Settings
            </Link>
          </div>
        </div>
      ) : null}
    </>
  );

  const loading =
    accounts === undefined ||
    categories === undefined ||
    transactions === undefined ||
    snapshots === undefined;

  if (loading) return <HomeSkeleton />;

  const empty = accounts.length === 0;
  if (empty && syncStatus === 'syncing') return <HomeSkeleton />;

  if (empty) {
    return (
      <PullToRefresh onRefresh={incrementalSync}>
        <div className="pb-24">
          {header}
          <EmptyState
            icon={Landmark}
            title="Nothing synced yet"
            body="Pull down to sync your Up accounts, or check your connection in Settings."
            action={{
              label: 'Sync now',
              onClick: () => {
                void incrementalSync();
              },
            }}
          />
        </div>
      </PullToRefresh>
    );
  }

  return (
    <PullToRefresh onRefresh={incrementalSync}>
      <div className="pb-24">
        {header}

        {/* Hero: net worth count-up with the 90-day sparkline behind the number. */}
        <div className="px-4 pb-1 pt-3 text-center">
          <div className="relative mx-auto" style={{ height: 84 }}>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-[0.18]"
            >
              <Sparkline points={sparkPoints} height={84} fill />
            </div>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <p className="text-[13px] font-medium uppercase tracking-[0.06em] text-muted">
                Net worth
              </p>
              <p className="tabular text-[42px] font-extrabold leading-[46px] tracking-[-0.5px] text-ink">
                {hero.neg ? '-' : ''}${hero.dollars}
                <span className="text-[0.55em] font-semibold text-muted">.{hero.cents}</span>
              </p>
            </div>
          </div>

          {/* Flow bar: income green from the left, spending accent overlaid — the
              visible green remainder is the month's net. */}
          <div className="mt-4">
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-surface-2">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-positive"
                style={{ width: `${incomePct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-accent"
                style={{ width: `${spendingPct}%` }}
              />
            </div>
            <div className="mt-3 flex items-center justify-center gap-7">
              <FlowStat label="Income" cents={monthSummary.incomeCents} color="text-positive" />
              <FlowStat label="Spent" cents={monthSummary.spendingCents} color="text-accent" />
              <FlowStat
                label="Net"
                cents={monthSummary.netCents}
                color={monthSummary.netCents >= 0 ? 'text-positive' : 'text-danger'}
                sign="auto"
              />
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-4 px-4">
          <Card title="Spending" to="/insights">
            {catThis.length === 0 ? (
              <p className="py-1 text-[13px] text-muted">No spending yet this month.</p>
            ) : (
              <div className="divide-y divide-hairline">
                {catThis.map((c) => (
                  <div
                    key={c.categoryId}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 flex-none rounded-full"
                        style={{ background: c.color }}
                      />
                      <span className="truncate text-[15px] text-ink">{c.name}</span>
                    </div>
                    <div className="flex flex-none items-center gap-2.5">
                      <DeltaBadge current={c.cents} previous={catLastMap.get(c.categoryId)} />
                      <span className="tabular text-[15px] font-medium text-ink">
                        {formatCents(c.cents, 'AUD', 'never')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Accounts" to="/accounts">
            <div className="flex items-center justify-between py-1.5">
              <div className="flex items-center gap-2.5">
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-muted" />
                <span className="text-[15px] text-ink">Spending</span>
              </div>
              <AmountText
                cents={spendingAccountsTotal}
                colorize={false}
                size="sm"
                className="font-medium"
              />
            </div>
            <div className="flex items-center justify-between py-1.5">
              <div className="flex items-center gap-2.5">
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-gold" />
                <span className="text-[15px] text-ink">Savers</span>
              </div>
              <AmountText
                cents={saversAccountsTotal}
                colorize={false}
                size="sm"
                className="font-medium"
              />
            </div>
          </Card>

          <Card title="Recurring" to="/insights/recurring">
            <div className="mb-2.5 flex items-baseline justify-between">
              <span className="text-[13px] text-muted">
                {recurringItems.length}{' '}
                {recurringItems.length === 1 ? 'subscription' : 'subscriptions'}
              </span>
              <span className="tabular text-[15px] font-semibold text-ink">
                {formatCents(recurringTotal, 'AUD', 'never')}/mo
              </span>
            </div>
            {nextRecurring.length === 0 ? (
              <p className="py-1 text-[13px] text-muted">Nothing detected yet.</p>
            ) : (
              <div className="space-y-3">
                {nextRecurring.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[15px] text-ink">{item.name}</p>
                      <p
                        className={`text-[12px] ${item.status === 'overdue' ? 'text-warn' : 'text-muted'}`}
                      >
                        {dueLabel(item)}
                      </p>
                    </div>
                    <AmountText
                      cents={-item.medianAmountCents}
                      colorize={false}
                      size="sm"
                      className="flex-none font-medium"
                    />
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Recent activity" to="/activity">
            {recentActivity.length === 0 ? (
              <p className="py-1 text-[13px] text-muted">No transactions yet.</p>
            ) : (
              <div className="-mx-2">
                {recentActivity.map((tx) => (
                  <TxRow
                    key={tx.id}
                    tx={tx}
                    categoryName={tx.categoryId ? (categoriesById.get(tx.categoryId)?.name ?? null) : null}
                    color={categoryColor(tx.parentCategoryId)}
                  />
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </PullToRefresh>
  );
}
