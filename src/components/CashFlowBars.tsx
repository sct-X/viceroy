// CashFlowBars.tsx — grouped monthly income vs spending bars (recharts stays
// confined to the chart components). Income in --positive, spending in --accent,
// rounded tops, compact $ axis, hairline grid only. Tap anywhere in a month's
// column to select it; non-selected months dim.
import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { formatCompact } from '../lib/money';

export interface CashFlowMonth {
  key: string;
  label: string;
  incomeCents: number;
  spendingCents: number;
}

interface CashFlowBarsProps {
  months: CashFlowMonth[];
  selectedKey?: string;
  onSelect?: (key: string) => void;
  height?: number;
}

const DIMMED_OPACITY = 0.35;
const LEGEND_HEIGHT = 22;

interface AxisTickProps {
  x?: number;
  y?: number;
  index?: number;
  payload?: { value?: string | number };
}

function LegendKey({ color, label }: { color: string; label: string }): JSX.Element {
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
      <span className="text-[11px] font-medium text-muted">{label}</span>
    </span>
  );
}

export default function CashFlowBars({
  months,
  selectedKey,
  onSelect,
  height = 180,
}: CashFlowBarsProps): JSX.Element {
  // Keep the data array's identity stable while its values are unchanged so a
  // parent re-render (e.g. selecting a month) doesn't make recharts re-mount bars.
  const signature = months
    .map((m) => `${m.key}|${m.label}|${m.incomeCents}|${m.spendingCents}`)
    .join('~');
  const data = useMemo(
    () =>
      months.map((m) => ({
        key: m.key,
        label: m.label,
        income: m.incomeCents,
        spending: m.spendingCents,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  );

  if (months.length === 0) {
    return <div style={{ height: height + LEGEND_HEIGHT }} aria-hidden="true" />;
  }

  const opacityFor = (key: string): number =>
    selectedKey !== undefined && key !== selectedKey ? DIMMED_OPACITY : 1;

  const renderMonthTick = (props: AxisTickProps): JSX.Element => {
    const { x = 0, y = 0, index, payload } = props;
    const entry = index !== undefined ? data[index] : undefined;
    const active = entry !== undefined && entry.key === selectedKey;
    return (
      <text
        x={x}
        y={y}
        dy={10}
        textAnchor="middle"
        fontSize={10}
        fontWeight={active ? 600 : 400}
        fill={active ? 'var(--text)' : 'var(--muted)'}
      >
        {payload?.value}
      </text>
    );
  };

  return (
    <div className="w-full">
      <div className="chrome mb-2 flex items-center justify-end gap-4" style={{ height: LEGEND_HEIGHT - 8 }}>
        <LegendKey color="var(--positive)" label="Income" />
        <LegendKey color="var(--accent)" label="Spending" />
      </div>
      <div className="w-full" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
            barGap={2}
            barCategoryGap="25%"
            style={onSelect ? { cursor: 'pointer' } : undefined}
            onClick={
              onSelect
                ? (state) => {
                    const index = state?.activeTooltipIndex;
                    if (typeof index === 'number' && index >= 0) {
                      const m = data[index];
                      if (m) onSelect(m.key);
                    }
                  }
                : undefined
            }
          >
            <CartesianGrid vertical={false} stroke="var(--hairline)" strokeOpacity={0.6} />
            <XAxis
              dataKey="label"
              interval={0}
              height={22}
              tickLine={false}
              axisLine={{ stroke: 'var(--hairline)' }}
              tick={renderMonthTick}
            />
            <YAxis
              width={40}
              tickCount={4}
              tickLine={false}
              axisLine={false}
              tick={{
                fill: 'var(--muted)',
                fontSize: 10,
                style: { fontVariantNumeric: 'tabular-nums' },
              }}
              tickFormatter={(value: number) => formatCompact(value)}
            />
            <Bar
              dataKey="income"
              name="Income"
              fill="var(--positive)"
              radius={[4, 4, 0, 0]}
              maxBarSize={12}
              isAnimationActive={false}
            >
              {data.map((m) => (
                <Cell key={m.key} fillOpacity={opacityFor(m.key)} />
              ))}
            </Bar>
            <Bar
              dataKey="spending"
              name="Spending"
              fill="var(--accent)"
              radius={[4, 4, 0, 0]}
              maxBarSize={12}
              isAnimationActive={false}
            >
              {data.map((m) => (
                <Cell key={m.key} fillOpacity={opacityFor(m.key)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
