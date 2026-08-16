import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';

interface NavHeaderProps {
  title: string;
  /** Show a chevron back button that calls navigate(-1). */
  back?: boolean;
  /** Right-aligned accessory (e.g. a settings gear or "+ Add" button). */
  trailing?: ReactNode;
  subtitle?: string;
}

/**
 * iOS-style navigation header: a 34px large title that scrolls with the
 * content, plus a sticky 44px compact bar that gains blur chrome and the
 * title once the large title has tucked underneath it. Collapse is driven by
 * an IntersectionObserver watching a sentinel just below the large title,
 * rooted at the nearest `.screen-scroll` ancestor.
 *
 * Render as the first child of a screen (inside the scroll container).
 */
export default function NavHeader({ title, back, trailing, subtitle }: NavHeaderProps) {
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const barRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const sentinel = sentinelRef.current;
    const bar = barRef.current;
    if (!sentinel || !bar) return;
    const root = sentinel.closest('.screen-scroll');
    const rootMarginPx = Math.max(bar.offsetHeight, 44);

    // Initialize from the sentinel's actual position (instead of defaulting to
    // `false`/expanded) so a screen that mounts already scrolled — e.g.
    // `.screen-scroll` restoring a non-zero position on POP navigation —
    // doesn't flash the wrong header state while waiting on the
    // IntersectionObserver's async initial callback. Measured inside rAF, not
    // synchronously: child layout effects run before the parent layout's
    // scroll reset/restore, so a synchronous read here would see the OUTGOING
    // route's scrollTop. rAF runs after all layout effects but before paint.
    const raf = requestAnimationFrame(() => {
      const rootTop = root instanceof HTMLElement ? root.getBoundingClientRect().top : 0;
      const sentinelTop = sentinel.getBoundingClientRect().top;
      setCollapsed(sentinelTop < rootTop + rootMarginPx);
    });

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setCollapsed(!entry.isIntersecting);
      },
      {
        root: root ?? null,
        // Shrink the root's top edge by the bar height (incl. safe-area) so we
        // collapse when the large title passes under the bar, not merely when
        // it crosses the scroll container's top edge.
        rootMargin: `-${rootMarginPx}px 0px 0px 0px`,
        threshold: 0,
      },
    );
    observer.observe(sentinel);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return (
    <>
      {/* Compact bar — sticky; transparent until the large title scrolls away. */}
      <div ref={barRef} className="chrome safe-top sticky top-0 z-30">
        <div
          aria-hidden
          className={`blur-chrome absolute inset-0 border-b border-hairline transition-opacity duration-200 ${
            collapsed ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <div className="relative flex h-11 items-center justify-between px-2">
          <div className="flex min-w-[44px] items-center justify-start">
            {back ? (
              <button
                type="button"
                aria-label="Back"
                onClick={() => navigate(-1)}
                className="pressable -ml-0.5 flex h-10 w-10 items-center justify-center rounded-full text-accent"
              >
                <ChevronLeft size={26} strokeWidth={2.25} aria-hidden />
              </button>
            ) : null}
          </div>
          <div
            aria-hidden={!collapsed}
            className={`pointer-events-none absolute inset-x-16 text-center transition-all duration-200 ${
              collapsed ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0'
            }`}
          >
            <span className="block truncate text-[17px] font-semibold leading-snug text-ink">
              {title}
            </span>
          </div>
          <div className="flex min-w-[44px] items-center justify-end">{trailing}</div>
        </div>
      </div>

      {/* Large title — scrolls with content. */}
      <div className="chrome px-4 pb-2 pt-1">
        <h1 className="text-[34px] font-bold leading-[41px] tracking-[-0.4px] text-ink">{title}</h1>
        {subtitle ? <p className="mt-1 text-[15px] leading-5 text-muted">{subtitle}</p> : null}
      </div>

      {/* Collapse sentinel — zero-height, sits at the bottom of the large title. */}
      <div ref={sentinelRef} aria-hidden className="-mt-px h-px" />
    </>
  );
}
