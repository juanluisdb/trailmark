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
      map.setPaintProperty(id, type === 'background' ? 'background-color' : 'fill-color', landTone);
    }

    if (type === 'line' && ROAD_LAYER_RE.test(id) && !PATH_OR_RAIL_RE.test(id)) {
      map.setPaintProperty(id, 'line-color', id.endsWith('casing') ? '#c3ab8b' : '#fffbef');
      map.setPaintProperty(
        id,
        'line-opacity',
        id.startsWith('tunnel_')
          ? ['interpolate', ['linear'], ['zoom'], 7, 0.2, 12, 0.45]
          : ['interpolate', ['linear'], ['zoom'], 7, 0.28, 12, 0.82],
      );
    }

    if (type === 'line' && id.startsWith('boundary')) {
      map.setPaintProperty(id, 'line-color', '#6a6b60');
      map.setPaintProperty(id, 'line-opacity', 0.48);
    }

    if (type === 'line' && id.startsWith('waterway')) {
      map.setPaintProperty(id, 'line-color', '#8bb7bc');
    }

    if (type === 'symbol' && id.startsWith('label')) {
      map.setPaintProperty(id, 'text-color', '#414940');
      map.setPaintProperty(id, 'text-halo-color', '#fcf8edd9');
    }

    if (id.startsWith('highway-shield')) {
      map.setLayerZoomRange(id, 12, 24);
    }
  }
}
