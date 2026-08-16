// Sparkline.tsx — minimal area/line trend (recharts stays confined to the chart
// components). No axes, no dots: a 2px line with a gradient wash fading to
// transparent. Domain hugs the data so small variations stay visible; works at
// small heights (Home hero backdrop, AccountDetail trend).
import { useId, useMemo } from 'react';
import { Area, AreaChart, ResponsiveContainer, YAxis } from 'recharts';

interface SparklinePoint {
  date: string;
  cents: number;
}

interface SparklineProps {
  points: SparklinePoint[];
  color?: string;
  height?: number;
  fill?: boolean;
}

export default function Sparkline({
  points,
  color = 'var(--accent)',
  height = 64,
  fill = true,
}: SparklineProps): JSX.Element {
  // useId can contain ':' which is unsafe inside url(#…) references.
  const gradientId = `spark-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

  // A single point can't draw a line; duplicate it so a flat segment renders.
  const data = useMemo(
    () => (points.length === 1 ? [points[0], { ...points[0] }] : points),
    [points],
  );

  const [domainMin, domainMax] = useMemo((): [number, number] => {
    let min = Infinity;
    let max = -Infinity;
    for (const p of points) {
      if (p.cents < min) min = p.cents;
      if (p.cents > max) max = p.cents;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
    const span = max - min;
    const pad = span > 0 ? span * 0.1 : Math.max(Math.abs(max) * 0.05, 100);
    return [min - pad, max + pad];
  }, [points]);

  if (points.length === 0) {
    return <div style={{ height }} aria-hidden="true" />;
  }

  return (
    <div className="w-full" style={{ height }} aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 2, left: 0 }}>
          {fill && (
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.28} />
                <stop offset="100%" stopColor={color} stopOpacity={0} />
              </linearGradient>
            </defs>
          )}
          <YAxis hide domain={[domainMin, domainMax]} />
          <Area
            type="monotone"
            dataKey="cents"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill={fill ? `url(#${gradientId})` : 'none'}
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
