import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

interface PullToRefreshProps {
  onRefresh: () => Promise<void>;
  children: ReactNode;
}

/** Damped pull distance (px) that arms a refresh. */
const THRESHOLD = 60;
/** Cap on the indicator height while pulling. */
const MAX_PULL = 110;
/** Finger travel is damped by this factor for an iOS rubber-band feel. */
const DAMPING = 0.5;
/** Indicator height held open while awaiting onRefresh(). */
const REFRESH_HOLD = 56;

/**
 * Touch-driven pull-to-refresh. Wrap a screen's content INSIDE the scroll
 * container; the gesture only engages when the nearest scrollable ancestor
 * (`.screen-scroll`, or any overflow-y auto/scroll ancestor) is at scrollTop
 * 0 and the finger moves down. A damped pull ≥60px shows the spinner and
 * awaits `onRefresh()` before collapsing. Uses non-passive native listeners
 * so the owned gesture can preventDefault the native scroll/bounce.
 */
export default function PullToRefresh({ onRefresh, children }: PullToRefreshProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const refreshingRef = useRef(false);

  const [pull, setPull] = useState(0);
  const [pulling, setPulling] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const rootEl = rootRef.current;
    if (!rootEl) return;

    const findScrollParent = (): HTMLElement | null => {
      const marked = rootEl.closest('.screen-scroll');
      if (marked instanceof HTMLElement) return marked;
      let el: HTMLElement | null = rootEl.parentElement;
      while (el) {
        const { overflowY } = getComputedStyle(el);
        if (overflowY === 'auto' || overflowY === 'scroll') return el;
        el = el.parentElement;
      }
      return null;
    };

    // Gesture state lives in the closure (never inside setState updaters,
    // which StrictMode may double-invoke).
    let startY: number | null = null;
    let active = false;
    let pullNow = 0;

    const reset = () => {
      startY = null;
      active = false;
      pullNow = 0;
      setPulling(false);
      setPull(0);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (refreshingRef.current) return;
      const scrollParent = findScrollParent();
      if (!scrollParent || scrollParent.scrollTop > 0) return;
      startY = e.touches[0].clientY;
      active = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (startY === null || refreshingRef.current) return;
      const scrollParent = findScrollParent();
      if (!scrollParent) return;
      const dy = e.touches[0].clientY - startY;

      if (!active) {
        if (dy > 0 && scrollParent.scrollTop <= 0) {
          active = true;
          setPulling(true);
        } else {
          // Normal upward scroll — hand the gesture back to the browser.
          if (dy < 0) startY = null;
          return;
        }
      }

      if (scrollParent.scrollTop > 0) {
        reset();
        return;
      }

      // We own this gesture: stop the native scroll/rubber-band.
      if (e.cancelable) e.preventDefault();
      pullNow = Math.min(Math.max(dy, 0) * DAMPING, MAX_PULL);
      setPull(pullNow);
    };

    const endGesture = (trigger: boolean) => {
      if (startY === null) return;
      const triggered = trigger && active && pullNow >= THRESHOLD;
      reset();
      if (triggered && !refreshingRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
        void (async () => {
          try {
            await onRefreshRef.current();
          } catch {
            // Sync errors surface via SyncBanner; the indicator just retracts.
          } finally {
            refreshingRef.current = false;
            setRefreshing(false);
          }
        })();
      }
    };

    const onTouchEnd = () => endGesture(true);
    const onTouchCancel = () => endGesture(false);

    rootEl.addEventListener('touchstart', onTouchStart, { passive: true });
    rootEl.addEventListener('touchmove', onTouchMove, { passive: false });
    rootEl.addEventListener('touchend', onTouchEnd);
    rootEl.addEventListener('touchcancel', onTouchCancel);
    return () => {
      rootEl.removeEventListener('touchstart', onTouchStart);
      rootEl.removeEventListener('touchmove', onTouchMove);
      rootEl.removeEventListener('touchend', onTouchEnd);
      rootEl.removeEventListener('touchcancel', onTouchCancel);
    };
  }, []);

  const height = refreshing ? REFRESH_HOLD : pull;
  const armed = pull >= THRESHOLD;

  return (
    <div ref={rootRef}>
      <div
        aria-hidden
        className="chrome flex items-end justify-center overflow-hidden"
        style={{ height, transition: pulling ? 'none' : 'height 0.25s ease-out' }}
      >
        <RefreshCw
          size={20}
          strokeWidth={2.25}
          className={
            refreshing
              ? 'mb-4 animate-spin text-accent'
              : `mb-4 ${armed ? 'text-accent' : 'text-muted'}`
          }
          style={
            refreshing
              ? undefined
              : { transform: `rotate(${pull * 3}deg)`, opacity: Math.min(pull / THRESHOLD, 1) }
          }
        />
      </div>
      {refreshing ? (
        <span role="status" className="sr-only">
          Refreshing…
        </span>
      ) : null}
      {children}
    </div>
  );
}
