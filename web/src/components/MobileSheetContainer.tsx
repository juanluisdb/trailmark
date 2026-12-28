import { useRef, useState } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';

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
  const suppressNextClickRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startVisiblePx: number;
    lastVisiblePx: number;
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
  const scrollPadPx = Math.max(0, fullHeightPx - settledVisiblePx);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary) {
      return;
    }
    suppressNextClickRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startVisiblePx: settledVisiblePx,
      lastVisiblePx: settledVisiblePx,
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
    drag.lastVisiblePx = nextVisible;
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
    const finalVisible = drag.lastVisiblePx;
    dragRef.current = null;
    setDragVisiblePx(null);
    setHasDragged(false);

    if (moved && !cancelled) {
      suppressNextClickRef.current = true;
      const next = resolveSheetSnap(finalVisible, velocity, viewportHeight, level);
      onLevelChange(next);
    }
  };

  const handleClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    onLevelChange(nextLevelOnTap(level));
  };

  const handleLabel =
    level === 'peek'
      ? 'Expand spots sheet'
      : level === 'half'
        ? 'Expand spots sheet to full height'
        : 'Collapse spots sheet to half height';

  const sheetStyle: CSSProperties & { '--sheet-scroll-pad': string } = {
    height: `${fullHeightPx}px`,
    transform: `translate3d(0, ${translateYPx}px, 0)`,
    transition: hasDragged ? 'none' : undefined,
    boxShadow: 'var(--shadow-panel)',
    '--sheet-scroll-pad': `${scrollPadPx}px`,
  };

  return (
    <aside
      ref={asideRef}
      data-sheet-level={level}
      className="mobile-sheet-shell absolute inset-x-0 bottom-0 z-20 flex flex-col overflow-clip rounded-t-2xl bg-paper/97 backdrop-blur will-change-transform"
      style={sheetStyle}
      aria-label={ariaLabel}
    >
      <button
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onClick={handleClick}
        aria-label={handleLabel}
        className="flex h-11 w-full shrink-0 touch-none items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pine"
      >
        <span className="h-1.5 w-10 rounded-full bg-rule" aria-hidden="true" />
      </button>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </aside>
  );
}
