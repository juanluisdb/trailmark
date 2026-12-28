export type SheetLevel = 'peek' | 'half' | 'full';

export interface MapPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const MOBILE_PEEK_PX = 148;
const MOBILE_HALF_RATIO = 0.46;
const MOBILE_HALF_MAX_PX = 430;
const MOBILE_FULL_TOP_GAP_PX = 16;

export function getSheetVisibleHeightPx(level: SheetLevel, viewportHeightPx: number): number {
  const safeH = Math.max(viewportHeightPx, 240);
  const fullH = Math.max(MOBILE_PEEK_PX, safeH - MOBILE_FULL_TOP_GAP_PX);
  if (level === 'full') {
    return fullH;
  }
  if (level === 'half') {
    return Math.min(
      fullH,
      Math.max(MOBILE_PEEK_PX + 40, Math.min(safeH * MOBILE_HALF_RATIO, MOBILE_HALF_MAX_PX)),
    );
  }
  return Math.min(fullH, MOBILE_PEEK_PX);
}

export function resolveSheetSnap(
  visibleHeightPx: number,
  velocityUpPxPerMs: number,
  viewportHeightPx: number,
  currentLevel: SheetLevel,
): SheetLevel {
  const peekH = getSheetVisibleHeightPx('peek', viewportHeightPx);
  const halfH = getSheetVisibleHeightPx('half', viewportHeightPx);
  const fullH = getSheetVisibleHeightPx('full', viewportHeightPx);

  if (velocityUpPxPerMs > 0.35) {
    return currentLevel === 'peek' ? 'half' : 'full';
  }
  if (velocityUpPxPerMs < -0.35) {
    return currentLevel === 'full' ? 'half' : 'peek';
  }

  const dPeek = Math.abs(visibleHeightPx - peekH);
  const dHalf = Math.abs(visibleHeightPx - halfH);
  const dFull = Math.abs(visibleHeightPx - fullH);
  if (dPeek <= dHalf && dPeek <= dFull) {
    return 'peek';
  }
  if (dFull <= dHalf) {
    return 'full';
  }
  return 'half';
}

export function computeMapPadding(args: {
  viewportWidth: number;
  viewportHeight: number;
  isMobile: boolean;
  desktopPanelRightPx: number;
  topChromeBottomPx: number;
  mobileSheetVisiblePx: number;
}): MapPadding {
  const w = Math.max(args.viewportWidth, 200);
  const h = Math.max(args.viewportHeight, 200);
  const top = Math.min(Math.max(args.topChromeBottomPx + 20, 48), h * 0.4);

  if (!args.isMobile) {
    const left = Math.min(Math.max(args.desktopPanelRightPx + 28, 44), w * 0.62);
    return {
      top: Math.round(top),
      right: 48,
      bottom: 56,
      left: Math.round(left),
    };
  }

  const minVisibleMap = 160;
  const maxBottom = Math.max(48, h - top - minVisibleMap);
  const bottom = Math.min(Math.max(args.mobileSheetVisiblePx + 44, 48), maxBottom);
  return {
    top: Math.round(top),
    right: 32,
    bottom: Math.round(bottom),
    left: 32,
  };
}
