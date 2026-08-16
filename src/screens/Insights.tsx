import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { format, parseISO, startOfMonth, subMonths } from 'date-fns';
import { ChartLine, ChevronRight, Repeat, Store } from 'lucide-react';
import { db, type TransactionRow } from '../lib/db';
import { categoryRollup, isExternal, merchantKey, monthKeyOf, summarize, topMerchants } from '../lib/metrics';
import { detectRecurring, recurringMonthlyTotal } from '../lib/recurring';
import { formatCents, formatWholeDollars } from '../lib/money';
import Card from '../components/Card';
import CashFlowBars, { type CashFlowMonth } from '../components/CashFlowBars';
import Donut from '../components/Donut';
import SankeyFlow, { type SankeyFlowLink, type SankeyFlowNode } from '../components/SankeyFlow';
import AmountText from '../components/AmountText';
import EmptyState from '../components/EmptyState';
import NavHeader from '../components/NavHeader';

const OTHER_SPENDING_GREY = '#8F97A8';

const TOP_MERCHANTS_N = 8;

function monthLabel(monthKey: string): string {
  return format(parseISO(`${monthKey}-01`), 'MMMM yyyy');
}

export default function Insights(): JSX.Element {
  const navigate = useNavigate();

  const now = useMemo(() => new Date(), []);
  const currentMonthKey = format(now, 'yyyy-MM');
  const fetchSinceIso = useMemo(() => startOfMonth(subMonths(now, 12)).toISOString(), [now]);

  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const allTx = useLiveQuery(
    () => db.transactions.where('createdAt').aboveOrEqual(fetchSinceIso).toArray(),
    [fetchSinceIso],
  );

  const loading = categories === undefined || allTx === undefined;
  const isEmpty = !loading && (allTx?.length ?? 0) === 0;

  // 13 month keys oldest → newest; index 0 is only used as the "prior month"
  // baseline for the oldest chart bar's delta, the chart itself shows the last 12.
  const monthKeys = useMemo(
    () => Array.from({ length: 13 }, (_, i) => format(subMonths(now, 12 - i), 'yyyy-MM')),
    [now],
  );
  const chartKeys = monthKeys.slice(1);

  const rowsByMonth = useMemo(() => {
    const map = new Map<string, TransactionRow[]>();
    for (const t of allTx ?? []) {
      let key = monthKeyOf(t.createdAt);
      if (key > currentMonthKey) key = currentMonthKey; // clamp clock skew
      const arr = map.get(key);
      if (arr) arr.push(t);
      else map.set(key, [t]);
    }
    return map;
  }, [allTx, currentMonthKey]);

  const cashFlowMonths: CashFlowMonth[] = useMemo(
    () =>
      chartKeys.map((k) => {
        const s = summarize(rowsByMonth.get(k) ?? []);
        return {
          key: k,
          label: format(parseISO(`${k}-01`), 'MMM'),
          incomeCents: s.incomeCents,
          spendingCents: s.spendingCents,
        };
      }),
    [chartKeys, rowsByMonth],
  );

  const [selectedMonthKey, setSelectedMonthKey] = useState(currentMonthKey);
  const selectedRows = rowsByMonth.get(selectedMonthKey) ?? [];
  const prevMonthKey = format(subMonths(parseISO(`${selectedMonthKey}-01`), 1), 'yyyy-MM');
  const prevRows = rowsByMonth.get(prevMonthKey) ?? [];

  const categoryThis = useMemo(
    () => categoryRollup(selectedRows, categories ?? []),
    [selectedRows, categories],
  );
  const categoryPrev = useMemo(
    () => categoryRollup(prevRows, categories ?? []),
    [prevRows, categories],
  );
  const prevByCategory = useMemo(
    () => new Map(categoryPrev.map((c) => [c.categoryId, c.cents])),
    [categoryPrev],
  );
  const totalSelectedSpend = categoryThis.reduce((sum, c) => sum + c.cents, 0);

  const donutData = categoryThis.map((c) => ({
    id: c.categoryId,
    name: c.name,
    value: c.cents,
    color: c.color,
  }));

  const merchants = useMemo(() => topMerchants(selectedRows, TOP_MERCHANTS_N), [selectedRows]);

  const recurringItems = useMemo(() => detectRecurring(allTx ?? []), [allTx]);
  const recurringMonthly = recurringMonthlyTotal(recurringItems);

  // "Money flow" sankey for the selected month — income sources -> Cash -> spend
  // categories, plus a Saved/From balance node for the leftover/shortfall.
  const { sankeyNodes, sankeyLinks, sankeyCategoryIds } = useMemo(() => {
    interface IncomeGroup {
      key: string;
      label: string;
      cents: number;
    }
    const groups = new Map<string, { cents: number; labels: Map<string, number> }>();
    for (const t of selectedRows) {
      if (!isExternal(t) || t.amountCents <= 0) continue;
      const key = merchantKey(t.description) || t.description;
      let g = groups.get(key);
      if (!g) {
        g = { cents: 0, labels: new Map() };
        groups.set(key, g);
      }
      g.cents += t.amountCents;
      g.labels.set(t.description, (g.labels.get(t.description) ?? 0) + 1);
    }
    const incomeGroups: IncomeGroup[] = [];
    for (const [key, g] of groups) {
      let label = key;
      let best = 0;
      for (const [desc, count] of g.labels) {
        if (count > best) {
          best = count;
          label = desc;
        }
      }
      incomeGroups.push({ key, label, cents: g.cents });
    }
    incomeGroups.sort((a, b) => b.cents - a.cents || a.key.localeCompare(b.key));

    const topIncome = incomeGroups.slice(0, 3);
    const otherIncomeCents = incomeGroups.slice(3).reduce((sum, g) => sum + g.cents, 0);
    const totalIncomeCents = incomeGroups.reduce((sum, g) => sum + g.cents, 0);

    const topCats = categoryThis.slice(0, 6);
    const otherSpendingCents = categoryThis.slice(6).reduce((sum, c) => sum + c.cents, 0);

    const netCents = totalIncomeCents - totalSelectedSpend;

    const nodes: SankeyFlowNode[] = [];
    const links: SankeyFlowLink[] = [];

    if (netCents < 0) {
      nodes.push({ id: 'from-balance', name: 'From balance', kind: 'income', color: 'var(--warn)' });
      links.push({ source: 'from-balance', target: 'cash', valueCents: -netCents });
    }
    for (const g of topIncome) {
      const id = `income-${g.key}`;
      nodes.push({ id, name: g.label, kind: 'income', color: 'var(--positive)' });
      links.push({ source: id, target: 'cash', valueCents: g.cents });
    }
    if (otherIncomeCents > 0) {
      nodes.push({ id: 'other-income', name: 'Other income', kind: 'income', color: 'var(--positive)' });
      links.push({ source: 'other-income', target: 'cash', valueCents: otherIncomeCents });
    }

    nodes.push({ id: 'cash', name: 'Cash', kind: 'hub', color: 'var(--muted)' });

    for (const c of topCats) {
      nodes.push({ id: c.categoryId, name: c.name, kind: 'category', color: c.color });
      links.push({ source: 'cash', target: c.categoryId, valueCents: c.cents });
    }
    if (otherSpendingCents > 0) {
      nodes.push({ id: 'other-spending', name: 'Other', kind: 'category', color: OTHER_SPENDING_GREY });
      links.push({ source: 'cash', target: 'other-spending', valueCents: otherSpendingCents });
    }
    if (netCents > 0) {
      nodes.push({ id: 'saved', name: 'Saved', kind: 'saved', color: 'var(--gold)' });
      links.push({ source: 'cash', target: 'saved', valueCents: netCents });
    }

    const categoryIds = new Set(topCats.map((c) => c.categoryId));
    return { sankeyNodes: nodes, sankeyLinks: links, sankeyCategoryIds: categoryIds };
  }, [selectedRows, categoryThis, totalSelectedSpend]);

  function handleSankeyNodeClick(id: string): void {
    if (sankeyCategoryIds.has(id)) navigate(`/activity?category=${encodeURIComponent(id)}`);
    // The aggregated "Other" spending node has no single category filter —
    // land on the unfiltered feed instead of being a dead control.
    else if (id === 'other-spending') navigate('/activity');
  }

  return (
    <>
      <NavHeader title="Insights" />

      <div className="px-4 pb-24">
        {loading ? (
          <div className="space-y-4">
            <div className="skeleton h-52 rounded-card" />
            <div className="skeleton h-64 rounded-card" />
            <div className="skeleton h-48 rounded-card" />
          </div>
        ) : isEmpty ? (
          <EmptyState
            icon={ChartLine}
            title="Nothing to show yet"
            body="Insights will appear once you have some transaction history."
          />
        ) : (
          <div className="space-y-4">
            <Card title="Cash flow">
              <CashFlowBars
                months={cashFlowMonths}
                selectedKey={selectedMonthKey}
                onSelect={setSelectedMonthKey}
              />
            </Card>

            <Card title="Money flow">
              <SankeyFlow
                nodes={sankeyNodes}
                links={sankeyLinks}
                height={340}
                onNodeClick={handleSankeyNodeClick}
              />
            </Card>

            <Card>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">
                  {monthLabel(selectedMonthKey)}
                </span>
              </div>
              {donutData.length === 0 ? (
                <p className="py-8 text-center text-[15px] text-muted">
                  No spending recorded this month.
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-center py-2">
                    <Donut
                      data={donutData}
                      centerTitle="Spent"
                      centerValue={formatWholeDollars(totalSelectedSpend)}
                    />
                  </div>
                  <div className="mt-2 divide-y divide-hairline">
                    {categoryThis.map((c) => {
                      const pct = totalSelectedSpend > 0 ? (c.cents / totalSelectedSpend) * 100 : 0;
                      const prevCents = prevByCategory.get(c.categoryId) ?? 0;
                      const deltaCents = c.cents - prevCents;
                      let deltaLabel: string;
                      let deltaClass: string;
                      if (prevCents === 0) {
                        deltaLabel = c.cents > 0 ? 'New' : '—';
                        deltaClass = 'text-muted';
                      } else if (deltaCents === 0) {
                        deltaLabel = 'No change';
                        deltaClass = 'text-muted';
                      } else {
                        const pctChange = Math.round((deltaCents / prevCents) * 100);
                        deltaLabel = `${deltaCents > 0 ? '+' : '−'}${Math.abs(pctChange)}% vs last mo.`;
                        deltaClass = deltaCents > 0 ? 'text-danger' : 'text-positive';
                      }
                      return (
                        <button
                          key={c.categoryId}
                          type="button"
                          onClick={() => navigate(`/activity?category=${encodeURIComponent(c.categoryId)}`)}
                          className="pressable chrome flex w-full items-center gap-3 py-3 text-left"
                        >
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 flex-none rounded-full"
                            style={{ backgroundColor: c.color }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate text-[15px] text-ink">{c.name}</span>
                              <span className="tabular flex-none text-[15px] font-medium text-ink">
                                {formatCents(c.cents, 'AUD', 'never')}
                              </span>
                            </span>
                            <span className="mt-0.5 flex items-center justify-between gap-2">
                              <span className="text-[12px] text-muted">{pct.toFixed(0)}% of spending</span>
                              <span className={`text-[12px] ${deltaClass}`}>{deltaLabel}</span>
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </Card>

            <Card title="Top merchants">
              {merchants.length === 0 ? (
                <p className="py-6 text-center text-[15px] text-muted">No merchant activity this month.</p>
              ) : (
                <div className="divide-y divide-hairline">
                  {merchants.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => navigate(`/activity?merchant=${encodeURIComponent(m.key)}`)}
                      className="pressable chrome flex w-full items-center gap-3 py-3 text-left"
                    >
                      <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-surface-2 text-muted">
                        <Store className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] text-ink">{m.label}</span>
                        <span className="block text-[12px] text-muted">
                          {m.count} transaction{m.count === 1 ? '' : 's'}
                        </span>
                      </span>
                      <AmountText cents={-m.cents} size="sm" className="flex-none" />
                    </button>
                  ))}
                </div>
              )}
            </Card>

            <button
              type="button"
              onClick={() => navigate('/insights/recurring')}
              className="pressable chrome flex w-full items-center gap-3 rounded-card bg-surface p-4 text-left"
            >
              <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-surface-2 text-accent">
                <Repeat className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] font-semibold text-ink">Recurring</span>
                <span className="tabular block text-[13px] text-muted">
                  {formatWholeDollars(recurringMonthly)}/month · {recurringItems.length} subscription
                  {recurringItems.length === 1 ? '' : 's'}
                </span>
              </span>
              <ChevronRight className="h-5 w-5 flex-none text-muted" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}
