import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

interface CardProps {
  title?: string;
  /** Makes the header row a Link with a trailing chevron. */
  to?: string;
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}

/** Surface card, 16px radius. Optional header row: title, and chevron link when `to` is set. */
export default function Card({
  title,
  to,
  children,
  className = '',
  onClick,
}: CardProps): JSX.Element {
  const headerInner = (
    <>
      <h2 className="text-[17px] font-semibold leading-6 text-ink">{title}</h2>
      {to ? <ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" /> : null}
    </>
  );

  return (
    <section
      className={`rounded-card bg-surface p-4 ${onClick ? 'pressable cursor-pointer' : ''} ${className}`}
      onClick={onClick}
    >
      {title
        ? to
          ? (
              <Link
                to={to}
                className="pressable chrome -mx-2 -mt-2 mb-1 flex items-center justify-between rounded-xl px-2 py-2"
              >
                {headerInner}
              </Link>
            )
          : <div className="mb-3 flex items-center justify-between">{headerInner}</div>
        : null}
      {children}
    </section>
  );
}
