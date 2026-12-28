export interface AtlasStyleLayer {
  id: string;
  type: string;
}

export interface AtlasMapLike {
  getStyle(): { layers?: ReadonlyArray<AtlasStyleLayer> } | undefined;
  setPaintProperty(layerId: string, name: string, value: unknown): void;
  setLayerZoomRange(layerId: string, minzoom: number, maxzoom: number): void;
}

export const ATLAS_LAND_TONES: Readonly<Record<string, string>> = {
  background: '#f6f1e4',
  water: '#a5cbd0',
  landcover_wood: '#b9cfb2',
  landcover_grass: '#dee5c6',
  park: '#d6e5c7',
  landuse_residential: '#e9e3d6',
  landcover_ice: '#fafafa',
  landcover_sand: '#f2e3c4',
  landcover_wetland: '#ceded2',
};

const ROAD_LAYER_RE = /^(road|bridge|tunnel)_/;
const PATH_OR_RAIL_RE = /rail|path|pedestrian/;

function safePaint(map: AtlasMapLike, id: string, property: string, value: unknown) {
  try {
    map.setPaintProperty(id, property, value);
  } catch {
    // Upstream OpenFreeMap style schemas may rename or drop properties; never crash the map.
  }
}

function safeZoomRange(map: AtlasMapLike, id: string, minzoom: number, maxzoom: number) {
  try {
    map.setLayerZoomRange(id, minzoom, maxzoom);
  } catch {
    // Ignore if upstream layer no longer supports zoom-range mutation.
  }
}

/**
 * Warms OpenFreeMap Liberty basemap layers toward a paper-and-pine outdoor palette,
 * quiets highways and political borders so GPX tracks and hiking footpaths stand out,
 * and hides highway shields below zoom 12.
 */
export function applyAtlasStyle(map: AtlasMapLike): void {
  const layers = map.getStyle()?.layers;
  if (!layers) {
    return;
  }

  for (const { id, type } of layers) {
    if (id.startsWith('trailmark-')) {
      continue;
    }

    const landTone = ATLAS_LAND_TONES[id];
    if (landTone && (type === 'background' || type === 'fill')) {
      safePaint(map, id, type === 'background' ? 'background-color' : 'fill-color', landTone);
    }

    if (type === 'line' && ROAD_LAYER_RE.test(id) && !PATH_OR_RAIL_RE.test(id)) {
      safePaint(map, id, 'line-color', id.endsWith('casing') ? '#c3ab8b' : '#fffbef');
      safePaint(map, id, 'line-opacity', ['interpolate', ['linear'], ['zoom'], 7, 0.28, 12, 0.82]);
    }

    if (type === 'line' && id.startsWith('boundary')) {
      safePaint(map, id, 'line-color', '#6a6b60');
      safePaint(map, id, 'line-opacity', 0.48);
    }

    if (type === 'line' && id.startsWith('waterway')) {
      safePaint(map, id, 'line-color', '#8bb7bc');
    }

    if (type === 'symbol' && id.startsWith('label')) {
      safePaint(map, id, 'text-color', '#414940');
      safePaint(map, id, 'text-halo-color', '#fcf8edd9');
    }

    if (id.startsWith('highway-shield')) {
      safeZoomRange(map, id, 12, 24);
    }
  }
}
