import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import Dexie from 'dexie';
import { format, parseISO, subDays } from 'date-fns';
import { ArrowRightLeft, LoaderCircle } from 'lucide-react';
import { db } from '../lib/db';
import type { TransactionRow } from '../lib/db';
import { formatCents, heroParts } from '../lib/money';
import { accountBalanceDaily, categoryColor, dayKeyOf, monthKeyOf } from '../lib/metrics';
import NavHeader from '../components/NavHeader';
import Sparkline from '../components/Sparkline';
import TxRow from '../components/TxRow';
import EmptyState from '../components/EmptyState';

const PAGE_SIZE = 50;

const OWNERSHIP_LABEL: Record<'INDIVIDUAL' | 'JOINT', string> = {
  INDIVIDUAL: 'Individual',
  JOINT: '2Up',
};

const ACCOUNT_TYPE_LABEL: Record<'TRANSACTIONAL' | 'SAVER' | 'HOME_LOAN', string> = {
  TRANSACTIONAL: 'Spending',
  SAVER: 'Saver',
  HOME_LOAN: 'Home Loan',
};

function dayLabel(dayKey: string): string {
  const today = format(new Date(), 'yyyy-MM-dd');
  const yesterday = format(subDays(new Date(), 1), 'yyyy-MM-dd');
  if (dayKey === today) return 'Today';
  if (dayKey === yesterday) return 'Yesterday';
  return format(parseISO(dayKey), 'EEEE d MMMM');
}

function AccountDetailSkeleton() {
  return (
    <div className="pb-24">
      <NavHeader title="Account" back />
      <div className="flex flex-col items-center px-4 pt-3">
        <div className="skeleton h-3 w-20 rounded" />
        <div className="skeleton mt-2 h-10 w-48 rounded-lg" />
        <div className="skeleton mt-4 h-16 w-full rounded-xl" />
      </div>
      <div className="mt-6 px-4">
        <div className="skeleton h-16 w-full rounded-card" />
      </div>
      <div className="mt-6 space-y-2 px-4">
        <div className="skeleton h-4 w-24 rounded" />
        <div className="skeleton h-14 w-full rounded-xl" />
        <div className="skeleton h-14 w-full rounded-xl" />
        <div className="skeleton h-14 w-full rounded-xl" />
      </div>
    </div>
  );
}

/**
 * AccountDetail — balance hero, 90-day per-account balance sparkline (transfers
 * included), this-month in/out, and a day-grouped feed paged 50 rows at a time
 * (an IntersectionObserver sentinel loads the next page).
 */
export default function AccountDetail(): JSX.Element {
  const { id } = useParams<{ id: string }>();
  const accountId = id ?? '';

  // Resolve undefined = still loading, null = not found, object = found.
  const account = useLiveQuery(
    () => db.accounts.get(accountId).then((a) => a ?? null),
    [accountId],
  );
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const allRows = useLiveQuery(
    () =>
      db.transactions
        .where('[accountId+createdAt]')
        .between([accountId, Dexie.minKey], [accountId, Dexie.maxKey])
        .toArray(),
    [accountId],
  );

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  useEffect(() => setVisibleCount(PAGE_SIZE), [accountId]);

  const sortedRows = useMemo(() => {
    if (!allRows) return undefined;
    return [...allRows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [allRows]);

  const visibleRows = sortedRows?.slice(0, visibleCount) ?? [];
  const hasMore = (sortedRows?.length ?? 0) > visibleCount;

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  // Re-subscribes on every account switch (not just when `hasMore` changes):
  // IntersectionObserver only fires on a *change* of intersection state, so a
  // fresh sentinel that happens to already be on-screen (a short account
  // history right after navigating) would otherwise never trigger a page
  // load. A brand-new observer always delivers an initial callback with the
  // current state as soon as `observe()` is called.
  useEffect(() => {
    if (!hasMore) return;
    const el = sentinelRef.current;
    if (!el) return;
    const root = el.closest('.screen-scroll');
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) setVisibleCount((c) => c + PAGE_SIZE);
      },
      { root: root ?? null, rootMargin: '200px 0px', threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, accountId]);

  const categoriesById = useMemo(
    () => new Map((categories ?? []).map((c) => [c.id, c])),
    [categories],
  );

  const sparkPoints = useMemo(() => {
    if (!account || !allRows) return [];
    return accountBalanceDaily(account.balanceCents, allRows, 90);
  }, [account, allRows]);

  const monthStats = useMemo(() => {
    if (!allRows) return { inCents: 0, outCents: 0 };
    const thisMonthKey = monthKeyOf(new Date().toISOString());
    let inCents = 0;
    let outCents = 0;
    for (const t of allRows) {
      if (monthKeyOf(t.createdAt) !== thisMonthKey) continue;
      if (t.amountCents > 0) inCents += t.amountCents;
      else outCents += -t.amountCents;
    }
    return { inCents, outCents };
  }, [allRows]);

  const groups = useMemo(() => {
    const out: { day: string; rows: TransactionRow[] }[] = [];
    for (const t of visibleRows) {
      const day = dayKeyOf(t.createdAt);
      const last = out[out.length - 1];
      if (last && last.day === day) last.rows.push(t);
      else out.push({ day, rows: [t] });
    }
    return out;
  }, [visibleRows]);

  if (account === undefined || allRows === undefined) return <AccountDetailSkeleton />;

  if (account === null) {
    return (
      <div className="pb-24">
        <NavHeader title="Account" back />
        <EmptyState
          icon={ArrowRightLeft}
          title="Account not found"
          body="It may have been removed from your Up accounts."
        />
      </div>
    );
  }

  const hero = heroParts(account.balanceCents);
  const subtitle = `${OWNERSHIP_LABEL[account.ownershipType]} · ${ACCOUNT_TYPE_LABEL[account.accountType]}`;

  return (
    <div className="pb-24">
      <NavHeader title={account.displayName} back subtitle={subtitle} />

      {/* Balance hero + 90-day trend. */}
      <div className="px-4 pb-1 pt-2 text-center">
        <p className="text-[13px] font-medium uppercase tracking-[0.05em] text-muted">Balance</p>
        <p className="tabular mt-1 text-[36px] font-bold leading-10 tracking-[-0.4px] text-ink">
          {hero.neg ? '-' : ''}${hero.dollars}
          <span className="text-[0.55em] font-semibold text-muted">.{hero.cents}</span>
        </p>
        <div className="mt-3">
          <Sparkline points={sparkPoints} height={64} fill />
        </div>
      </div>

      {/* This month in/out. */}
      <div className="mt-4 px-4">
        <div className="flex items-center justify-around rounded-card bg-surface px-4 py-3.5">
          <div className="text-center">
            <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-muted">
              In this month
            </p>
            <p className="tabular text-[17px] font-semibold text-positive">
              {formatCents(monthStats.inCents, account.currency, 'never')}
            </p>
          </div>
          <div className="h-8 w-px bg-hairline" aria-hidden="true" />
          <div className="text-center">
            <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-muted">
              Out this month
            </p>
            <p className="tabular text-[17px] font-semibold text-ink">
              {formatCents(monthStats.outCents, account.currency, 'never')}
            </p>
          </div>
        </div>
      </div>

      {/* Day-grouped feed. */}
      <div className="mt-6 px-4">
        {groups.length === 0 ? (
          <EmptyState
            icon={ArrowRightLeft}
            title="No activity yet"
            body="Transactions on this account will show up here."
          />
        ) : (
          <div className="flex flex-col gap-5">
            {groups.map((group) => (
              <div key={group.day}>
                <h3 className="px-1 pb-1.5 text-[13px] font-semibold text-muted">
                  {dayLabel(group.day)}
                </h3>
                <div className="-mx-2">
                  {group.rows.map((tx) => (
                    <TxRow
                      key={tx.id}
                      tx={tx}
                      categoryName={
                        tx.categoryId ? (categoriesById.get(tx.categoryId)?.name ?? null) : null
                      }
                      color={categoryColor(tx.parentCategoryId)}
                    />
                  ))}
                </div>
              </div>
            ))}
            {hasMore ? (
              <div ref={sentinelRef} className="flex items-center justify-center py-4">
                <LoaderCircle className="h-4 w-4 animate-spin text-muted" aria-hidden="true" />
                <span className="sr-only">Loading more…</span>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
