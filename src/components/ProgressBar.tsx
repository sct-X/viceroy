interface ProgressBarProps {
  /** 1 = 100%. Color is automatic: positive <0.8, warn 0.8–1, danger >1. */
  value: number;
  className?: string;
}

/** Budget progress bar. Fill clamps at 100%; over-budget switches to danger. */
export default function ProgressBar({ value, className = '' }: ProgressBarProps): JSX.Element {
  const v = Number.isFinite(value) ? Math.max(value, 0) : 0;
  const fillPct = Math.min(v, 1) * 100;
  const color = v > 1 ? 'bg-danger' : v >= 0.8 ? 'bg-warn' : 'bg-positive';
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      className={`h-1.5 overflow-hidden rounded-full bg-surface-2 ${className}`}
    >
      <div
        className={`h-full rounded-full ${color} transition-[width] duration-200 ease-out`}
        style={{ width: `${fillPct}%` }}
      />
    </div>
  );
}
