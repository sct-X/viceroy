import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addDays, addMonths, format, parseISO, startOfMonth, subDays, subMonths } from 'date-fns';
import { ChevronLeft, ChevronRight, Minus, PiggyBank, Plus } from 'lucide-react';
import { db, getMeta, type BudgetRow, type CategoryRow } from '../lib/db';
import { categoryRollup, childRollup, monthKeyOf, summarize } from '../lib/metrics';
import { getSyncDepth } from '../lib/settings';
import { formatCents } from '../lib/money';
import Card from '../components/Card';
import ProgressBar from '../components/ProgressBar';
import Sheet from '../components/Sheet';
import EmptyState from '../components/EmptyState';
import NavHeader from '../components/NavHeader';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function monthLabel(monthKey: string): string {
  return format(parseISO(`${monthKey}-01`), 'MMMM yyyy');
}

// Budgets can target three scopes, all stored in the same `[monthKey+categoryId]`
// table: a CHILD category id (the original design), a PARENT category id
// ("All Good Life"), or this sentinel for one overall cap on total spending.
// Up's real ids are UUIDs/slugs, so the sentinel can't collide.
const TOTAL_BUDGET_ID = '__total__';
const TOTAL_BUDGET_NAME = 'Total spending';

/** Round to the nearest $10, never negative. */
function roundToTen(cents: number): number {
  return Math.max(0, Math.round(cents / 1000) * 1000);
}

function humanizeSlug(id: string): string {
  return id
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

interface BudgetLine {
  categoryId: string;
  categoryName: string;
  budgetedCents: number;
  spentCents: number;
}

interface ParentGroup {
  parentId: string;
  parentName: string;
  lines: BudgetLine[];
  /** Sums over child `lines` only. */
  budgetedCents: number;
  spentCents: number;
  /** Set when the parent itself has an "All …" budget row. */
  parentBudgetCents: number | null;
  /** Whole-parent spend (used by the "All …" line). */
  parentSpentCents: number;
}

interface EditTarget {
  categoryId: string;
  categoryName: string;
  amountCents: number;
  isNew: boolean;
}

// ---------------------------------------------------------------------------
// Amount stepper sheet (create or edit a single budget line)
// ---------------------------------------------------------------------------

interface BudgetEditSheetProps {
  target: EditTarget | null;
  onClose: () => void;
  onSave: (categoryId: string, amountCents: number) => void;
  onRemove: (categoryId: string) => void;
}

function BudgetEditSheet({ target, onClose, onSave, onRemove }: BudgetEditSheetProps): JSX.Element {
  const [amountText, setAmountText] = useState('0.00');

  // Reset the local text field whenever a new target is opened.
  const targetKey = target ? `${target.categoryId}:${target.amountCents}:${target.isNew}` : null;
  const [lastKey, setLastKey] = useState<string | null>(null);
  if (targetKey !== lastKey) {
    setLastKey(targetKey);
    if (target) setAmountText((target.amountCents / 100).toFixed(2));
  }

  function adjust(deltaCents: number): void {
    const current = Math.round(Number.parseFloat(amountText || '0') * 100);
    const next = Math.max(0, (Number.isFinite(current) ? current : 0) + deltaCents);
    setAmountText((next / 100).toFixed(2));
  }

  function handleBlur(): void {
    const parsed = Number.parseFloat(amountText || '0');
    setAmountText((Number.isFinite(parsed) ? Math.max(0, parsed) : 0).toFixed(2));
  }

  function handleSave(): void {
    if (!target) return;
    const parsed = Number.parseFloat(amountText || '0');
    const cents = Math.max(0, Math.round((Number.isFinite(parsed) ? parsed : 0) * 100));
    onSave(target.categoryId, cents);
  }

  return (
    <Sheet open={target !== null} onClose={onClose} title={target?.categoryName}>
      {target ? (
        <div className="pb-2 pt-2">
          <div className="flex items-center justify-center gap-6 py-4">
            <button
              type="button"
              aria-label="Decrease by $10"
              onClick={() => adjust(-1000)}
              className="pressable chrome grid h-11 w-11 flex-none place-items-center rounded-full bg-surface-2 text-ink"
            >
              <Minus className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="flex items-baseline">
              <span className="tabular mr-1 text-[22px] font-semibold text-muted">$</span>
              <input
                type="text"
                inputMode="decimal"
                value={amountText}
                onChange={(e) => setAmountText(e.target.value.replace(/[^0-9.]/g, ''))}
                onBlur={handleBlur}
                className="tabular w-32 bg-transparent text-center text-[34px] font-bold leading-none text-ink outline-none"
              />
            </div>
            <button
              type="button"
              aria-label="Increase by $10"
              onClick={() => adjust(1000)}
              className="pressable chrome grid h-11 w-11 flex-none place-items-center rounded-full bg-surface-2 text-ink"
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleSave}
            className="pressable chrome mt-2 h-12 w-full rounded-full bg-accent text-[17px] font-semibold text-bg"
          >
            {target.isNew ? 'Add budget' : 'Save'}
          </button>

          {!target.isNew ? (
            <button
              type="button"
              onClick={() => onRemove(target.categoryId)}
              className="pressable chrome mt-3 h-11 w-full rounded-full text-[15px] font-semibold text-danger"
            >
              Remove budget
            </button>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// "+ Add budget" sheet — unbudgeted child categories grouped by parent
// ---------------------------------------------------------------------------

interface AddOption {
  id: string;
  name: string;
  suggestionCents: number;
  /** True for the "All <parent>" whole-group option — styled as a header row. */
  wholeGroup?: boolean;
}

interface AddBudgetSheetProps {
  open: boolean;
  onClose: () => void;
  groups: { parentId: string; parentName: string; children: AddOption[] }[];
  /** Suggestion for a "Total spending" budget; null when one already exists. */
  totalSuggestionCents: number | null;
  onPick: (categoryId: string, categoryName: string, suggestionCents: number) => void;
}

function AddBudgetSheet({
  open,
  onClose,
  groups,
  totalSuggestionCents,
  onPick,
}: AddBudgetSheetProps): JSX.Element {
  return (
    <Sheet open={open} onClose={onClose} title="Add budget">
      {groups.length === 0 && totalSuggestionCents === null ? (
        <p className="px-1 py-8 text-center text-[15px] text-muted">
          Every category already has a budget this month.
        </p>
      ) : (
        <div className="pb-2">
          {totalSuggestionCents !== null ? (
            <div className="mb-4">
              <div className="px-1 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                Everything
              </div>
              <div className="overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--surface-2)_40%,var(--surface))]">
                <button
                  type="button"
                  onClick={() => onPick(TOTAL_BUDGET_ID, TOTAL_BUDGET_NAME, totalSuggestionCents)}
                  className="pressable chrome flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                >
                  <span className="min-w-0 truncate text-[15px] font-medium text-ink">
                    {TOTAL_BUDGET_NAME}
                  </span>
                  <span className="tabular flex-none text-[13px] text-muted">
                    {totalSuggestionCents > 0
                      ? `Spent ${formatCents(totalSuggestionCents, 'AUD', 'never')}`
                      : 'No spend yet'}
                  </span>
                </button>
              </div>
              <p className="px-1 pt-1.5 text-[12px] leading-4 text-muted">
                One cap across everything you spend, regardless of category.
              </p>
            </div>
          ) : null}
          {groups.map((g) => (
            <div key={g.parentId} className="mb-4">
              <div className="px-1 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                {g.parentName}
              </div>
              <div
                // `bg-surface-2/40` silently emits no CSS — surface-2 is a
                // `var(--x)` token, not the `<alpha-value>` RGB pattern
                // Tailwind's opacity modifiers require. Blend via color-mix.
                className="divide-y divide-hairline overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--surface-2)_40%,var(--surface))]"
              >
                {g.children.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onPick(c.id, c.name, c.suggestionCents)}
                    className="pressable chrome flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                  >
                    <span
                      className={`min-w-0 truncate text-[15px] ${c.wholeGroup ? 'font-medium text-accent' : 'text-ink'}`}
                    >
                      {c.name}
                    </span>
                    <span className="tabular flex-none text-[13px] text-muted">
                      {c.suggestionCents > 0
                        ? `Spent ${formatCents(c.suggestionCents, 'AUD', 'never')}`
                        : 'No spend yet'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function Budget(): JSX.Element {
  const [monthKey, setMonthKey] = useState(() => format(new Date(), 'yyyy-MM'));
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);

  const prevMonthKey = useMemo(
    () => format(subMonths(parseISO(`${monthKey}-01`), 1), 'yyyy-MM'),
    [monthKey],
  );

  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const budgetRows = useLiveQuery(
    () => db.budgets.where('monthKey').equals(monthKey).toArray(),
    [monthKey],
  );
  const prevBudgetRows = useLiveQuery(
    () => db.budgets.where('monthKey').equals(prevMonthKey).toArray(),
    [prevMonthKey],
  );
  const syncedDepthMonths =
    useLiveQuery(() => getMeta<number>('syncedDepthMonths'), []) ?? getSyncDepth();

  // Up's `createdAt` carries a raw local (AEST/AEDT) offset, not a 'Z'-suffixed
  // UTC string, and Dexie's `.between()` does a plain lexicographic compare —
  // so a tight UTC month-boundary range can misfile evening transactions on the
  // last day of the month into the next month (or vice versa). Query a ±2-day
  // padded window on the indexed field (keeps Dexie fast) then re-filter down
  // to the exact month with the same device-local bucketing every other screen
  // uses, so the boundary quirk can only ever over-fetch, never under-fetch.
  const { queryStartIso, queryEndIso } = useMemo(() => {
    const monthDate = parseISO(`${monthKey}-01`);
    return {
      queryStartIso: subDays(startOfMonth(monthDate), 2).toISOString(),
      queryEndIso: addDays(startOfMonth(addMonths(monthDate, 1)), 2).toISOString(),
    };
  }, [monthKey]);
  const monthTxPadded = useLiveQuery(
    () => db.transactions.where('createdAt').between(queryStartIso, queryEndIso, true, false).toArray(),
    [queryStartIso, queryEndIso],
  );
  const monthTx = useMemo(
    () => monthTxPadded?.filter((t) => monthKeyOf(t.createdAt) === monthKey),
    [monthTxPadded, monthKey],
  );

  const loading =
    categories === undefined ||
    budgetRows === undefined ||
    prevBudgetRows === undefined ||
    monthTx === undefined;

  const minMonthKey = format(subMonths(new Date(), syncedDepthMonths), 'yyyy-MM');
  const atMinMonth = monthKey <= minMonthKey;

  const categoriesById = useMemo(() => {
    const map = new Map<string, CategoryRow>();
    for (const c of categories ?? []) map.set(c.id, c);
    return map;
  }, [categories]);

  const spendByCategory = useMemo(() => {
    const rollup = childRollup(monthTx ?? [], categories ?? []);
    return new Map(rollup.map((r) => [r.categoryId, r.cents]));
  }, [monthTx, categories]);

  const spendByParent = useMemo(() => {
    const rollup = categoryRollup(monthTx ?? [], categories ?? []);
    return new Map(rollup.map((r) => [r.categoryId, r.cents]));
  }, [monthTx, categories]);

  const monthSpendCents = useMemo(() => summarize(monthTx ?? []).spendingCents, [monthTx]);

  /** Which of the three scopes a stored budget row targets. */
  const scopeOf = useMemo(() => {
    return (id: string): 'total' | 'parent' | 'child' => {
      if (id === TOTAL_BUDGET_ID) return 'total';
      if (id === 'uncategorized') return 'parent';
      const cat = categoriesById.get(id);
      return cat && cat.parentId === null ? 'parent' : 'child';
    };
  }, [categoriesById]);

  const totalBudgetRow = useMemo(
    () => (budgetRows ?? []).find((r) => r.categoryId === TOTAL_BUDGET_ID) ?? null,
    [budgetRows],
  );

  const parentNameOf = (parentId: string): string =>
    parentId === 'uncategorized'
      ? 'Uncategorised'
      : (categoriesById.get(parentId)?.name ?? humanizeSlug(parentId));

  const groups = useMemo<ParentGroup[]>(() => {
    const byParent = new Map<string, ParentGroup>();
    const groupFor = (parentId: string): ParentGroup => {
      let group = byParent.get(parentId);
      if (!group) {
        group = {
          parentId,
          parentName: parentNameOf(parentId),
          lines: [],
          budgetedCents: 0,
          spentCents: 0,
          parentBudgetCents: null,
          parentSpentCents: spendByParent.get(parentId) ?? 0,
        };
        byParent.set(parentId, group);
      }
      return group;
    };
    for (const row of budgetRows ?? []) {
      const scope = scopeOf(row.categoryId);
      if (scope === 'total') continue; // rendered as its own card
      if (scope === 'parent') {
        groupFor(row.categoryId).parentBudgetCents = row.amountCents;
        continue;
      }
      const cat = categoriesById.get(row.categoryId);
      const parentId = cat?.parentId ?? 'uncategorized';
      const group = groupFor(parentId);
      const spentCents = spendByCategory.get(row.categoryId) ?? 0;
      group.lines.push({
        categoryId: row.categoryId,
        categoryName: cat?.name ?? humanizeSlug(row.categoryId),
        budgetedCents: row.amountCents,
        spentCents,
      });
      group.budgetedCents += row.amountCents;
      group.spentCents += spentCents;
    }
    const out = Array.from(byParent.values());
    out.sort((a, b) => a.parentName.localeCompare(b.parentName));
    for (const g of out) g.lines.sort((a, b) => a.categoryName.localeCompare(b.categoryName));
    return out;
  }, [budgetRows, categoriesById, spendByCategory, spendByParent, scopeOf]);

  // Summary must not double-count overlapping scopes: a total budget overrides
  // everything; otherwise parent budgets absorb their children's, and only
  // child budgets with no parent-level budget count on their own.
  const { totalBudgeted, totalSpent } = useMemo(() => {
    if (totalBudgetRow) {
      return { totalBudgeted: totalBudgetRow.amountCents, totalSpent: monthSpendCents };
    }
    let budgeted = 0;
    let spent = 0;
    for (const g of groups) {
      if (g.parentBudgetCents !== null) {
        budgeted += g.parentBudgetCents;
        spent += g.parentSpentCents;
      } else {
        budgeted += g.budgetedCents;
        spent += g.spentCents;
      }
    }
    return { totalBudgeted: budgeted, totalSpent: spent };
  }, [totalBudgetRow, monthSpendCents, groups]);
  const totalLeft = totalBudgeted - totalSpent;

  const addGroups = useMemo(() => {
    const budgetedIds = new Set((budgetRows ?? []).map((r) => r.categoryId));
    const byParent = new Map<string, { parentId: string; parentName: string; children: AddOption[] }>();
    const groupFor = (parentId: string, parentName: string) => {
      let group = byParent.get(parentId);
      if (!group) {
        group = { parentId, parentName, children: [] };
        byParent.set(parentId, group);
      }
      return group;
    };
    for (const c of categories ?? []) {
      if (c.parentId === null) continue; // parents are offered via their "All …" row below
      if (budgetedIds.has(c.id)) continue;
      const parentName = categoriesById.get(c.parentId)?.name ?? humanizeSlug(c.parentId);
      groupFor(c.parentId, parentName).children.push({
        id: c.id,
        name: c.name,
        suggestionCents: spendByCategory.get(c.id) ?? 0,
      });
    }
    for (const g of byParent.values()) g.children.sort((a, b) => a.name.localeCompare(b.name));
    // Whole-group "All …" option at the top of each parent's list. Parents whose
    // children are all budgeted but who lack an "All" budget still need a group,
    // as does Uncategorised (which has no child categories at all).
    const parentIds = new Set<string>();
    for (const c of categories ?? []) if (c.parentId === null) parentIds.add(c.id);
    if ((spendByParent.get('uncategorized') ?? 0) > 0) parentIds.add('uncategorized');
    for (const parentId of parentIds) {
      if (budgetedIds.has(parentId)) continue;
      const parentName = parentNameOf(parentId);
      const group = groupFor(parentId, parentName);
      group.children.unshift({
        id: parentId,
        name: `All ${parentName}`,
        suggestionCents: spendByParent.get(parentId) ?? 0,
        wholeGroup: true,
      });
    }
    const result = Array.from(byParent.values()).filter((g) => g.children.length > 0);
    result.sort((a, b) => a.parentName.localeCompare(b.parentName));
    return result;
  }, [categories, budgetRows, categoriesById, spendByCategory, spendByParent]);

  const canCopyLastMonth = (budgetRows?.length ?? -1) === 0 && (prevBudgetRows?.length ?? 0) > 0;

  async function handleCopyLastMonth(): Promise<void> {
    if (!prevBudgetRows || prevBudgetRows.length === 0) return;
    const rows: BudgetRow[] = prevBudgetRows.map((r) => ({ ...r, monthKey }));
    await db.budgets.bulkPut(rows);
  }

  async function handleSaveBudget(categoryId: string, amountCents: number): Promise<void> {
    await db.budgets.put({ monthKey, categoryId, amountCents });
    setEditTarget(null);
  }

  async function handleRemoveBudget(categoryId: string): Promise<void> {
    await db.budgets.delete([monthKey, categoryId]);
    setEditTarget(null);
  }

  function openEdit(line: BudgetLine): void {
    setEditTarget({
      categoryId: line.categoryId,
      categoryName: line.categoryName,
      amountCents: line.budgetedCents,
      isNew: false,
    });
  }

  function pickNewBudget(categoryId: string, categoryName: string, suggestionCents: number): void {
    setAddOpen(false);
    setEditTarget({
      categoryId,
      categoryName,
      amountCents: roundToTen(suggestionCents),
      isNew: true,
    });
  }

  return (
    <>
      <NavHeader
        title="Budget"
        trailing={
          <button
            type="button"
            aria-label="Add budget"
            onClick={() => setAddOpen(true)}
            className="pressable chrome grid h-9 w-9 place-items-center rounded-full text-accent"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>
        }
      />

      <div className="px-4 pb-24">
        {/* Month navigator */}
        <div className="mb-4 flex items-center justify-between">
          <button
            type="button"
            aria-label="Previous month"
            disabled={atMinMonth}
            onClick={() => setMonthKey((k) => format(subMonths(parseISO(`${k}-01`), 1), 'yyyy-MM'))}
            className="pressable chrome grid h-9 w-9 place-items-center rounded-full text-accent disabled:opacity-30"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <span className="text-[17px] font-semibold text-ink">{monthLabel(monthKey)}</span>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => setMonthKey((k) => format(addMonths(parseISO(`${k}-01`), 1), 'yyyy-MM'))}
            className="pressable chrome grid h-9 w-9 place-items-center rounded-full text-accent"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {loading ? (
          <div className="space-y-4">
            <div className="skeleton h-28 rounded-card" />
            <div className="skeleton h-40 rounded-card" />
          </div>
        ) : (budgetRows?.length ?? 0) === 0 ? (
          <div>
            <EmptyState
              icon={PiggyBank}
              title="No budgets yet"
              body="Budgets live on this device. Pick a category to start."
              action={{ label: '+ Add budget', onClick: () => setAddOpen(true) }}
            />
            {canCopyLastMonth ? (
              <div className="-mt-4 flex justify-center pb-4">
                <button
                  type="button"
                  onClick={() => void handleCopyLastMonth()}
                  className="pressable chrome h-11 rounded-full bg-surface-2 px-5 text-[15px] font-semibold text-ink"
                >
                  Copy last month
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Summary card — becomes the editable "Total spending" budget when one exists */}
            <Card
              onClick={
                totalBudgetRow
                  ? () =>
                      setEditTarget({
                        categoryId: TOTAL_BUDGET_ID,
                        categoryName: TOTAL_BUDGET_NAME,
                        amountCents: totalBudgetRow.amountCents,
                        isNew: false,
                      })
                  : undefined
              }
            >
              {totalBudgetRow ? (
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">
                    {TOTAL_BUDGET_NAME}
                  </span>
                  <span className="text-[12px] text-muted">Tap to edit</span>
                </div>
              ) : null}
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                    Budgeted
                  </div>
                  <div className="tabular text-[17px] font-semibold text-ink">
                    {formatCents(totalBudgeted, 'AUD', 'never')}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                    Spent
                  </div>
                  <div className="tabular text-[17px] font-semibold text-ink">
                    {formatCents(totalSpent, 'AUD', 'never')}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                    Left
                  </div>
                  <div
                    className={`tabular text-[17px] font-semibold ${totalLeft < 0 ? 'text-danger' : 'text-positive'}`}
                  >
                    {formatCents(Math.abs(totalLeft), 'AUD', 'never')}
                  </div>
                </div>
              </div>
              <ProgressBar
                value={totalBudgeted > 0 ? totalSpent / totalBudgeted : 0}
                className="h-2.5"
              />
            </Card>

            {/* Grouped budgeted rows */}
            {groups.map((g) => (
              <Card key={g.parentId}>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">
                    {g.parentName}
                  </span>
                  {/* When an "All …" budget exists its own line carries the numbers. */}
                  {g.parentBudgetCents === null && g.lines.length > 0 ? (
                    <span className="tabular text-[13px] text-muted">
                      {formatCents(g.spentCents, 'AUD', 'never')} / {formatCents(g.budgetedCents, 'AUD', 'never')}
                    </span>
                  ) : null}
                </div>
                <div className="divide-y divide-hairline">
                  {g.parentBudgetCents !== null ? (
                    <button
                      type="button"
                      onClick={() =>
                        setEditTarget({
                          categoryId: g.parentId,
                          categoryName: `All ${g.parentName}`,
                          amountCents: g.parentBudgetCents ?? 0,
                          isNew: false,
                        })
                      }
                      className="pressable chrome block w-full py-3 text-left"
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className="min-w-0 truncate text-[15px] font-medium text-accent">
                          All {g.parentName}
                        </span>
                        <span className="tabular flex-none pl-2 text-[13px] text-muted">
                          {formatCents(g.parentSpentCents, 'AUD', 'never')} /{' '}
                          {formatCents(g.parentBudgetCents, 'AUD', 'never')}
                        </span>
                      </div>
                      <ProgressBar
                        value={g.parentBudgetCents > 0 ? g.parentSpentCents / g.parentBudgetCents : 0}
                      />
                    </button>
                  ) : null}
                  {g.lines.map((line) => {
                    const ratio = line.budgetedCents > 0 ? line.spentCents / line.budgetedCents : 0;
                    return (
                      <button
                        key={line.categoryId}
                        type="button"
                        onClick={() => openEdit(line)}
                        className="pressable chrome block w-full py-3 text-left"
                      >
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="min-w-0 truncate text-[15px] font-medium text-ink">
                            {line.categoryName}
                          </span>
                          <span className="tabular flex-none pl-2 text-[13px] text-muted">
                            {formatCents(line.spentCents, 'AUD', 'never')} /{' '}
                            {formatCents(line.budgetedCents, 'AUD', 'never')}
                          </span>
                        </div>
                        <ProgressBar value={ratio} />
                      </button>
                    );
                  })}
                </div>
              </Card>
            ))}

            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="pressable chrome flex h-12 w-full items-center justify-center gap-1.5 rounded-card border border-dashed border-hairline text-[15px] font-semibold text-accent"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add budget
            </button>
          </div>
        )}
      </div>

      <AddBudgetSheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        groups={addGroups}
        totalSuggestionCents={totalBudgetRow ? null : monthSpendCents}
        onPick={pickNewBudget}
      />
      <BudgetEditSheet
        target={editTarget}
        onClose={() => setEditTarget(null)}
        onSave={(id, cents) => void handleSaveBudget(id, cents)}
        onRemove={(id) => void handleRemoveBudget(id)}
      />
    </>
  );
}
