import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode, TouchEvent as ReactTouchEvent } from 'react';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}

/** Damped drag distance (px) on the grab area that dismisses the sheet. */
const DISMISS_DRAG = 80;
/** Must cover the enter/exit transition duration below. */
const EXIT_MS = 240;

/**
 * iOS-style bottom sheet: dimmed backdrop (tap to close), panel with 20px top
 * radii sliding up from the bottom edge, drag handle (drag down to dismiss),
 * internal scrolling capped at 85dvh, safe-area bottom padding. Escape closes
 * on desktop. Content unmounts once the exit transition finishes.
 */
export default function Sheet({ open, onClose, title, children }: SheetProps) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const [dragY, setDragY] = useState(0);
  const dragStartY = useRef<number | null>(null);

  // Mount → (double rAF so the offscreen frame paints) → slide in.
  // Close → slide out → unmount after the transition.
  useEffect(() => {
    if (open) {
      setMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setVisible(false);
    setDragY(0);
    dragStartY.current = null;
    const t = window.setTimeout(() => setMounted(false), EXIT_MS);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  const onGrabTouchStart = (e: ReactTouchEvent) => {
    dragStartY.current = e.touches[0].clientY;
  };
  const onGrabTouchMove = (e: ReactTouchEvent) => {
    if (dragStartY.current === null) return;
    setDragY(Math.max(0, e.touches[0].clientY - dragStartY.current));
  };
  const onGrabTouchEnd = () => {
    if (dragStartY.current === null) return;
    const shouldClose = dragY >= DISMISS_DRAG;
    dragStartY.current = null;
    setDragY(0);
    if (shouldClose) onClose();
  };
  const onGrabTouchCancel = () => {
    dragStartY.current = null;
    setDragY(0);
  };

  const dragging = dragStartY.current !== null && dragY > 0;

  // Portal to <body>: keeps the fixed overlay out of `.screen-scroll` (no
  // scroll-chaining to the screen behind) and immune to transformed ancestors
  // (e.g. a `.pressable` mid-press) breaking fixed positioning.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {/* Backdrop — touch-none so drags on it can't scroll the screen behind. */}
      <div
        aria-hidden
        onClick={onClose}
        className={`absolute inset-0 touch-none bg-black/60 transition-opacity duration-200 ${
          visible ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Panel */}
      <div
        className={`safe-bottom relative flex max-h-[85dvh] flex-col rounded-t-sheet bg-surface transition-transform duration-200 ease-out ${
          visible ? 'translate-y-0' : 'translate-y-full'
        }`}
        style={
          visible
            ? { transform: `translateY(${dragY}px)`, transition: dragging ? 'none' : undefined }
            : undefined
        }
      >
        {/* Grab area: handle + title. Drag down ≥80px to dismiss. touch-none
            keeps the browser from turning the drag into a native scroll. */}
        <div
          className="chrome shrink-0 touch-none cursor-grab"
          onTouchStart={onGrabTouchStart}
          onTouchMove={onGrabTouchMove}
          onTouchEnd={onGrabTouchEnd}
          onTouchCancel={onGrabTouchCancel}
        >
          <div className="flex justify-center pb-1 pt-2.5">
            <div aria-hidden className="h-[5px] w-9 rounded-full bg-surface-2" />
          </div>
          {title ? (
            <div className="px-4 pb-2 pt-0.5 text-center text-[17px] font-semibold text-ink">
              {title}
            </div>
          ) : null}
        </div>

        {/* Scrollable content */}
        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
