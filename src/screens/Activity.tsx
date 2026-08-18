import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { endOfMonth, format, isToday, isYesterday, parseISO, startOfMonth, subMonths } from 'date-fns';
import { Inbox, Search, SlidersHorizontal, X, ChevronDown } from 'lucide-react';
import { db, type CategoryRow, type TransactionRow } from '../lib/db';
import { dayKeyOf, isExternal, merchantKey as merchantKeyOf } from '../lib/metrics';
import NavHeader from '../components/NavHeader';
import Sheet from '../components/Sheet';
import Chip from '../components/Chip';
import TxRow from '../components/TxRow';
import AmountText from '../components/AmountText';
import EmptyState from '../components/EmptyState';

const PAGE = 100;
/** Tint that mirrors --accent; token colors can't take Tailwind alpha modifiers. */
const SELECTED_TINT = 'bg-[#FF7A64]/[0.16] text-accent';
const UNCATEGORIZED = 'uncategorized';

type DatePreset = 'this-month' | 'last-month' | '3m' | 'custom' | null;

interface Filters {
  accountIds: string[];
  /** Set alongside categoryChildId; also doubles as the "Uncategorised" sentinel. */
  categoryParentId: string | null;
  categoryChildId: string | null;
  status: 'ALL' | 'HELD' | 'SETTLED';
  datePreset: DatePreset;
  dateFrom: string | null; // 'YYYY-MM-DD'
  dateTo: string | null;
}

const EMPTY_FILTERS: Filters = {
  accountIds: [],
  categoryParentId: null,
  categoryChildId: null,
  status: 'ALL',
  datePreset: null,
  dateFrom: null,
  dateTo: null,
};

function presetRange(
  preset: DatePreset,
  customFrom: string | null,
  customTo: string | null,
): { from: number; to: number } | null {
  const now = new Date();
  if (preset === 'this-month') return { from: startOfMonth(now).getTime(), to: endOfMonth(now).getTime() };
  if (preset === 'last-month') {
    const m = subMonths(now, 1);
    return { from: startOfMonth(m).getTime(), to: endOfMonth(m).getTime() };
  }
  if (preset === '3m') return { from: startOfMonth(subMonths(now, 2)).getTime(), to: endOfMonth(now).getTime() };
  if (preset === 'custom' && (customFrom || customTo)) {
    const from = customFrom ? new Date(`${customFrom}T00:00:00`).getTime() : -Infinity;
    const to = customTo ? new Date(`${customTo}T23:59:59.999`).getTime() : now.getTime();
    return { from, to };
  }
  return null;
}

function dayLabel(dayKey: string): string {
  const d = parseISO(dayKey);
  if (isToday(d)) return 'Today';
  if (isYesterday(d)) return 'Yesterday';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return format(d, sameYear ? 'EEE, d MMM' : 'd MMM yyyy');
}

function humanizeSlug(id: string): string {
  return id
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** Title-cases a normalized merchant key ("woolworths metro" -> "Woolworths Metro"). */
function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function categoryNameFor(t: TransactionRow, byId: Map<string, CategoryRow>): string | null {
  if (t.categoryId) return byId.get(t.categoryId)?.name ?? humanizeSlug(t.categoryId);
  if (t.parentCategoryId) return byId.get(t.parentCategoryId)?.name ?? humanizeSlug(t.parentCategoryId);
  return null;
}

interface DayGroup {
  dayKey: string;
  net: number;
  rows: TransactionRow[];
}

function SkeletonList(): JSX.Element {
  return (
    <div className="flex flex-col gap-3 px-4 pt-2">
      <div className="skeleton h-4 w-20" />
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex h-[52px] items-center gap-3">
          <div className="skeleton h-9 w-9 flex-none rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-4 w-3/5" />
            <div className="skeleton mt-2 h-3 w-2/5" />
          </div>
          <div className="skeleton h-4 w-14 flex-none" />
        </div>
      ))}
    </div>
  );
}

/**
 * Infinite, day-grouped, filterable transaction feed sourced from Dexie.
 * Query-string params `account` / `category` / `merchant` seed initial
 * filters and render as removable chips.
 */
export default function Activity(): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [merchantFilter, setMerchantFilter] = useState<string | null>(null);

  // Apply URL-seeded filters once per distinct query string (handles both the
  // initial load and later in-app navigation to a new `?category=…` etc.).
  const appliedSearchRef = useRef<string | null>(null);
  useEffect(() => {
    const key = searchParams.toString();
    if (appliedSearchRef.current === key) return;
    appliedSearchRef.current = key;
    const account = searchParams.get('account');
    const category = searchParams.get('category');
    const merchant = searchParams.get('merchant');
    if (account) setFilters((f) => ({ ...f, accountIds: [account] }));
    if (category)
      setFilters((f) => ({ ...f, categoryParentId: category, categoryChildId: searchParams.get('child') }));
    if (merchant) setMerchantFilter(merchant);
  }, [searchParams]);

  function clearUrlParam(key: string): void {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(key);
        return next;
      },
      { replace: true },
    );
  }

  const [searchInput, setSearchInput] = useState('');
  const [searchDebounced, setSearchDebounced] = useState('');
  useEffect(() => {
    const t = window.setTimeout(() => setSearchDebounced(searchInput.trim().toLowerCase()), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [expandedParent, setExpandedParent] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);

  // Reset the window whenever the effective query changes.
  useEffect(() => {
    setLimit(PAGE);
  }, [filters, merchantFilter, searchDebounced]);

  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);

  const accountById = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a])), [accounts]);
  const categoryById = useMemo(() => new Map((categories ?? []).map((c) => [c.id, c])), [categories]);
  const parents = useMemo(
    () => (categories ?? []).filter((c) => c.parentId === null).sort((a, b) => a.name.localeCompare(b.name)),
    [categories],
  );
  const childrenByParent = useMemo(() => {
    const m = new Map<string, CategoryRow[]>();
    for (const c of categories ?? []) {
      if (!c.parentId) continue;
      const list = m.get(c.parentId) ?? [];
      list.push(c);
      m.set(c.parentId, list);
    }
    for (const list of m.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return m;
  }, [categories]);

  const predicate = useMemo(() => {
    const range = presetRange(filters.datePreset, filters.dateFrom, filters.dateTo);
    const accSet = filters.accountIds.length ? new Set(filters.accountIds) : null;
    return (t: TransactionRow): boolean => {
      if (accSet && !accSet.has(t.accountId)) return false;
      if (filters.status !== 'ALL' && t.status !== filters.status) return false;
      if (filters.categoryChildId) {
        if (t.categoryId !== filters.categoryChildId) return false;
      } else if (filters.categoryParentId === UNCATEGORIZED) {
        if (t.parentCategoryId !== null) return false;
      } else if (filters.categoryParentId) {
        if (t.parentCategoryId !== filters.categoryParentId) return false;
      }
      if (range) {
        const ts = parseISO(t.createdAt).getTime();
        if (ts < range.from || ts > range.to) return false;
      }
      if (merchantFilter && merchantKeyOf(t.description) !== merchantFilter) return false;
      if (searchDebounced) {
        const hay = [t.description, t.rawText ?? '', t.message ?? '', ...t.tags].join(' ').toLowerCase();
        if (!hay.includes(searchDebounced)) return false;
      }
      return true;
    };
  }, [filters, merchantFilter, searchDebounced]);

  // Fetch one extra row to detect "more" without a separate count query; this
  // also self-throttles the infinite-scroll sentinel (see effect below).
  const fetched = useLiveQuery(
    () => db.transactions.orderBy('createdAt').reverse().filter(predicate).limit(limit + 1).toArray(),
    [predicate, limit],
  );

  const loading = fetched === undefined;
  const hasMore = (fetched?.length ?? 0) > limit;
  const rows = (fetched ?? []).slice(0, limit);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const root = el.closest('.screen-scroll');
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) setLimit((l) => l + PAGE);
      },
      { root: root ?? null, rootMargin: '600px 0px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore]);

  const groups = useMemo<DayGroup[]>(() => {
    const map = new Map<string, DayGroup>();
    const order: string[] = [];
    for (const t of rows) {
      const key = dayKeyOf(t.createdAt);
      let g = map.get(key);
      if (!g) {
        g = { dayKey: key, net: 0, rows: [] };
        map.set(key, g);
        order.push(key);
      }
      g.rows.push(t);
      if (isExternal(t)) g.net += t.amountCents;
    }
    return order.map((k) => map.get(k)!);
  }, [rows]);

  function toggleAccount(id: string): void {
    setFilters((f) => ({
      ...f,
      accountIds: f.accountIds.includes(id) ? f.accountIds.filter((x) => x !== id) : [...f.accountIds, id],
    }));
  }
  function removeAccount(id: string): void {
    setFilters((f) => ({ ...f, accountIds: f.accountIds.filter((x) => x !== id) }));
    if (searchParams.get('account') === id) clearUrlParam('account');
  }
  function clearCategory(): void {
    setFilters((f) => ({ ...f, categoryParentId: null, categoryChildId: null }));
    if (searchParams.get('category')) clearUrlParam('category');
    if (searchParams.get('child')) clearUrlParam('child');
  }
  function clearDate(): void {
    setFilters((f) => ({ ...f, datePreset: null, dateFrom: null, dateTo: null }));
  }
  function clearMerchant(): void {
    setMerchantFilter(null);
    if (searchParams.get('merchant')) clearUrlParam('merchant');
  }
  function clearEverything(): void {
    setFilters(EMPTY_FILTERS);
    setMerchantFilter(null);
    setSearchInput('');
    setSearchParams({}, { replace: true });
  }
  function clearSheetFilters(): void {
    setFilters(EMPTY_FILTERS);
  }

  const categoryChipLabel = filters.categoryChildId
    ? (categoryById.get(filters.categoryChildId)?.name ?? humanizeSlug(filters.categoryChildId))
    : filters.categoryParentId === UNCATEGORIZED
      ? 'Uncategorised'
      : filters.categoryParentId
        ? (categoryById.get(filters.categoryParentId)?.name ?? humanizeSlug(filters.categoryParentId))
        : null;

  const dateChipLabel =
    filters.datePreset === 'this-month'
      ? 'This month'
      : filters.datePreset === 'last-month'
        ? 'Last month'
        : filters.datePreset === '3m'
          ? 'Last 3 months'
          : filters.datePreset === 'custom'
            ? filters.dateFrom
              ? `${filters.dateFrom}${filters.dateTo ? ` – ${filters.dateTo}` : ''}`
              : filters.dateTo
                ? `Until ${filters.dateTo}`
                : 'Custom range'
            : null;

  const sheetFiltersActive =
    filters.accountIds.length > 0 ||
    filters.categoryParentId !== null ||
    filters.categoryChildId !== null ||
    filters.status !== 'ALL' ||
    filters.datePreset !== null;
  const hasActiveFilters = sheetFiltersActive || merchantFilter !== null || searchDebounced !== '';

  return (
    <>
      <NavHeader title="Activity" />

      <div className="pb-24">
        <div className="px-4 pb-3">
          <div className="flex h-11 items-center gap-2 rounded-xl bg-surface-2 px-3">
            <Search className="h-4 w-4 flex-none text-muted" aria-hidden />
            <input
              type="search"
              inputMode="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search transactions"
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink placeholder:text-muted focus:outline-none"
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchInput('')}
                className="pressable -mr-1 grid h-6 w-6 flex-none place-items-center rounded-full text-muted"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto px-4 pb-4" style={{ WebkitOverflowScrolling: 'touch' }}>
          <Chip
            label="Filters"
            icon={<SlidersHorizontal />}
            selected={sheetFiltersActive}
            onClick={() => setSheetOpen(true)}
          />
          {filters.accountIds.map((id) => (
            <Chip
              key={`acc-${id}`}
              label={accountById.get(id)?.displayName ?? 'Account'}
              selected
              onRemove={() => removeAccount(id)}
            />
          ))}
          {categoryChipLabel ? <Chip label={categoryChipLabel} selected onRemove={clearCategory} /> : null}
          {filters.status !== 'ALL' ? (
            <Chip
              label={filters.status === 'HELD' ? 'Pending' : 'Settled'}
              selected
              onRemove={() => setFilters((f) => ({ ...f, status: 'ALL' }))}
            />
          ) : null}
          {dateChipLabel ? <Chip label={dateChipLabel} selected onRemove={clearDate} /> : null}
          {merchantFilter ? (
            <Chip label={titleCase(merchantFilter)} selected onRemove={clearMerchant} />
          ) : null}
        </div>

        {loading ? (
          <SkeletonList />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title="No transactions found"
            body={hasActiveFilters ? 'Try adjusting your search or filters.' : 'Nothing here yet.'}
            action={hasActiveFilters ? { label: 'Clear filters', onClick: clearEverything } : undefined}
          />
        ) : (
          <div className="px-4">
            {groups.map((g) => (
              <div key={g.dayKey}>
                <div
                  className="blur-chrome sticky z-10 -mx-4 flex items-center justify-between border-b border-hairline px-4 py-2"
                  style={{ top: 'calc(env(safe-area-inset-top) + 44px)' }}
                >
                  <span className="text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">
                    {dayLabel(g.dayKey)}
                  </span>
                  <AmountText cents={g.net} size="sm" colorize className="font-medium" />
                </div>
                <div className="flex flex-col">
                  {g.rows.map((tx) => (
                    <TxRow
                      key={tx.id}
                      tx={tx}
                      categoryName={categoryNameFor(tx, categoryById)}
                      showAccount={accountById.get(tx.accountId)?.displayName}
                    />
                  ))}
                </div>
              </div>
            ))}
            {hasMore ? <div ref={sentinelRef} aria-hidden className="h-10" /> : null}
          </div>
        )}
      </div>

      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Filters">
        <div className="mt-1">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">Accounts</h3>
          <div className="flex flex-wrap gap-2">
            {(accounts ?? []).map((a) => (
              <Chip
                key={a.id}
                label={a.displayName}
                selected={filters.accountIds.includes(a.id)}
                onClick={() => toggleAccount(a.id)}
              />
            ))}
          </div>
        </div>

        <div className="mt-5">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">Category</h3>
          <div className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...f, categoryParentId: null, categoryChildId: null }))}
              className={`pressable chrome flex h-11 items-center rounded-lg px-3 text-left text-[15px] ${
                !filters.categoryParentId && !filters.categoryChildId ? `${SELECTED_TINT} font-medium` : 'text-ink'
              }`}
            >
              All categories
            </button>
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...f, categoryParentId: UNCATEGORIZED, categoryChildId: null }))}
              className={`pressable chrome flex h-11 items-center rounded-lg px-3 text-left text-[15px] ${
                filters.categoryParentId === UNCATEGORIZED ? `${SELECTED_TINT} font-medium` : 'text-ink'
              }`}
            >
              Uncategorised
            </button>
            {parents.map((p) => {
              const children = childrenByParent.get(p.id) ?? [];
              const expanded = expandedParent === p.id;
              const selected = filters.categoryParentId === p.id && !filters.categoryChildId;
              return (
                <div key={p.id}>
                  <div className={`flex items-center rounded-lg ${selected ? SELECTED_TINT : ''}`}>
                    <button
                      type="button"
                      onClick={() => setFilters((f) => ({ ...f, categoryParentId: p.id, categoryChildId: null }))}
                      className={`pressable h-11 flex-1 truncate rounded-lg px-3 text-left text-[15px] ${
                        selected ? 'font-medium' : 'text-ink'
                      }`}
                    >
                      {p.name}
                    </button>
                    {children.length ? (
                      <button
                        type="button"
                        aria-label={expanded ? `Collapse ${p.name}` : `Expand ${p.name}`}
                        onClick={() => setExpandedParent(expanded ? null : p.id)}
                        className="pressable grid h-11 w-11 flex-none place-items-center rounded-lg text-muted"
                      >
                        <ChevronDown
                          className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
                          aria-hidden
                        />
                      </button>
                    ) : null}
                  </div>
                  {expanded && children.length ? (
                    <div className="ml-3 flex flex-col gap-1 border-l border-hairline py-1 pl-3">
                      {children.map((c) => {
                        const childSelected = filters.categoryChildId === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setFilters((f) => ({ ...f, categoryParentId: p.id, categoryChildId: c.id }))
                            }
                            className={`pressable chrome flex h-10 items-center truncate rounded-lg px-3 text-left text-[14px] ${
                              childSelected ? `${SELECTED_TINT} font-medium` : 'text-ink'
                            }`}
                          >
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-5">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">Status</h3>
          <div className="flex gap-2">
            <Chip label="All" selected={filters.status === 'ALL'} onClick={() => setFilters((f) => ({ ...f, status: 'ALL' }))} />
            <Chip
              label="Pending"
              selected={filters.status === 'HELD'}
              onClick={() => setFilters((f) => ({ ...f, status: 'HELD' }))}
            />
            <Chip
              label="Settled"
              selected={filters.status === 'SETTLED'}
              onClick={() => setFilters((f) => ({ ...f, status: 'SETTLED' }))}
            />
          </div>
        </div>

        <div className="mt-5">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">Date range</h3>
          <div className="flex flex-wrap gap-2">
            <Chip
              label="This month"
              selected={filters.datePreset === 'this-month'}
              onClick={() => setFilters((f) => ({ ...f, datePreset: 'this-month' }))}
            />
            <Chip
              label="Last month"
              selected={filters.datePreset === 'last-month'}
              onClick={() => setFilters((f) => ({ ...f, datePreset: 'last-month' }))}
            />
            <Chip
              label="Last 3 months"
              selected={filters.datePreset === '3m'}
              onClick={() => setFilters((f) => ({ ...f, datePreset: '3m' }))}
            />
            <Chip
              label="Custom"
              selected={filters.datePreset === 'custom'}
              onClick={() => setFilters((f) => ({ ...f, datePreset: 'custom' }))}
            />
          </div>
          {filters.datePreset === 'custom' ? (
            <div className="mt-3 flex items-center gap-2">
              <input
                type="date"
                value={filters.dateFrom ?? ''}
                onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value || null }))}
                className="h-11 min-w-0 flex-1 rounded-lg bg-surface-2 px-3 text-[15px] text-ink [color-scheme:dark]"
              />
              <span className="text-muted">–</span>
              <input
                type="date"
                value={filters.dateTo ?? ''}
                onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value || null }))}
                className="h-11 min-w-0 flex-1 rounded-lg bg-surface-2 px-3 text-[15px] text-ink [color-scheme:dark]"
              />
            </div>
          ) : null}
        </div>

        <div className="mt-6 flex items-center justify-between gap-3 border-t border-hairline pt-4">
          <button
            type="button"
            onClick={clearSheetFilters}
            className="pressable chrome h-11 rounded-full px-4 text-[15px] font-medium text-muted"
          >
            Clear all
          </button>
          <button
            type="button"
            onClick={() => setSheetOpen(false)}
            className="pressable chrome h-11 flex-1 rounded-full bg-accent text-[15px] font-semibold text-bg"
          >
            Done
          </button>
        </div>
      </Sheet>
    </>
  );
}
