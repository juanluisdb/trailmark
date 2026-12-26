export type BasemapId = 'openfreemap' | 'ign_topo' | 'ign_satellite';

export interface BasemapPreset {
  id: BasemapId;
  label: string;
  attribution: string;
  overlayTiles?: string[];
  overlayBounds?: [number, number, number, number];
}

export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

// Spain (peninsula + Balearic + Canary Islands) bounds so regional IGN tiles never blank out abroad.
const SPAIN_BOUNDS: [number, number, number, number] = [-18.5, 27.4, 4.6, 43.9];

export const BASEMAP_PRESETS: BasemapPreset[] = [
  {
    id: 'openfreemap',
    label: 'OpenFreeMap',
    attribution: '© OpenFreeMap © OpenStreetMap contributors',
  },
  {
    id: 'ign_topo',
    label: 'Spain IGN Topo',
    attribution: 'CC BY 4.0 ign.es',
    overlayTiles: [
      'https://www.ign.es/wmts/mapa-raster?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=MTN&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg',
    ],
    overlayBounds: SPAIN_BOUNDS,
  },
  {
    id: 'ign_satellite',
    label: 'Spain IGN Satellite',
    attribution: 'CC BY 4.0 ign.es (PNOA)',
    overlayTiles: [
      'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg',
    ],
    overlayBounds: SPAIN_BOUNDS,
  },
];
