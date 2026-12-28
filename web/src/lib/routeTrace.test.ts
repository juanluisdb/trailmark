import { describe, expect, it } from 'vitest';

import { projectRouteTrace } from './routeTrace';

describe('projectRouteTrace', () => {
  it('returns null for fewer than 2 points', () => {
    expect(projectRouteTrace([], 42, 66, 50)).toBeNull();
    expect(projectRouteTrace([[1.7, 42.2]], 42.2, 66, 50)).toBeNull();
  });

  it('projects a loop inside the padded viewBox with latitude aspect correction', () => {
    const coords = [
      [1.7, 42.24],
      [1.72, 42.24],
      [1.72, 42.26],
      [1.7, 42.26],
      [1.7, 42.24],
    ];
    const trace = projectRouteTrace(coords, 42.25, 66, 50, 4);
    expect(trace).not.toBeNull();
    expect(trace?.points).toHaveLength(5);
    for (const [x, y] of trace?.points ?? []) {
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(4 - 1e-6);
      expect(x).toBeLessThanOrEqual(62 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(4 - 1e-6);
      expect(y).toBeLessThanOrEqual(46 + 1e-6);
    }
    const xs = (trace?.points ?? []).map((p) => p[0]);
    const ys = (trace?.points ?? []).map((p) => p[1]);
    const projectedW = Math.max(...xs) - Math.min(...xs);
    const projectedH = Math.max(...ys) - Math.min(...ys);
    // At 42.25°N, cos(42.25°) ≈ 0.74, so equal Δlng and Δlat must render narrower than tall.
    expect(projectedW).toBeLessThan(projectedH);
    expect(projectedW / projectedH).toBeCloseTo(Math.cos((42.25 * Math.PI) / 180), 2);
  });

  it('handles collinear and identical coordinates without NaN or Infinity', () => {
    const vertical = projectRouteTrace(
      [
        [2.0, 41.0],
        [2.0, 41.5],
      ],
      41.25,
      66,
      50,
      4,
    );
    expect(vertical).not.toBeNull();
    for (const [x, y] of vertical?.points ?? []) {
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
    }

    const collapsed = projectRouteTrace(
      [
        [2.0, 41.0],
        [2.0, 41.0],
      ],
      41.0,
      66,
      50,
      4,
    );
    expect(collapsed).toBeNull();
  });
});
