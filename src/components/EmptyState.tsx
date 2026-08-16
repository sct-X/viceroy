import type { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  body?: string;
  action?: { label: string; onClick: () => void };
}

/** Centered empty state: icon disc, one-line title, optional body copy and action. */
export default function EmptyState({
  icon: Icon,
  title,
  body,
  action,
}: EmptyStateProps): JSX.Element {
  return (
    <div className="flex flex-col items-center px-8 py-16 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-full bg-surface-2">
        <Icon className="h-6 w-6 text-muted" aria-hidden="true" />
      </div>
      <p className="mt-4 text-[17px] font-semibold leading-6 text-ink">{title}</p>
      {body ? <p className="mt-1 max-w-[32ch] text-[13px] leading-5 text-muted">{body}</p> : null}
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          className="pressable chrome mt-5 h-11 rounded-full bg-surface-2 px-5 text-[15px] font-semibold text-accent"
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
