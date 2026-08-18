// MoneyFlow.tsx — the Insights "Money flow" card: a drillable cash-flow sankey
// plus a fullscreen (landscape-rotated on portrait phones) view with a
// Groups/Detail granularity toggle.
//
// Drill model, kept deliberately shallow so it stays legible on a phone:
//   overview        income → Cash → top parent categories (+ Other, Saved)
//   parent focus    Parent → its child categories        (tap a parent node)
//   other focus     Other → the parent categories beyond the top 6
//   detail (fullscreen only)  income → Cash → parents → children, all at once
// Tapping a CHILD navigates to the Activity feed filtered to that child
// category; "+N more" nodes navigate to the parent's feed.
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import { ChevronLeft, Maximize2, X } from 'lucide-react';
import type { CategoryRow, TransactionRow } from '../lib/db';
import { childRollup, isExternal, merchantKey, type CategorySpend } from '../lib/metrics';
import SankeyFlow, { type SankeyFlowLink, type SankeyFlowNode } from './SankeyFlow';

const OTHER_GREY = '#8F97A8';
const TOP_INCOME = 3;
const TOP_PARENTS = 6;
/** Children shown in a focused parent view before "+N more". */
const FOCUS_CHILDREN = 8;
/** Children shown per parent in the fullscreen Detail view. */
const DETAIL_CHILDREN = 3;

type Focus = { level: 'overview' } | { level: 'parent'; id: string } | { level: 'other' };
const OVERVIEW: Focus = { level: 'overview' };

interface Graph {
  nodes: SankeyFlowNode[];
  links: SankeyFlowLink[];
}

interface IncomeGroup {
  key: string;
  label: string;
  cents: number;
}

interface MoneyFlowProps {
  /** The selected month's transactions (already month-filtered). */
  rows: TransactionRow[];
  categories: CategoryRow[];
  /** Parent-level spend rollup for the month, desc by spend. */
  parents: CategorySpend[];
  monthKey: string;
}

/** Terminal (rightmost-column) node count — drives dense-graph height. */
function leafCount(graph: Graph): number {
  const sources = new Set(graph.links.map((l) => l.source));
  return graph.nodes.filter((n) => !sources.has(n.id)).length;
}

export default function MoneyFlow({ rows, categories, parents, monthKey }: MoneyFlowProps): JSX.Element {
  const navigate = useNavigate();
  const [focus, setFocus] = useState<Focus>(OVERVIEW);
  const [fullscreen, setFullscreen] = useState(false);
  const [detail, setDetail] = useState(false);

  // A new month is a new diagram — drop any drill state.
  useEffect(() => {
    setFocus(OVERVIEW);
    setDetail(false);
  }, [monthKey]);

  const categoriesById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const parentNameOf = (id: string): string =>
    id === 'uncategorized' ? 'Uncategorised' : (categoriesById.get(id)?.name ?? id);

  // Income sources, grouped by normalized merchant key, labeled by their most
  // common raw description (mirrors the metrics.ts merchant grouping).
  const { incomeGroups, otherIncomeCents, totalIncomeCents } = useMemo(() => {
    const groups = new Map<string, { cents: number; labels: Map<string, number> }>();
    for (const t of rows) {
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
    const all: IncomeGroup[] = [];
    for (const [key, g] of groups) {
      let label = key;
      let best = 0;
      for (const [desc, count] of g.labels) {
        if (count > best) {
          best = count;
          label = desc;
        }
      }
      all.push({ key, label, cents: g.cents });
    }
    all.sort((a, b) => b.cents - a.cents || a.key.localeCompare(b.key));
    return {
      incomeGroups: all.slice(0, TOP_INCOME),
      otherIncomeCents: all.slice(TOP_INCOME).reduce((sum, g) => sum + g.cents, 0),
      totalIncomeCents: all.reduce((sum, g) => sum + g.cents, 0),
    };
  }, [rows]);

  const totalSpendCents = useMemo(() => parents.reduce((sum, p) => sum + p.cents, 0), [parents]);

  // Child-category spend grouped under each parent (each list desc by spend).
  const childrenByParent = useMemo(() => {
    const map = new Map<string, CategorySpend[]>();
    for (const c of childRollup(rows, categories)) {
      const parentId =
        c.categoryId === 'uncategorized'
          ? 'uncategorized'
          : (categoriesById.get(c.categoryId)?.parentId ?? 'uncategorized');
      const list = map.get(parentId);
      if (list) list.push(c);
      else map.set(parentId, [c]);
    }
    return map;
  }, [rows, categories, categoriesById]);

  const graph = useMemo<Graph>(() => {
    const nodes: SankeyFlowNode[] = [];
    const links: SankeyFlowLink[] = [];
    const netCents = totalIncomeCents - totalSpendCents;
    const topParents = parents.slice(0, TOP_PARENTS);
    const restParents = parents.slice(TOP_PARENTS);
    const otherSpendCents = restParents.reduce((sum, p) => sum + p.cents, 0);

    const addIncomeSide = (): void => {
      if (netCents < 0) {
        nodes.push({ id: 'in:balance', name: 'From balance', kind: 'income', color: 'var(--warn)' });
        links.push({ source: 'in:balance', target: 'cash', valueCents: -netCents });
      }
      for (const g of incomeGroups) {
        const id = `in:${g.key}`;
        nodes.push({ id, name: g.label, kind: 'income', color: 'var(--positive)' });
        links.push({ source: id, target: 'cash', valueCents: g.cents });
      }
      if (otherIncomeCents > 0) {
        nodes.push({ id: 'in:other', name: 'Other income', kind: 'income', color: 'var(--positive)' });
        links.push({ source: 'in:other', target: 'cash', valueCents: otherIncomeCents });
      }
      nodes.push({ id: 'cash', name: 'Cash', kind: 'hub', color: 'var(--muted)' });
      if (netCents > 0) {
        nodes.push({ id: 'saved', name: 'Saved', kind: 'saved', color: 'var(--gold)' });
        links.push({ source: 'cash', target: 'saved', valueCents: netCents });
      }
    };

    const addChildren = (parent: CategorySpend, cap: number): void => {
      const kids = childrenByParent.get(parent.categoryId) ?? [];
      const shown = kids.slice(0, cap);
      const restCents = kids.slice(cap).reduce((sum, k) => sum + k.cents, 0);
      for (const k of shown) {
        nodes.push({
          id: `c:${parent.categoryId}:${k.categoryId}`,
          name: k.name,
          kind: 'category',
          color: k.color,
        });
        links.push({
          source: `p:${parent.categoryId}`,
          target: `c:${parent.categoryId}:${k.categoryId}`,
          valueCents: k.cents,
        });
      }
      if (restCents > 0) {
        nodes.push({
          id: `pm:${parent.categoryId}`,
          name: `+${kids.length - shown.length} more`,
          kind: 'category',
          color: OTHER_GREY,
        });
        links.push({ source: `p:${parent.categoryId}`, target: `pm:${parent.categoryId}`, valueCents: restCents });
      }
    };

    if (focus.level === 'parent') {
      const parent = parents.find((p) => p.categoryId === focus.id);
      if (parent) {
        nodes.push({ id: `p:${parent.categoryId}`, name: parent.name, kind: 'hub', color: parent.color });
        addChildren(parent, FOCUS_CHILDREN);
      }
      return { nodes, links };
    }

    if (focus.level === 'other') {
      nodes.push({ id: 'po', name: 'Other', kind: 'hub', color: OTHER_GREY });
      for (const p of restParents) {
        nodes.push({ id: `p:${p.categoryId}`, name: p.name, kind: 'category', color: p.color });
        links.push({ source: 'po', target: `p:${p.categoryId}`, valueCents: p.cents });
      }
      return { nodes, links };
    }

    // Overview / Detail: full income → Cash → categories flow.
    addIncomeSide();
    for (const p of topParents) {
      nodes.push({ id: `p:${p.categoryId}`, name: p.name, kind: 'category', color: p.color });
      links.push({ source: 'cash', target: `p:${p.categoryId}`, valueCents: p.cents });
    }
    if (otherSpendCents > 0) {
      nodes.push({ id: 'po', name: 'Other', kind: 'category', color: OTHER_GREY });
      links.push({ source: 'cash', target: 'po', valueCents: otherSpendCents });
    }
    if (detail && fullscreen) {
      for (const p of topParents) {
        // Expanding a single-child parent (or Uncategorised, whose "child" is
        // itself) adds a column of pure noise — leave those as leaves.
        const kids = childrenByParent.get(p.categoryId) ?? [];
        if (p.categoryId === 'uncategorized' || kids.length <= 1) continue;
        addChildren(p, DETAIL_CHILDREN);
      }
    }
    return { nodes, links };
  }, [focus, detail, fullscreen, parents, incomeGroups, otherIncomeCents, totalIncomeCents, totalSpendCents, childrenByParent]);

  const hasFlow = graph.links.length > 0;

  function goActivity(parentId: string, childId?: string): void {
    setFullscreen(false);
    navigate(
      `/activity?category=${encodeURIComponent(parentId)}${childId ? `&child=${encodeURIComponent(childId)}` : ''}`,
    );
  }

  function handleNodeClick(id: string): void {
    if (id === 'po') {
      // Overview's "Other" bundle expands; the focused view's hub isn't clickable.
      setDetail(false);
      setFocus({ level: 'other' });
    } else if (id.startsWith('p:')) {
      const parentId = id.slice(2);
      if (parentId === 'uncategorized') goActivity(parentId);
      else {
        setDetail(false);
        setFocus({ level: 'parent', id: parentId });
      }
    } else if (id.startsWith('c:')) {
      const [, parentId, childId] = id.split(':');
      goActivity(parentId, childId);
    } else if (id.startsWith('pm:')) {
      goActivity(id.slice(3));
    }
  }

  const focusedParentId = focus.level === 'parent' ? focus.id : null;

  const breadcrumb =
    focus.level === 'overview' ? null : (
      <div className="mb-1 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setFocus(OVERVIEW)}
          className="pressable chrome flex h-8 items-center gap-0.5 rounded-full bg-surface-2 pl-1.5 pr-3 text-[13px] font-semibold text-accent"
        >
          <ChevronLeft size={16} strokeWidth={2.5} aria-hidden />
          All categories
        </button>
        {focusedParentId ? (
          <button
            type="button"
            onClick={() => goActivity(focusedParentId)}
            className="pressable chrome h-8 px-2 text-[13px] font-medium text-accent"
          >
            View transactions
          </button>
        ) : null}
      </div>
    );

  // Card height: overview keeps the classic 340; focused views hug their rows.
  const cardLeaves = leafCount(graph);
  const cardHeight =
    focus.level === 'overview' ? 340 : Math.min(400, Math.max(220, 70 + cardLeaves * 40));

  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[17px] font-semibold leading-6 text-ink">Money flow</h2>
        {hasFlow ? (
          <button
            type="button"
            aria-label="Full screen"
            onClick={() => setFullscreen(true)}
            className="pressable chrome -my-1 grid h-9 w-9 place-items-center rounded-full text-muted"
          >
            <Maximize2 className="h-[18px] w-[18px]" aria-hidden />
          </button>
        ) : null}
      </div>
      {breadcrumb}
      <SankeyFlow nodes={graph.nodes} links={graph.links} height={cardHeight} onNodeClick={handleNodeClick} />
      {focus.level === 'overview' && hasFlow ? (
        <p className="mt-2 text-center text-[12px] leading-4 text-muted">
          Tap a category to break it down
        </p>
      ) : null}

      {fullscreen
        ? createPortal(
            <FlowFullscreen
              monthKey={monthKey}
              graph={graph}
              detail={detail}
              focused={focus.level !== 'overview'}
              breadcrumb={breadcrumb}
              onDetailChange={(on) => {
                setFocus(OVERVIEW);
                setDetail(on);
              }}
              onNodeClick={handleNodeClick}
              onClose={() => setFullscreen(false)}
            />,
            document.body,
          )
        : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Fullscreen overlay — rotated to landscape when the viewport is portrait
// (installed PWAs are locked to portrait, so device rotation can't help).
// ---------------------------------------------------------------------------

interface FlowFullscreenProps {
  monthKey: string;
  graph: Graph;
  detail: boolean;
  focused: boolean;
  breadcrumb: JSX.Element | null;
  onDetailChange: (on: boolean) => void;
  onNodeClick: (id: string) => void;
  onClose: () => void;
}

function FlowFullscreen({
  monthKey,
  graph,
  detail,
  focused,
  breadcrumb,
  onDetailChange,
  onNodeClick,
  onClose,
}: FlowFullscreenProps): JSX.Element {
  const [dims, setDims] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const update = (): void => setDims({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const portrait = dims.h > dims.w;
  // rotate(90deg) translateY(-100%) about the top-left corner maps a
  // (w:100dvh × h:100dvw) element exactly onto the portrait viewport, drawn
  // sideways — the user turns their phone to read it.
  const frameStyle: React.CSSProperties = portrait
    ? {
        position: 'fixed',
        top: 0,
        left: 0,
        width: dims.h,
        height: dims.w,
        transform: 'rotate(90deg) translateY(-100%)',
        transformOrigin: 'top left',
      }
    : { position: 'fixed', inset: 0 };

  // Long side of the screen; the chart grows beyond the short side and scrolls
  // when a dense Detail graph needs the room.
  const availableHeight = (portrait ? dims.w : dims.h) - 108;
  const dense = detail || leafCount(graph) > 9;
  const chartHeight = Math.max(availableHeight, leafCount(graph) * (dense ? 26 : 34));

  return (
    <div role="dialog" aria-modal="true" aria-label="Money flow, full screen" className="z-[60]" style={frameStyle}>
      <div className="flex h-full w-full flex-col bg-bg px-4 pb-3 pt-3">
        <div className="mb-2 flex flex-none items-center justify-between gap-3">
          <h2 className="text-[17px] font-semibold leading-6 text-ink">
            Money flow
            <span className="ml-2 font-normal text-muted">
              {format(parseISO(`${monthKey}-01`), 'MMMM yyyy')}
            </span>
          </h2>
          <div className="flex items-center gap-2">
            {/* Groups/Detail segmented toggle */}
            <div className="flex rounded-full bg-surface-2 p-0.5" role="tablist" aria-label="Granularity">
              {([
                ['Groups', false],
                ['Detail', true],
              ] as const).map(([label, on]) => {
                const active = !focused && detail === on;
                return (
                  <button
                    key={label}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onDetailChange(on)}
                    className={`pressable chrome h-8 rounded-full px-3.5 text-[13px] font-semibold transition-colors ${
                      active ? 'bg-surface text-ink' : 'text-muted'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label="Close full screen"
              autoFocus
              onClick={onClose}
              className="pressable chrome grid h-9 w-9 flex-none place-items-center rounded-full bg-surface-2 text-ink"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>
        {breadcrumb}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          <SankeyFlow
            nodes={graph.nodes}
            links={graph.links}
            height={chartHeight}
            nodePadding={dense ? 8 : 14}
            labelMode={dense ? 'inline' : 'stacked'}
            onNodeClick={onNodeClick}
          />
        </div>
      </div>
    </div>
  );
}
