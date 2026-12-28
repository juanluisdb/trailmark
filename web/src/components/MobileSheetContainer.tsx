import { useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { getSheetVisibleHeightPx, resolveSheetSnap } from '../lib/sheetMath';
import type { SheetLevel } from '../lib/sheetMath';

interface MobileSheetContainerProps {
  asideRef: RefObject<HTMLElement | null>;
  isMobile: boolean;
  viewportHeight: number;
  level: SheetLevel;
  onLevelChange: (level: SheetLevel) => void;
  ariaLabel: string;
  children: ReactNode;
}

function nextLevelOnTap(current: SheetLevel): SheetLevel {
  if (current === 'peek') {
    return 'half';
  }
  if (current === 'half') {
    return 'full';
  }
  return 'half';
}

export function MobileSheetContainer(props: MobileSheetContainerProps) {
  if (!props.isMobile) {
    return (
      <aside
        ref={props.asideRef}
        className="absolute left-4 top-4 z-20 flex max-h-[calc(100dvh-2rem)] w-[376px] flex-col overflow-hidden rounded-2xl bg-paper/97 backdrop-blur"
        style={{ boxShadow: 'var(--shadow-panel)' }}
        aria-label={props.ariaLabel}
      >
        {props.children}
      </aside>
    );
  }

  return (
    <MobileDraggableSheet
      asideRef={props.asideRef}
      viewportHeight={props.viewportHeight}
      level={props.level}
      onLevelChange={props.onLevelChange}
      ariaLabel={props.ariaLabel}
    >
      {props.children}
    </MobileDraggableSheet>
  );
}

interface MobileDraggableSheetProps {
  asideRef: RefObject<HTMLElement | null>;
  viewportHeight: number;
  level: SheetLevel;
  onLevelChange: (level: SheetLevel) => void;
  ariaLabel: string;
  children: ReactNode;
}

function MobileDraggableSheet({
  asideRef,
  viewportHeight,
  level,
  onLevelChange,
  ariaLabel,
  children,
}: MobileDraggableSheetProps) {
  const [dragVisiblePx, setDragVisiblePx] = useState<number | null>(null);
  const [hasDragged, setHasDragged] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startVisiblePx: number;
    lastY: number;
    lastTime: number;
    velocityUpPxPerMs: number;
    moved: boolean;
  } | null>(null);

  const fullHeightPx = getSheetVisibleHeightPx('full', viewportHeight);
  const peekHeightPx = getSheetVisibleHeightPx('peek', viewportHeight);
  const settledVisiblePx = getSheetVisibleHeightPx(level, viewportHeight);
  const effectiveVisiblePx = dragVisiblePx ?? settledVisiblePx;
  const translateYPx = Math.max(0, fullHeightPx - effectiveVisiblePx);
  const contentBottomInsetPx = hasDragged ? 0 : Math.max(0, fullHeightPx - settledVisiblePx);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startVisiblePx: settledVisiblePx,
      lastY: e.clientY,
      lastTime: now,
      velocityUpPxPerMs: 0,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }
    const dyFromStart = drag.startY - e.clientY;
    if (!drag.moved && Math.abs(dyFromStart) >= 6) {
      drag.moved = true;
      setHasDragged(true);
    }
    if (!drag.moved) {
      return;
    }
    const now = performance.now();
    const dt = Math.max(now - drag.lastTime, 1);
    const instVel = (drag.lastY - e.clientY) / dt;
    drag.velocityUpPxPerMs = drag.velocityUpPxPerMs * 0.4 + instVel * 0.6;
    drag.lastY = e.clientY;
    drag.lastTime = now;

    const nextVisible = Math.min(
      fullHeightPx,
      Math.max(peekHeightPx * 0.75, drag.startVisiblePx + dyFromStart),
    );
    setDragVisiblePx(nextVisible);
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const moved = drag.moved;
    const velocity = drag.velocityUpPxPerMs;
    const finalVisible = dragVisiblePx ?? drag.startVisiblePx;
    dragRef.current = null;
    setDragVisiblePx(null);
    setHasDragged(false);

    if (cancelled) {
      return;
    }
    if (!moved) {
      onLevelChange(nextLevelOnTap(level));
      return;
    }
    const next = resolveSheetSnap(finalVisible, velocity, viewportHeight, level);
    onLevelChange(next);
  };

  const handleLabel =
    level === 'peek'
      ? 'Expand spots sheet'
      : level === 'half'
        ? 'Expand spots sheet to full height'
        : 'Collapse spots sheet to half height';

  return (
    <aside
      ref={asideRef}
      data-sheet-level={level}
      className="mobile-sheet-shell absolute inset-x-0 bottom-0 z-20 flex flex-col overflow-clip rounded-t-2xl bg-paper/97 backdrop-blur will-change-transform"
      style={{
        height: `${fullHeightPx}px`,
        transform: `translate3d(0, ${translateYPx}px, 0)`,
        transition: hasDragged ? 'none' : undefined,
        boxShadow: 'var(--shadow-panel)',
      }}
      aria-label={ariaLabel}
    >
      <button
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onLevelChange(nextLevelOnTap(level));
          }
        }}
        aria-label={handleLabel}
        className="flex h-8 w-full shrink-0 touch-none items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pine"
      >
        <span className="h-1.5 w-10 rounded-full bg-rule" aria-hidden="true" />
      </button>

      <div
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        style={{
          paddingBottom:
            contentBottomInsetPx > 0
              ? `calc(${contentBottomInsetPx}px + env(safe-area-inset-bottom, 0px))`
              : 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        {children}
      </div>
    </aside>
  );
}
