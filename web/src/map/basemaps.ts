export type MapViewId = 'map' | 'topo' | 'satellite';

export interface MapViewOption {
  id: MapViewId;
  label: string;
}

export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

export const TERRARIUM_DEM_TILES =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const EOX_SATELLITE_TILES = [
  'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg',
];

export const REGIONAL_TOPO_TILES = ['/api/v1/tiles/topo/{z}/{x}/{y}'];
export const REGIONAL_SATELLITE_TILES = ['/api/v1/tiles/satellite/{z}/{x}/{y}'];

export const MAP_VIEWS: ReadonlyArray<MapViewOption> = [
  { id: 'map', label: 'Map' },
  { id: 'topo', label: 'Topo' },
  { id: 'satellite', label: 'Satellite' },
];
