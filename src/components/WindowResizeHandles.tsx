import React, { useEffect, useRef } from 'react';

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

interface WindowResizeHandlesProps {
  minWidth: number;
  maxWidth: number;
  minHeight: number;
  maxHeight: number;
  onResize: (width: number, height: number, finalize: boolean, x?: number, y?: number) => void;
  showCornerGrip?: boolean;
  label?: string;
}

const HANDLES: Array<{ dir: ResizeDir; className: string }> = [
  { dir: 'n', className: 'top-0 left-4 right-4 h-2 cursor-ns-resize' },
  { dir: 's', className: 'bottom-0 left-4 right-4 h-2 cursor-ns-resize' },
  { dir: 'w', className: 'left-0 top-4 bottom-4 w-2 cursor-ew-resize' },
  { dir: 'e', className: 'right-0 top-4 bottom-4 w-2 cursor-ew-resize' },
  { dir: 'nw', className: 'top-0 left-0 h-5 w-5 cursor-nwse-resize' },
  { dir: 'ne', className: 'top-0 right-0 h-5 w-5 cursor-nesw-resize' },
  { dir: 'sw', className: 'bottom-0 left-0 h-5 w-5 cursor-nesw-resize' },
  { dir: 'se', className: 'bottom-0 right-0 h-5 w-5 cursor-nwse-resize' },
];

export const WindowResizeHandles: React.FC<WindowResizeHandlesProps> = ({
  minWidth,
  maxWidth,
  minHeight,
  maxHeight,
  onResize,
  showCornerGrip = true,
  label = 'window',
}) => {
  const dragRef = useRef<{
    pointerId: number;
    targetEl: HTMLDivElement | null;
    startPointerX: number;
    startPointerY: number;
    startWinX: number;
    startWinY: number;
    startW: number;
    startH: number;
    movesLeft: boolean;
    movesRight: boolean;
    movesTop: boolean;
    movesBottom: boolean;
    lastW: number;
    lastH: number;
    lastX?: number;
    lastY?: number;
    rafId: number;
    cleanup: () => void;
  } | null>(null);

  useEffect(() => {
    return () => {
      dragRef.current?.cleanup();
      dragRef.current = null;
    };
  }, []);

  const handlePointerDown = (dir: ResizeDir) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    dragRef.current?.cleanup();
    const targetEl = e.currentTarget;
    try {
      targetEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }

    const movesLeft = dir.includes('w');
    const movesRight = dir.includes('e');
    const movesTop = dir.includes('n');
    const movesBottom = dir.includes('s');

    const onWinPointerMove = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d || ev.pointerId !== d.pointerId) return;

      const dx = ev.screenX - d.startPointerX;
      const dy = ev.screenY - d.startPointerY;

      let nextW = d.startW;
      if (d.movesRight) {
        nextW = Math.max(minWidth, Math.min(maxWidth, Math.round(d.startW + dx)));
      } else if (d.movesLeft) {
        nextW = Math.max(minWidth, Math.min(maxWidth, Math.round(d.startW - dx)));
        d.lastX = Math.round(d.startWinX + (d.startW - nextW));
      }

      let nextH = d.startH;
      if (d.movesBottom) {
        nextH = Math.max(minHeight, Math.min(maxHeight, Math.round(d.startH + dy)));
      } else if (d.movesTop) {
        nextH = Math.max(minHeight, Math.min(maxHeight, Math.round(d.startH - dy)));
        d.lastY = Math.round(d.startWinY + (d.startH - nextH));
      }

      d.lastW = nextW;
      d.lastH = nextH;

      if (!d.rafId) {
        d.rafId = requestAnimationFrame(() => {
          const cur = dragRef.current;
          if (!cur) return;
          cur.rafId = 0;
          onResize(cur.lastW, cur.lastH, false, cur.lastX, cur.lastY);
        });
      }
    };

    const finishDrag = (ev?: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (ev && ev.pointerId !== d.pointerId) return;
      dragRef.current = null;
      d.cleanup();
      if (d.rafId) {
        cancelAnimationFrame(d.rafId);
      }
      try {
        if (d.targetEl?.hasPointerCapture(d.pointerId)) {
          d.targetEl.releasePointerCapture(d.pointerId);
        }
      } catch {
        // ignore
      }
      onResize(d.lastW, d.lastH, true, d.lastX, d.lastY);
    };

    const onBlur = () => finishDrag();

    const cleanup = () => {
      window.removeEventListener('pointermove', onWinPointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      window.removeEventListener('blur', onBlur);
    };

    dragRef.current = {
      pointerId: e.pointerId,
      targetEl,
      startPointerX: e.screenX,
      startPointerY: e.screenY,
      startWinX: window.screenX,
      startWinY: window.screenY,
      startW: window.innerWidth,
      startH: window.innerHeight,
      movesLeft,
      movesRight,
      movesTop,
      movesBottom,
      lastW: window.innerWidth,
      lastH: window.innerHeight,
      lastX: movesLeft ? window.screenX : undefined,
      lastY: movesTop ? window.screenY : undefined,
      rafId: 0,
      cleanup,
    };

    window.addEventListener('pointermove', onWinPointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    window.addEventListener('blur', onBlur);
  };

  return (
    <>
      {HANDLES.map(({ dir, className }) => (
        <div
          key={dir}
          onPointerDown={handlePointerDown(dir)}
          aria-label={`Resize ${label} (${dir})`}
          className={`app-no-drag select-none absolute z-30 ${className}`}
        />
      ))}
      {showCornerGrip && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1.5 right-1.5 z-20 flex h-3.5 w-3.5 items-end justify-end p-0.5 text-white/35"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </div>
      )}
    </>
  );
};
