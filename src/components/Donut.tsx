// Donut.tsx — category donut (recharts stays confined to the chart components).
// Slices carry the category palette; a 2px surface stroke separates them.
// Center title/value overlay; slices are tappable when onSliceClick is given.
import { Cell, Pie, PieChart } from 'recharts';

export interface DonutDatum {
  id: string;
  name: string;
  value: number;
  color: string;
}

interface DonutProps {
  data: DonutDatum[];
  size?: number;
  centerTitle?: string;
  centerValue?: string;
  onSliceClick?: (id: string) => void;
}

export default function Donut({
  data,
  size = 180,
  centerTitle,
  centerValue,
  onSliceClick,
}: DonutProps): JSX.Element {
  const outerRadius = size / 2 - 2;
  const innerRadius = Math.round(outerRadius * 0.62);
  // Zero/negative slices would still draw a stroke + rounded-corner artifact;
  // keep only real slices (and map click indices against this same array).
  const slices = data.filter((d) => d.value > 0);
  const total = slices.reduce((sum, d) => sum + d.value, 0);

  const handleSliceClick = onSliceClick
    ? (_: unknown, index: number) => {
        const d = slices[index];
        if (d) onSliceClick(d.id);
      }
    : undefined;

  const ariaLabel =
    [centerTitle, centerValue].filter(Boolean).join(' ') || 'Category breakdown';

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={ariaLabel}
    >
      {total > 0 ? (
        <PieChart width={size} height={size} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
          <Pie
            data={slices}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius={innerRadius}
            outerRadius={outerRadius}
            startAngle={90}
            endAngle={-270}
            minAngle={2}
            cornerRadius={3}
            stroke="var(--surface)"
            strokeWidth={2}
            isAnimationActive
            animationBegin={0}
            animationDuration={500}
            animationEasing="ease-out"
            cursor={onSliceClick ? 'pointer' : undefined}
            onClick={handleSliceClick}
          >
            {slices.map((d) => (
              <Cell key={d.id} fill={d.color} />
            ))}
          </Pie>
        </PieChart>
      ) : (
        // Empty/zero state: a quiet placeholder ring so layout holds.
        <svg width={size} height={size} aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={(outerRadius + innerRadius) / 2}
            fill="none"
            stroke="var(--surface-2)"
            strokeWidth={outerRadius - innerRadius}
          />
        </svg>
      )}
      {(centerTitle !== undefined || centerValue !== undefined) && (
        <div
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center"
          // Keep center text inside the donut hole regardless of value length.
          style={{ padding: size / 2 - innerRadius + 4 }}
        >
          {centerTitle !== undefined && (
            <div className="chrome w-full truncate text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
              {centerTitle}
            </div>
          )}
          {centerValue !== undefined && (
            <div className="tabular w-full text-[22px] font-bold leading-6 text-ink">
              {centerValue}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
