// Derived metrics — pure functions over Dexie row arrays (plan §6.5).
// No Dexie value imports here: everything takes plain arrays so it is unit-testable
// and oblivious to whether the rows came from live sync or demo seed.
//
// The one rule that makes the numbers right: a transaction is EXTERNAL iff
// `transferAccountId === null`. Internal transfers (saver moves, round-up sweeps,
// covers) must be excluded from income/spending — but INCLUDED in net-worth
// reconstruction, where every dollar movement is real for the running total.

import {
  endOfMonth,
  format,
  parseISO,
  startOfDay,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns';
import type { CategoryRow, SnapshotRow, TransactionRow } from './db';

// ---------------------------------------------------------------------------
// Predicates & bucketing
// ---------------------------------------------------------------------------

/** External iff not a transfer between the user's own accounts. */
export function isExternal(t: TransactionRow): boolean {
  return t.transferAccountId === null;
}

/** 'YYYY-MM' in the device-local timezone (parse ISO, format local). */
export function monthKeyOf(iso: string): string {
  return format(parseISO(iso), 'yyyy-MM');
}

/** 'YYYY-MM-DD' in the device-local timezone. */
export function dayKeyOf(iso: string): string {
  return format(parseISO(iso), 'yyyy-MM-dd');
}

// ---------------------------------------------------------------------------
// Cash-flow summary
// ---------------------------------------------------------------------------

export interface MonthSummary {
  incomeCents: number;
  /** Returned positive. */
  spendingCents: number;
  netCents: number;
}

/**
 * Income / spending / net over the given rows. External transactions only;
 * HELD counts toward spending (committed money). Spending comes back positive.
 */
export function summarize(rows: TransactionRow[]): MonthSummary {
  let incomeCents = 0;
  let spendingCents = 0;
  for (const t of rows) {
    if (!isExternal(t)) continue;
    if (t.amountCents > 0) incomeCents += t.amountCents;
    else spendingCents += -t.amountCents;
  }
  return { incomeCents, spendingCents, netCents: incomeCents - spendingCents };
}

// ---------------------------------------------------------------------------
// Category rollups
// ---------------------------------------------------------------------------

export interface CategorySpend {
  categoryId: string;
  name: string;
  /** Positive spend total. */
  cents: number;
  color: string;
}

const UNCATEGORIZED_ID = 'uncategorized';
const UNCATEGORIZED_NAME = 'Uncategorised';

/** Fallback for ids missing from the categories table: 'good-life' → "Good Life". */
function humanizeSlug(id: string): string {
  return id
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function rollupBy(
  rows: TransactionRow[],
  keyOf: (t: TransactionRow) => string | null,
  nameOf: (id: string) => string,
  colorOf: (id: string) => string,
): CategorySpend[] {
  const totals = new Map<string, number>();
  for (const t of rows) {
    if (!isExternal(t) || t.amountCents >= 0) continue;
    const id = keyOf(t) ?? UNCATEGORIZED_ID;
    totals.set(id, (totals.get(id) ?? 0) - t.amountCents);
  }
  const out: CategorySpend[] = [];
  for (const [id, cents] of totals) {
    out.push({
      categoryId: id,
      name: id === UNCATEGORIZED_ID ? UNCATEGORIZED_NAME : nameOf(id),
      cents,
      color: id === UNCATEGORIZED_ID ? categoryColor(null) : colorOf(id),
    });
  }
  // Desc by spend; deterministic tie-break so the donut/legend never jitters.
  out.sort((a, b) => b.cents - a.cents || a.categoryId.localeCompare(b.categoryId));
  return out;
}

/** External debits grouped by PARENT category (null → "Uncategorised"), desc by spend. */
export function categoryRollup(rows: TransactionRow[], categories: CategoryRow[]): CategorySpend[] {
  const nameById = new Map(categories.map((c) => [c.id, c.name]));
  return rollupBy(
    rows,
    (t) => t.parentCategoryId,
    (id) => nameById.get(id) ?? humanizeSlug(id),
    (id) => categoryColor(id),
  );
}

/** Same, but grouped by CHILD category id. Color comes from the child's parent. */
export function childRollup(rows: TransactionRow[], categories: CategoryRow[]): CategorySpend[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  return rollupBy(
    rows,
    (t) => t.categoryId,
    (id) => byId.get(id)?.name ?? humanizeSlug(id),
    (id) => {
      const cat = byId.get(id);
      return categoryColor(cat ? (cat.parentId ?? cat.id) : id);
    },
  );
}

// ---------------------------------------------------------------------------
// Merchants
// ---------------------------------------------------------------------------

/** Normalized grouping key: lowercase, strip digits/#/*, collapse whitespace. */
export function merchantKey(description: string): string {
  return description
    .toLowerCase()
    .replace(/[\d#*]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface MerchantSpend {
  key: string;
  /** Most common raw description within the group. */
  label: string;
  count: number;
  /** Positive spend total. */
  cents: number;
}

/** Top merchants by total external debit spend. */
export function topMerchants(rows: TransactionRow[], n: number): MerchantSpend[] {
  interface Group {
    count: number;
    cents: number;
    labels: Map<string, number>;
  }
  const groups = new Map<string, Group>();
  for (const t of rows) {
    if (!isExternal(t) || t.amountCents >= 0) continue;
    const key = merchantKey(t.description);
    if (!key) continue; // all-digit descriptions normalize to nothing — unusable as a key
    let g = groups.get(key);
    if (!g) {
      g = { count: 0, cents: 0, labels: new Map() };
      groups.set(key, g);
    }
    g.count += 1;
    g.cents += -t.amountCents;
    g.labels.set(t.description, (g.labels.get(t.description) ?? 0) + 1);
  }
  const out: MerchantSpend[] = [];
  for (const [key, g] of groups) {
    let label = key;
    let best = 0;
    for (const [desc, count] of g.labels) {
      if (count > best) {
        best = count;
        label = desc;
      }
    }
    out.push({ key, label, count: g.count, cents: g.cents });
  }
  out.sort((a, b) => b.cents - a.cents || b.count - a.count || a.key.localeCompare(b.key));
  return out.slice(0, Math.max(0, n));
}

// ---------------------------------------------------------------------------
// Category colors
// ---------------------------------------------------------------------------

/** Stable palette (plan §7.1). Index 9 is the grey reserved for "Uncategorised". */
export const CATEGORY_PALETTE: string[] = [
  '#FF7A64',
  '#5B8DEF',
  '#3ECF8E',
  '#FFD25F',
  '#B584FF',
  '#FF8FB1',
  '#4DD4E8',
  '#F2994A',
  '#9BE36D',
  '#8F97A8',
];

const GREY = CATEGORY_PALETTE[9];

/** Up's real parent slugs get fixed slots so colors never shift between sessions. */
const KNOWN_PARENT_ORDER = ['good-life', 'home', 'personal', 'transport'];

/** FNV-1a — deterministic across sessions/devices (no Math.random, no insertion order). */
function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Stable, deterministic color for a parent category id.
 * Known Up parents get fixed palette slots; unknown ids hash into slots 0–8
 * (never the grey); null / 'uncategorized' → grey.
 */
export function categoryColor(parentCategoryId: string | null): string {
  if (parentCategoryId === null || parentCategoryId === UNCATEGORIZED_ID) return GREY;
  const fixed = KNOWN_PARENT_ORDER.indexOf(parentCategoryId);
  if (fixed !== -1) return CATEGORY_PALETTE[fixed];
  return CATEGORY_PALETTE[hashString(parentCategoryId) % 9];
}

// ---------------------------------------------------------------------------
// Net-worth reconstruction (plan §6.5)
// ---------------------------------------------------------------------------
//
// For any past instant t inside the synced window:
//   total(t) = currentTotalCents − Σ amountCents of ALL transactions (transfers
//   INCLUDED) with createdAt > t.
// We walk backward one bucket (day/month) at a time from the current total.
// For buckets fully covered by our transaction data (bucket >= the oldest
// transaction's local bucket) the backward reconstruction is exact, so we use
// it and ignore any stored snapshot — a snapshot can be intraday-stale (only
// written on the first sync of a day) while the reconstruction always reflects
// the live current total. Snapshots are only trustworthy — and only consulted
// — for buckets OLDER than our transaction coverage, where reconstruction
// can't see far enough back; if no snapshot exists there either we fall back
// to the (possibly wrong, but best-effort) reconstruction.

export interface SeriesPoint {
  /** 'YYYY-MM-DD' local. */
  date: string;
  cents: number;
}

function reconstructDaily(
  currentCents: number,
  rows: TransactionRow[],
  days: number,
  snapshots?: SnapshotRow[],
): SeriesPoint[] {
  if (days <= 0) return [];
  const todayStart = startOfDay(new Date());
  const todayKey = format(todayStart, 'yyyy-MM-dd');

  // Bucket ALL transactions (transfers included) by local day. Anything with a
  // future timestamp (clock skew) is clamped into today so earlier days stay exact.
  // Track the oldest local day we actually have transaction coverage for —
  // that's the boundary past which reconstruction can no longer be trusted.
  const byDay = new Map<string, number>();
  let oldestTxDay: string | undefined;
  for (const t of rows) {
    const rawKey = dayKeyOf(t.createdAt);
    if (oldestTxDay === undefined || rawKey < oldestTxDay) oldestTxDay = rawKey;
    let key = rawKey;
    if (key > todayKey) key = todayKey;
    byDay.set(key, (byDay.get(key) ?? 0) + t.amountCents);
  }

  const snapByDate = new Map<string, number>();
  if (snapshots) for (const s of snapshots) snapByDate.set(s.date, s.totalCents);

  const points: SeriesPoint[] = new Array<SeriesPoint>(days);
  let running = currentCents; // reconstructed end-of-day value for the day being visited
  for (let i = 0; i < days; i++) {
    const key = i === 0 ? todayKey : format(subDays(todayStart, i), 'yyyy-MM-dd');
    // Fully covered by transaction data (or it's today, i.e. live) → exact
    // reconstruction, ignore any snapshot. Otherwise fall back to a snapshot
    // (which may itself be missing, in which case best-effort reconstruction).
    const covered = i === 0 || (oldestTxDay !== undefined && key >= oldestTxDay);
    const cents = covered ? running : (snapByDate.get(key) ?? running);
    points[days - 1 - i] = { date: key, cents };
    running -= byDay.get(key) ?? 0; // step back to end of the previous day
  }
  return points;
}

/**
 * Daily net-worth series for the last `days` days (oldest → newest, ending today).
 * Pass ALL transactions across all accounts — transfers included.
 */
export function netWorthDaily(
  currentTotalCents: number,
  rows: TransactionRow[],
  days: number,
  snapshots?: SnapshotRow[],
): SeriesPoint[] {
  return reconstructDaily(currentTotalCents, rows, days, snapshots);
}

/**
 * Month-end net-worth points for the last `months` calendar months (oldest →
 * newest). The current month's point is dated today with the live total; prior
 * months are dated at their month-end and reconstructed from transactions where
 * that month is within our transaction coverage, else from a stored snapshot.
 */
export function netWorthMonthEnds(
  currentTotalCents: number,
  rows: TransactionRow[],
  months: number,
  snapshots?: SnapshotRow[],
): SeriesPoint[] {
  if (months <= 0) return [];
  const now = new Date();
  const currentMonthStart = startOfMonth(now);
  const currentMonthKey = format(now, 'yyyy-MM');

  const byMonth = new Map<string, number>();
  let oldestTxMonth: string | undefined;
  for (const t of rows) {
    const rawKey = monthKeyOf(t.createdAt);
    if (oldestTxMonth === undefined || rawKey < oldestTxMonth) oldestTxMonth = rawKey;
    let key = rawKey;
    if (key > currentMonthKey) key = currentMonthKey; // clamp clock skew
    byMonth.set(key, (byMonth.get(key) ?? 0) + t.amountCents);
  }

  const snapByDate = new Map<string, number>();
  if (snapshots) for (const s of snapshots) snapByDate.set(s.date, s.totalCents);

  const points: SeriesPoint[] = new Array<SeriesPoint>(months);
  let running = currentTotalCents; // reconstructed end-of-month value for the month being visited
  for (let i = 0; i < months; i++) {
    const monthStart = subMonths(currentMonthStart, i);
    const monthKey = format(monthStart, 'yyyy-MM');
    const dateKey =
      i === 0 ? format(now, 'yyyy-MM-dd') : format(endOfMonth(monthStart), 'yyyy-MM-dd');
    // Fully covered by transaction data (or it's the current month, i.e. live)
    // → exact reconstruction, ignore any snapshot. Otherwise fall back to a
    // snapshot for that month-end (or best-effort reconstruction if missing).
    const covered = i === 0 || (oldestTxMonth !== undefined && monthKey >= oldestTxMonth);
    const cents = covered ? running : (snapByDate.get(dateKey) ?? running);
    points[months - 1 - i] = { date: dateKey, cents };
    running -= byMonth.get(monthKey) ?? 0; // step back to end of the previous month
  }
  return points;
}

/**
 * Per-account daily balance trend. `rows` must already be filtered to the
 * account; transfers are INCLUDED (they are real movements for a single account).
 */
export function accountBalanceDaily(
  currentBalanceCents: number,
  rows: TransactionRow[],
  days: number,
): SeriesPoint[] {
  return reconstructDaily(currentBalanceCents, rows, days);
}
