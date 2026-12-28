import { describe, expect, it } from 'vitest';

import { applyAtlasStyle } from './atlasStyle';
import type { AtlasMapLike, AtlasStyleLayer } from './atlasStyle';

function createMockMap(layers: Array<AtlasStyleLayer>) {
  const paintCalls: Array<{ id: string; prop: string; value: unknown }> = [];
  const zoomCalls: Array<{ id: string; min: number; max: number }> = [];

  const map: AtlasMapLike = {
    getStyle: () => ({ layers }),
    setPaintProperty(id, prop, value) {
      paintCalls.push({ id, prop, value });
    },
    setLayerZoomRange(id, min, max) {
      zoomCalls.push({ id, min, max });
    },
  };

  return { map, paintCalls, zoomCalls };
}

describe('applyAtlasStyle', () => {
  it('warms land, water, roads, bridges, tunnels, boundaries, labels, and delays highway shields while leaving trails and trailmark overlays untouched', () => {
    const { map, paintCalls, zoomCalls } = createMockMap([
      { id: 'background', type: 'background' },
      { id: 'water', type: 'fill' },
      { id: 'park', type: 'fill' },
      { id: 'road_motorway', type: 'line' },
      { id: 'road_motorway_casing', type: 'line' },
      { id: 'bridge_trunk', type: 'line' },
      { id: 'tunnel_primary', type: 'line' },
      { id: 'road_path', type: 'line' },
      { id: 'road_rail', type: 'line' },
      { id: 'boundary_country', type: 'line' },
      { id: 'waterway_river', type: 'line' },
      { id: 'label_town', type: 'symbol' },
      { id: 'highway-shield-motorway', type: 'symbol' },
      { id: 'trailmark-active-track', type: 'line' },
    ]);

    applyAtlasStyle(map);

    expect(paintCalls).toContainEqual({
      id: 'background',
      prop: 'background-color',
      value: '#f6f1e4',
    });
    expect(paintCalls).toContainEqual({ id: 'water', prop: 'fill-color', value: '#a5cbd0' });
    expect(paintCalls).toContainEqual({ id: 'park', prop: 'fill-color', value: '#d6e5c7' });
    expect(paintCalls).toContainEqual({
      id: 'road_motorway',
      prop: 'line-color',
      value: '#fffbef',
    });
    expect(paintCalls).toContainEqual({
      id: 'road_motorway',
      prop: 'line-opacity',
      value: ['interpolate', ['linear'], ['zoom'], 7, 0.28, 12, 0.82],
    });
    expect(paintCalls).toContainEqual({
      id: 'road_motorway_casing',
      prop: 'line-color',
      value: '#c3ab8b',
    });
    expect(paintCalls).toContainEqual({
      id: 'bridge_trunk',
      prop: 'line-color',
      value: '#fffbef',
    });
    expect(paintCalls).toContainEqual({
      id: 'tunnel_primary',
      prop: 'line-opacity',
      value: ['interpolate', ['linear'], ['zoom'], 7, 0.2, 12, 0.45],
    });
    expect(paintCalls.some((c) => c.id === 'road_path')).toBe(false);
    expect(paintCalls.some((c) => c.id === 'road_rail')).toBe(false);
    expect(paintCalls.some((c) => c.id === 'trailmark-active-track')).toBe(false);
    expect(paintCalls).toContainEqual({
      id: 'boundary_country',
      prop: 'line-color',
      value: '#6a6b60',
    });
    expect(paintCalls).toContainEqual({
      id: 'boundary_country',
      prop: 'line-opacity',
      value: 0.48,
    });
    expect(paintCalls).toContainEqual({
      id: 'waterway_river',
      prop: 'line-color',
      value: '#8bb7bc',
    });
    expect(paintCalls).toContainEqual({
      id: 'label_town',
      prop: 'text-color',
      value: '#414940',
    });
    expect(paintCalls).toContainEqual({
      id: 'label_town',
      prop: 'text-halo-color',
      value: '#fcf8edd9',
    });
    expect(zoomCalls).toEqual([{ id: 'highway-shield-motorway', min: 12, max: 24 }]);
  });

  it('returns cleanly when style is missing', () => {
    const emptyStyleMap: AtlasMapLike = {
      getStyle: () => undefined,
      setPaintProperty: () => undefined,
      setLayerZoomRange: () => undefined,
    };
    expect(() => applyAtlasStyle(emptyStyleMap)).not.toThrow();
  });
});
