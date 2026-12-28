import { describe, expect, it } from 'vitest';

import { computeMapPadding, getSheetVisibleHeightPx, resolveSheetSnap } from './sheetMath';

describe('sheetMath', () => {
  it('orders peek < half < full heights cleanly', () => {
    const peek = getSheetVisibleHeightPx('peek', 844);
    const half = getSheetVisibleHeightPx('half', 844);
    const full = getSheetVisibleHeightPx('full', 844);
    expect(peek).toBeLessThan(half);
    expect(half).toBeLessThan(full);
    expect(half).toBeCloseTo(844 * 0.46, 0);
  });

  it('snaps by flick velocity and by nearest detent when released slowly', () => {
    expect(resolveSheetSnap(200, 0.5, 844, 'peek')).toBe('half');
    expect(resolveSheetSnap(420, 0.5, 844, 'half')).toBe('full');
    expect(resolveSheetSnap(700, -0.5, 844, 'full')).toBe('half');
    expect(resolveSheetSnap(360, -0.5, 844, 'half')).toBe('peek');

    expect(resolveSheetSnap(150, 0, 844, 'half')).toBe('peek');
    expect(resolveSheetSnap(410, 0, 844, 'peek')).toBe('half');
    expect(resolveSheetSnap(750, 0, 844, 'half')).toBe('full');
  });

  it('computes desktop and clamped mobile map padding from measured chrome', () => {
    const desktop = computeMapPadding({
      viewportWidth: 1440,
      viewportHeight: 900,
      isMobile: false,
      desktopPanelRightPx: 392,
      topChromeBottomPx: 56,
      mobileSheetVisiblePx: 0,
    });
    expect(desktop.left).toBe(420);
    expect(desktop.top).toBe(76);

    const mobileHalf = computeMapPadding({
      viewportWidth: 390,
      viewportHeight: 844,
      isMobile: true,
      desktopPanelRightPx: 0,
      topChromeBottomPx: 56,
      mobileSheetVisiblePx: 388,
    });
    expect(mobileHalf.bottom).toBe(432);
    expect(mobileHalf.top + mobileHalf.bottom).toBeLessThan(844);

    const mobileFull = computeMapPadding({
      viewportWidth: 390,
      viewportHeight: 844,
      isMobile: true,
      desktopPanelRightPx: 0,
      topChromeBottomPx: 56,
      mobileSheetVisiblePx: 828,
    });
    expect(844 - mobileFull.top - mobileFull.bottom).toBeGreaterThanOrEqual(160);
  });
});
