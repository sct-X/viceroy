import type { KeyboardEvent, ReactNode } from 'react';
import { X } from 'lucide-react';

interface ChipProps {
  label: string;
  selected?: boolean;
  onClick?: () => void;
  /** Renders a trailing × affordance. */
  onRemove?: () => void;
  icon?: ReactNode;
  className?: string;
}

/**
 * Pill chip; selected state is an accent tint. Renders as a `<div>` (not a
 * `<button>`) so the optional trailing remove control can be a real,
 * independently focusable `<button>` — nesting interactive controls inside
 * a `<button>` is invalid HTML and breaks keyboard/AT behavior.
 */
export default function Chip({
  label,
  selected = false,
  onClick,
  onRemove,
  icon,
  className = '',
}: ChipProps): JSX.Element {
  const clickable = Boolean(onClick);

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (!onClick) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick();
    }
  }

  return (
    <div
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      aria-pressed={clickable ? selected : undefined}
      className={`pressable chrome inline-flex h-8 flex-none items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium ${
        clickable ? 'cursor-pointer' : ''
      } ${
        selected
          ? // Tints mirror --accent (#FF7A64); token colors are CSS vars, which
            // can't take Tailwind alpha modifiers.
            'border-[#FF7A64]/40 bg-[#FF7A64]/[0.16] text-accent'
          : 'border-transparent bg-surface-2 text-ink'
      } ${className}`}
    >
      {icon ? <span className="flex-none [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span> : null}
      <span className="truncate">{label}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="-mr-1.5 grid h-5 w-5 flex-none place-items-center rounded-full opacity-70"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
