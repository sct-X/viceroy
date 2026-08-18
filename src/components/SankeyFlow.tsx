// SankeyFlow.tsx — Monarch-style cash-flow sankey (recharts stays confined to this
// file). Nodes render as rounded capsules tinted by their own color; labels sit in
// the gap toward the chart's center (left-half nodes label right, right-half nodes
// label left — the standard Sankey convention, decided from measured chart width).
// Links render as gradient ribbons fading from the source node's color to the
// target's. No axes, no grid, no legend, no tooltip — the labels carry the data.
import { useId, useMemo, useState } from 'react';
import { ResponsiveContainer, Sankey } from 'recharts';
import { formatCompact } from '../lib/money';

export interface SankeyFlowNode {
  id: string;
  name: string;
  color: string;
  kind: 'income' | 'hub' | 'category' | 'saved';
}

export interface SankeyFlowLink {
  source: string;
  target: string;
  valueCents: number;
}

interface SankeyFlowProps {
  nodes: SankeyFlowNode[];
  links: SankeyFlowLink[];
  height?: number;
  /** Vertical gap between nodes — tighten for dense (detail/fullscreen) graphs. */
  nodePadding?: number;
  /**
   * 'stacked' (default): name over value, two lines — needs ~30px per node.
   * 'inline': one line "Name · $1.2k" — for dense graphs where rows are ~20px.
   */
  labelMode?: 'stacked' | 'inline';
  onNodeClick?: (id: string) => void;
}

// recharts' computed tree node: our fields survive untouched (see buildGraph)
// plus the layout algorithm's own `value`/`depth` merged in.
interface ComputedNode extends SankeyFlowNode {
  value: number;
  depth: number;
}

// Shape recharts hands to a custom `node` render function (recharts/es6/chart/
// Sankey.js renderNodes): x/y/width/height are the rect geometry already offset
// by `margin`, in the same coordinate space as the full <Surface>. `payload` is
// the layout-computed tree node — our own fields ride along since none of our
// key names collide with the algorithm's (`value`, `depth`, `x`, `y`, `dx`, `dy`,
// `sourceNodes`, `sourceLinks`, `targetNodes`, `targetLinks`).
interface NodeRenderProps {
  x: number;
  y: number;
  width: number;
  height: number;
  payload: ComputedNode;
}

// Shape recharts hands to a custom `link` render function (renderLinks): ready-
// made cubic-bezier control points plus the *resolved* source/target node
// objects on `payload`, so link color lookups need no external id map.
interface LinkRenderProps {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourceControlX: number;
  targetControlX: number;
  linkWidth: number;
  index: number;
}

// Only category nodes are tappable — income/hub/saved nodes have no
// drill-down destination, so giving them button affordances would create
// dead controls.
const CLICKABLE_KINDS: ReadonlySet<SankeyFlowNode['kind']> = new Set<SankeyFlowNode['kind']>([
  'category',
]);

// Visual floor so a near-zero-value link still reads as a hairline, not nothing.
// (Sankey has no minLinkWidth-style prop — this is applied in our own custom
// link renderer's strokeWidth, which only affects paint, not layout math.)
const MIN_LINK_STROKE = 1.5;

const NODE_WIDTH = 10;
const NODE_PADDING = 14;
const LABEL_GAP = 8;
// top/bottom give the outermost nodes' text room before the <svg> viewport clips
// it (SVG clips at its own bounds by default); left/right just keep node capsules
// off the container edge — labels sit *inward*, toward the chart's own center, so
// they never depend on outer margin for room.
const MARGIN = { top: 22, right: 10, bottom: 22, left: 10 };

/** `color` is required by the contract; this is only a resilience fallback for a
 * blank value on the kinds Viceroy treats as flow furniture rather than a
 * distinct category. */
function resolveColor(node: SankeyFlowNode): string {
  if (node.color && node.color.trim() !== '') return node.color;
  if (node.kind === 'saved') return 'var(--positive)';
  if (node.kind === 'hub') return 'var(--muted)';
  return 'var(--accent)';
}

interface FlowGraph {
  nodes: SankeyFlowNode[];
  links: { source: number; target: number; value: number }[];
  /** ids with no outgoing link — the diagram's final column */
  terminalIds: Set<string>;
}

/** Maps id-based nodes/links onto recharts' index-based Sankey data shape,
 * dropping non-positive/dangling/self links and any node left without one. */
function buildGraph(nodes: SankeyFlowNode[], links: SankeyFlowLink[]): FlowGraph {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // recharts' Sankey walks source->target edges with no cycle guard (see
  // updateDepthOfTargets in its source) — a self-link would recurse forever, so
  // it's dropped here alongside the zero-value/dangling-id links the spec asks for.
  const validLinks = links.filter(
    (l) => l.valueCents > 0 && l.source !== l.target && byId.has(l.source) && byId.has(l.target),
  );
  const usedIds = new Set<string>();
  for (const l of validLinks) {
    usedIds.add(l.source);
    usedIds.add(l.target);
  }
  const usedNodes = nodes.filter((n) => usedIds.has(n.id));
  const index = new Map(usedNodes.map((n, i) => [n.id, i]));
  const sourceIds = new Set(validLinks.map((l) => l.source));
  return {
    nodes: usedNodes,
    // Non-null: every id here came from usedIds, and usedNodes/index were built
    // from that same set, so the lookup always hits.
    links: validLinks.map((l) => ({
      source: index.get(l.source)!,
      target: index.get(l.target)!,
      value: l.valueCents,
    })),
    terminalIds: new Set(usedNodes.filter((n) => !sourceIds.has(n.id)).map((n) => n.id)),
  };
}

export default function SankeyFlow({
  nodes,
  links,
  height = 320,
  nodePadding = NODE_PADDING,
  labelMode = 'stacked',
  onNodeClick,
}: SankeyFlowProps): JSX.Element {
  const gradientBase = `sflow-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  // Keep `graph`'s identity stable across re-renders with unchanged data so
  // recharts doesn't redo the (nontrivial) force-relax layout for nothing.
  const signature =
    nodes.map((n) => `${n.id}|${n.name}|${n.color}|${n.kind}`).join('~') +
    '::' +
    links.map((l) => `${l.source}>${l.target}=${l.valueCents}`).join('~');
  const graph = useMemo(
    () => buildGraph(nodes, links),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  );

  if (graph.nodes.length === 0 || graph.links.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-card bg-surface-2 px-6 text-center"
        style={{ height }}
      >
        <p className="text-[13px] leading-5 text-muted">Nothing to flow yet.</p>
      </div>
    );
  }

  // recharts types custom node/link renderers as `(props: any) => ReactElement`
  // (see node_modules/recharts/types/chart/Sankey.d.ts) — matching `any` here
  // rather than `unknown` sidesteps any doubt about that being assignable.
  const renderNode = (rawProps: any): JSX.Element => {
    const { x, y, width, height: h, payload } = rawProps as NodeRenderProps;
    const cy = y + h / 2;
    // Label side from topology, not measurement: terminal nodes (the final
    // column) label leftward, everything else rightward. Deterministic on the
    // first paint — no dependency on ResponsiveContainer's async resize
    // callback, which may never fire in a hidden/occluded page.
    const labelsRight = !graph.terminalIds.has(payload.id);
    const labelX = labelsRight ? x + width + LABEL_GAP : x - LABEL_GAP;
    // Explicit union (not the ternary's widened `string`) — React types
    // `textAnchor` as the literal union "start" | "middle" | "end" | "inherit".
    const textAnchor: 'start' | 'end' = labelsRight ? 'start' : 'end';
    const clickable = Boolean(onNodeClick) && CLICKABLE_KINDS.has(payload.kind);
    const fill = resolveColor(payload);
    const rectHeight = Math.max(h, 2);
    const radius = Math.min(width, rectHeight) / 2;
    // Generous tap target: at least a 32px-tall hit area centered on the node,
    // regardless of how thin a small-value flow renders the visible capsule.
    const tapHeight = Math.max(h, 32);

    return (
      <g
        style={{ cursor: clickable ? 'pointer' : 'default' }}
        role={clickable ? 'button' : undefined}
        tabIndex={clickable ? 0 : undefined}
        aria-label={clickable ? `${payload.name}, ${formatCompact(payload.value)}` : undefined}
        onKeyDown={
          clickable
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onNodeClick!(payload.id);
                }
              }
            : undefined
        }
      >
        <rect
          x={x - 8}
          y={y + h / 2 - tapHeight / 2}
          width={width + 16}
          height={tapHeight}
          fill="transparent"
        />
        <rect
          x={x}
          y={y + h / 2 - rectHeight / 2}
          width={width}
          height={rectHeight}
          rx={radius}
          ry={radius}
          fill={fill}
        />
        {labelMode === 'inline' ? (
          <text
            x={labelX}
            y={cy + 4}
            textAnchor={textAnchor}
            fontSize={11.5}
            fontWeight={600}
            fill="var(--text)"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {payload.name}
            <tspan fontWeight={400} fill="var(--muted)">
              {` · ${formatCompact(payload.value)}`}
            </tspan>
          </text>
        ) : (
          <>
            <text
              x={labelX}
              y={cy - 4}
              textAnchor={textAnchor}
              fontSize={13}
              fontWeight={600}
              fill="var(--text)"
            >
              {payload.name}
            </text>
            <text
              x={labelX}
              y={cy + 11}
              textAnchor={textAnchor}
              fontSize={11}
              fill="var(--muted)"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatCompact(payload.value)}
            </text>
          </>
        )}
      </g>
    );
  };

  const renderLink = (rawProps: any): JSX.Element => {
    const { sourceX, sourceY, targetX, targetY, sourceControlX, targetControlX, linkWidth, index } =
      rawProps as LinkRenderProps;
    const strokeWidth = Math.max(linkWidth, MIN_LINK_STROKE);
    const active = hoverIndex === index;
    const d = `M${sourceX},${sourceY} C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`;
    return (
      <path
        d={d}
        fill="none"
        stroke={`url(#${gradientBase}-${index})`}
        strokeWidth={strokeWidth}
        strokeOpacity={active ? 0.55 : 0.3}
        style={{ transition: 'stroke-opacity 0.15s ease-out' }}
        onMouseEnter={() => setHoverIndex(index)}
        onMouseLeave={() => setHoverIndex((i) => (i === index ? null : i))}
      />
    );
  };

  // Click routing goes through recharts' own top-level handler rather than a
  // per-node onClick: Sankey already wraps every node in a Layer with mouse
  // events bound (see renderNodes in its source), so adding our own onClick
  // too would double-fire. Keyboard activation (onKeyDown above) still needs a
  // direct call since there's no "click" DOM event to piggyback on there.
  const handleChartClick = onNodeClick
    ? (el: unknown, type: unknown) => {
        if (type !== 'node') return;
        const payload = (el as { payload?: ComputedNode } | undefined)?.payload;
        if (payload && CLICKABLE_KINDS.has(payload.kind)) onNodeClick(payload.id);
      }
    : undefined;

  return (
    <div className="w-full" style={{ height }} role="img" aria-label="Cash flow diagram">
      <ResponsiveContainer width="100%" height="100%">
        <Sankey
          data={graph}
          nodeWidth={NODE_WIDTH}
          nodePadding={nodePadding}
          margin={MARGIN}
          iterations={32}
          node={renderNode}
          link={renderLink}
          onClick={handleChartClick}
        >
          <defs>
            {graph.links.map((l, i) => (
              <linearGradient key={i} id={`${gradientBase}-${i}`} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor={resolveColor(graph.nodes[l.source])} stopOpacity={1} />
                <stop offset="100%" stopColor={resolveColor(graph.nodes[l.target])} stopOpacity={1} />
              </linearGradient>
            ))}
          </defs>
        </Sankey>
      </ResponsiveContainer>
    </div>
  );
}
