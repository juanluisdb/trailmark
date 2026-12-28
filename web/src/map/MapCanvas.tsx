import { useEffect, useLayoutEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import mlcontour from 'maplibre-contour';

import type { SpotSummary, SpotTrack, TrackBBox, TrackPoint } from '../api/client';
import { formatDistance, formatElevation } from '../lib/gpx';
import type { ParsedGpxPreview } from '../lib/gpx';
import type { MapPadding } from '../lib/sheetMath';
import { applyAtlasStyle } from './atlasStyle';
import {
  EOX_SATELLITE_TILES,
  OPENFREEMAP_STYLE_URL,
  REGIONAL_SATELLITE_TILES,
  REGIONAL_TOPO_TILES,
  TERRARIUM_DEM_TILES,
} from './basemaps';
import type { MapViewId } from './basemaps';
import { extractPointCoords, pickBestPlaceFeature } from './placeHit';
import type { RenderedFeatureLike, SnappedPlaceHit } from './placeHit';
import {
  ACTIVE_TRACK_SOURCE_ID,
  ALL_TRACKS_SOURCE_ID,
  FIRST_TRACK_LAYER_ID,
  HOVER_TRACK_SOURCE_ID,
  SCRUB_POINT_SOURCE_ID,
  SIBLING_TRACKS_SOURCE_ID,
  TRACK_ENDPOINTS_SOURCE_ID,
  TRACK_WAYPOINTS_SOURCE_ID,
  activeAndSiblingTracksToGeoJson,
  allTracksToGeoJson,
  buildWaypointPopupDom,
  ensureScrubPointLayer,
  ensureTrackSourcesAndBaseLayers,
  fitMapToBBox,
  hoverTrackToGeoJson,
  scrubPointToGeoJson,
} from './trackLayers';
import type { PointFeatureCollection } from './trackLayers';

const SPOTS_SOURCE_ID = 'trailmark-spots';
const DRAFT_SOURCE_ID = 'trailmark-draft';
const DEM_SOURCE_ID = 'trailmark-dem';
const CONTOUR_SOURCE_ID = 'trailmark-contours';
const GLOBAL_SAT_SOURCE_ID = 'trailmark-global-sat-src';
const REGIONAL_SAT_SOURCE_ID = 'trailmark-regional-sat-src';
const REGIONAL_TOPO_SOURCE_ID = 'trailmark-regional-topo-src';

const HILLSHADE_LAYER_ID = 'trailmark-hillshade';
const CONTOUR_LINES_LAYER_ID = 'trailmark-contour-lines';
const CONTOUR_LABELS_LAYER_ID = 'trailmark-contour-labels';
const GLOBAL_SAT_LAYER_ID = 'trailmark-global-sat';
const REGIONAL_SAT_LAYER_ID = 'trailmark-regional-sat';
const REGIONAL_TOPO_LAYER_ID = 'trailmark-regional-topo';

const VIEW_OVERLAY_LAYERS = [
  HILLSHADE_LAYER_ID,
  CONTOUR_LINES_LAYER_ID,
  CONTOUR_LABELS_LAYER_ID,
  GLOBAL_SAT_LAYER_ID,
  REGIONAL_SAT_LAYER_ID,
  REGIONAL_TOPO_LAYER_ID,
] as const;

const VIEW_OVERLAY_SOURCES = [
  GLOBAL_SAT_SOURCE_ID,
  REGIONAL_SAT_SOURCE_ID,
  REGIONAL_TOPO_SOURCE_ID,
] as const;

let sharedDemSource: InstanceType<typeof mlcontour.DemSource> | null = null;

function getContourDemSource(): InstanceType<typeof mlcontour.DemSource> {
  if (!sharedDemSource) {
    sharedDemSource = new mlcontour.DemSource({
      url: TERRARIUM_DEM_TILES,
      encoding: 'terrarium',
      maxzoom: 13,
      worker: true,
      cacheSize: 100,
    });
    sharedDemSource.setupMaplibre(maplibregl);
  }
  return sharedDemSource;
}

export interface MapPickEvent {
  rawCoords: { lat: number; lng: number };
  snappedPlace: SnappedPlaceHit | null;
}

export interface MapCanvasProps {
  spots: Array<SpotSummary>;
  selectedSpotId: string | null;
  hoveredSpotId: string | null;
  showAllTracks: boolean;
  selectedSpotTracks: ReadonlyArray<SpotTrack>;
  activeTrackId: string | null;
  draftPoint: { lat: number; lng: number } | null;
  draftGpxPreview: ParsedGpxPreview | null;
  scrubPoint: TrackPoint | null;
  movingPin: { lat: number; lng: number } | null;
  mapView: MapViewId;
  terrain3d: boolean;
  mapPadding: MapPadding;
  flyTo: { lat: number; lng: number; zoom?: number; seq: number } | null;
  fitBounds: { bbox: TrackBBox; seq: number } | null;
  onSelectSpot: (id: string) => void;
  onSelectTrack?: (trackId: string) => void;
  onHoverSpot?: (id: string | null) => void;
  onPickPoint: (event: MapPickEvent) => void;
  onMovePinCoords: (coords: { lat: number; lng: number }) => void;
}

function spotsToGeoJson(spots: Array<SpotSummary>): PointFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: spots.map((s) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
      properties: {
        id: s.id,
        title: s.title,
        location_label: s.location_label ?? '',
        visited: s.visit_count > 0,
        track_count: s.track_count,
        primary_distance_m: s.primary_distance_m ?? null,
        primary_elevation_gain_m: s.primary_elevation_gain_m ?? null,
      },
    })),
  };
}

function draftToGeoJson(draft: { lat: number; lng: number } | null): PointFeatureCollection {
  if (!draft) {
    return { type: 'FeatureCollection', features: [] };
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [draft.lng, draft.lat] },
        properties: {},
      },
    ],
  };
}

function findFirstSymbolLayerId(map: maplibregl.Map): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.type === 'symbol' && !layer.id.startsWith('trailmark-')) {
      return layer.id;
    }
  }
  return map.getLayer('trailmark-clusters') ? 'trailmark-clusters' : undefined;
}

function ensureDemAndContourSources(map: maplibregl.Map) {
  if (!map.getSource(DEM_SOURCE_ID)) {
    map.addSource(DEM_SOURCE_ID, {
      type: 'raster-dem',
      tiles: [TERRARIUM_DEM_TILES],
      encoding: 'terrarium',
      tileSize: 256,
      maxzoom: 15,
      attribution: 'Terrain: Mapzen / AWS Open Data',
    });
  }

  if (!map.getSource(CONTOUR_SOURCE_ID)) {
    const dem = getContourDemSource();
    map.addSource(CONTOUR_SOURCE_ID, {
      type: 'vector',
      tiles: [
        dem.contourProtocolUrl({
          thresholds: {
            11: [200, 1000],
            12: [100, 500],
            13: [50, 200],
            14: [20, 100],
          },
          elevationKey: 'ele',
          levelKey: 'level',
          contourLayer: 'contours',
        }),
      ],
      maxzoom: 15,
    });
  }
}

function syncMapViewLayers(map: maplibregl.Map, view: MapViewId) {
  for (const layerId of VIEW_OVERLAY_LAYERS) {
    if (map.getLayer(layerId)) {
      map.removeLayer(layerId);
    }
  }
  for (const sourceId of VIEW_OVERLAY_SOURCES) {
    if (map.getSource(sourceId)) {
      map.removeSource(sourceId);
    }
  }

  const firstSymbolId = findFirstSymbolLayerId(map);
  const beforeOverlaysId = map.getLayer(FIRST_TRACK_LAYER_ID)
    ? FIRST_TRACK_LAYER_ID
    : map.getLayer('trailmark-clusters')
      ? 'trailmark-clusters'
      : undefined;

  if (view === 'topo') {
    ensureDemAndContourSources(map);

    map.addLayer(
      {
        id: HILLSHADE_LAYER_ID,
        type: 'hillshade',
        source: DEM_SOURCE_ID,
        paint: {
          'hillshade-shadow-color': '#3f3422',
          'hillshade-highlight-color': '#ffffff',
          'hillshade-illumination-direction': 315,
          'hillshade-exaggeration': 0.35,
        },
      },
      firstSymbolId,
    );

    map.addLayer(
      {
        id: CONTOUR_LINES_LAYER_ID,
        type: 'line',
        source: CONTOUR_SOURCE_ID,
        'source-layer': 'contours',
        minzoom: 11,
        paint: {
          'line-color': 'rgba(120, 82, 38, 0.35)',
          'line-width': ['match', ['get', 'level'], 1, 1.1, 0.5],
        },
      },
      firstSymbolId,
    );

    map.addLayer(
      {
        id: CONTOUR_LABELS_LAYER_ID,
        type: 'symbol',
        source: CONTOUR_SOURCE_ID,
        'source-layer': 'contours',
        minzoom: 12,
        filter: ['==', ['get', 'level'], 1],
        layout: {
          'symbol-placement': 'line',
          'text-field': ['concat', ['get', 'ele'], ' m'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 10,
        },
        paint: {
          'text-color': 'rgba(110, 74, 34, 0.85)',
          'text-halo-color': 'rgba(255, 255, 255, 0.85)',
          'text-halo-width': 1,
        },
      },
      firstSymbolId,
    );

    map.addSource(REGIONAL_TOPO_SOURCE_ID, {
      type: 'raster',
      tiles: REGIONAL_TOPO_TILES,
      tileSize: 256,
      minzoom: 7,
      maxzoom: 18,
      attribution: 'Topo: IGN España (CC BY 4.0) · IGN France (LO v2)',
    });

    map.addLayer(
      {
        id: REGIONAL_TOPO_LAYER_ID,
        type: 'raster',
        source: REGIONAL_TOPO_SOURCE_ID,
        minzoom: 7,
        paint: { 'raster-opacity': 1 },
      },
      beforeOverlaysId,
    );
  } else if (view === 'satellite') {
    map.addSource(GLOBAL_SAT_SOURCE_ID, {
      type: 'raster',
      tiles: EOX_SATELLITE_TILES,
      tileSize: 256,
      maxzoom: 13,
      attribution: 'Sentinel-2 cloudless 2024 by EOX (CC BY 4.0)',
    });

    map.addSource(REGIONAL_SAT_SOURCE_ID, {
      type: 'raster',
      tiles: REGIONAL_SATELLITE_TILES,
      tileSize: 256,
      minzoom: 7,
      maxzoom: 18,
      attribution: 'Ortho: IGN España PNOA (CC BY 4.0) · IGN France (LO v2)',
    });

    map.addLayer(
      {
        id: GLOBAL_SAT_LAYER_ID,
        type: 'raster',
        source: GLOBAL_SAT_SOURCE_ID,
        paint: { 'raster-opacity': 1 },
      },
      firstSymbolId,
    );

    map.addLayer(
      {
        id: REGIONAL_SAT_LAYER_ID,
        type: 'raster',
        source: REGIONAL_SAT_SOURCE_ID,
        minzoom: 7,
        paint: { 'raster-opacity': 1 },
      },
      firstSymbolId,
    );
  }
}

function syncTerrain3d(map: maplibregl.Map, enabled: boolean) {
  if (enabled) {
    ensureDemAndContourSources(map);
    map.setTerrain({ source: DEM_SOURCE_ID, exaggeration: 1.35 });
    if (map.getPitch() < 30) {
      map.easeTo({ pitch: 52, duration: 400 });
    }
  } else {
    map.setTerrain(null);
    if (map.getPitch() > 0) {
      map.easeTo({ pitch: 0, duration: 300 });
    }
  }
}

function ensureSpotLayers(map: maplibregl.Map) {
  ensureTrackSourcesAndBaseLayers(map);

  if (!map.getSource(SPOTS_SOURCE_ID)) {
    map.addSource(SPOTS_SOURCE_ID, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      cluster: true,
      clusterMaxZoom: 11,
      clusterRadius: 42,
    });
  }

  if (!map.getSource(DRAFT_SOURCE_ID)) {
    map.addSource(DRAFT_SOURCE_ID, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
  }

  if (!map.getLayer('trailmark-clusters')) {
    map.addLayer({
      id: 'trailmark-clusters',
      type: 'circle',
      source: SPOTS_SOURCE_ID,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': '#184D3E',
        'circle-radius': ['step', ['get', 'point_count'], 16, 15, 20, 50, 26],
        'circle-stroke-width': 2.5,
        'circle-stroke-color': '#FFFEF9',
      },
    });
  }

  if (!map.getLayer('trailmark-cluster-count')) {
    map.addLayer({
      id: 'trailmark-cluster-count',
      type: 'symbol',
      source: SPOTS_SOURCE_ID,
      filter: ['has', 'point_count'],
      layout: {
        'text-field': ['get', 'point_count_abbreviated'],
        'text-size': 12,
        'text-font': ['Noto Sans Bold'],
      },
      paint: { 'text-color': '#FFFFFF' },
    });
  }

  if (!map.getLayer('trailmark-pin-selected')) {
    map.addLayer({
      id: 'trailmark-pin-selected',
      type: 'circle',
      source: SPOTS_SOURCE_ID,
      filter: ['==', ['get', 'id'], ''],
      paint: {
        'circle-color': 'rgba(24, 77, 62, 0.2)',
        'circle-radius': 17,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#184D3E',
      },
    });
  }

  if (!map.getLayer('trailmark-pin-shadow')) {
    map.addLayer({
      id: 'trailmark-pin-shadow',
      type: 'circle',
      source: SPOTS_SOURCE_ID,
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': 'rgba(25, 47, 39, 0.3)',
        'circle-radius': 12.5,
        'circle-blur': 0.45,
      },
    });
  }

  if (!map.getLayer('trailmark-pins')) {
    map.addLayer({
      id: 'trailmark-pins',
      type: 'circle',
      source: SPOTS_SOURCE_ID,
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': ['case', ['==', ['get', 'visited'], true], '#184D3E', '#FFFEF9'],
        'circle-radius': 9.5,
        'circle-stroke-width': 2.5,
        'circle-stroke-color': ['case', ['==', ['get', 'visited'], true], '#FFFEF9', '#184D3E'],
      },
    });
  }

  if (!map.getLayer('trailmark-pin-glyph')) {
    map.addLayer({
      id: 'trailmark-pin-glyph',
      type: 'symbol',
      source: SPOTS_SOURCE_ID,
      filter: ['!', ['has', 'point_count']],
      layout: {
        'text-field': ['case', ['==', ['get', 'visited'], true], '✓', '•'],
        'text-size': 12,
        'text-font': ['Noto Sans Bold'],
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: {
        'text-color': ['case', ['==', ['get', 'visited'], true], '#FFFFFF', '#184D3E'],
      },
    });
  }

  if (!map.getLayer('trailmark-pin-labels')) {
    map.addLayer({
      id: 'trailmark-pin-labels',
      type: 'symbol',
      source: SPOTS_SOURCE_ID,
      minzoom: 10,
      filter: ['!', ['has', 'point_count']],
      layout: {
        'text-field': ['get', 'title'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 11.5,
        'text-offset': [0, 1.45],
        'text-anchor': 'top',
        'text-max-width': 11,
        'text-optional': true,
      },
      paint: {
        'text-color': '#192F27',
        'text-halo-color': 'rgba(255, 254, 249, 0.94)',
        'text-halo-width': 1.8,
      },
    });
  }

  if (!map.getLayer('trailmark-draft-pin')) {
    map.addLayer({
      id: 'trailmark-draft-pin',
      type: 'circle',
      source: DRAFT_SOURCE_ID,
      paint: {
        'circle-color': '#D97706',
        'circle-radius': 9.5,
        'circle-stroke-width': 3,
        'circle-stroke-color': '#FFFFFF',
      },
    });
  }

  ensureScrubPointLayer(map);
}

export function MapCanvas({
  spots,
  selectedSpotId,
  hoveredSpotId,
  showAllTracks,
  selectedSpotTracks,
  activeTrackId,
  draftPoint,
  draftGpxPreview,
  scrubPoint,
  movingPin,
  mapView,
  terrain3d,
  mapPadding,
  flyTo,
  fitBounds,
  onSelectSpot,
  onSelectTrack,
  onHoverSpot,
  onPickPoint,
  onMovePinCoords,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const hoverPopupRef = useRef<maplibregl.Popup | null>(null);
  const moveMarkerRef = useRef<maplibregl.Marker | null>(null);
  const readyRef = useRef(false);
  const lastFittedSpotRef = useRef<string | null>(null);
  const spotsRef = useRef(spots);
  const hoveredRef = useRef(hoveredSpotId);
  const showAllTracksRef = useRef(showAllTracks);
  const selectedTracksRef = useRef(selectedSpotTracks);
  const activeTrackIdRef = useRef(activeTrackId);
  const draftRef = useRef(draftPoint);
  const draftGpxRef = useRef(draftGpxPreview);
  const scrubPointRef = useRef(scrubPoint);
  const movingPinRef = useRef(movingPin);
  const viewRef = useRef(mapView);
  const terrainRef = useRef(terrain3d);
  const mapPaddingRef = useRef(mapPadding);
  const selectedRef = useRef(selectedSpotId);
  const callbacksRef = useRef({
    onSelectSpot,
    onSelectTrack,
    onHoverSpot,
    onPickPoint,
    onMovePinCoords,
  });

  useLayoutEffect(() => {
    spotsRef.current = spots;
    hoveredRef.current = hoveredSpotId;
    showAllTracksRef.current = showAllTracks;
    selectedTracksRef.current = selectedSpotTracks;
    activeTrackIdRef.current = activeTrackId;
    draftRef.current = draftPoint;
    draftGpxRef.current = draftGpxPreview;
    scrubPointRef.current = scrubPoint;
    movingPinRef.current = movingPin;
    viewRef.current = mapView;
    terrainRef.current = terrain3d;
    mapPaddingRef.current = mapPadding;
    selectedRef.current = selectedSpotId;
    callbacksRef.current = {
      onSelectSpot,
      onSelectTrack,
      onHoverSpot,
      onPickPoint,
      onMovePinCoords,
    };
  });

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OPENFREEMAP_STYLE_URL,
      center: [1.5, 42.45],
      zoom: 7,
      maxPitch: 70,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    mapRef.current = map;

    const hoverPopup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 14,
      className: 'trailmark-pin-tooltip',
    });
    hoverPopupRef.current = hoverPopup;

    const collapseMobileAttribution = () => {
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        const attrib = containerRef.current?.querySelector('.maplibregl-ctrl-attrib');
        attrib?.classList.remove('maplibregl-compact-show');
        attrib?.removeAttribute('open');
      }
    };

    const mobileMq = typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)') : null;
    mobileMq?.addEventListener('change', collapseMobileAttribution);

    map.on('load', () => {
      readyRef.current = true;
      map.setPadding(mapPaddingRef.current);
      collapseMobileAttribution();
      applyAtlasStyle(map);
      ensureSpotLayers(map);
      syncMapViewLayers(map, viewRef.current);
      if (terrainRef.current) {
        syncTerrain3d(map, true);
      }

      map
        .getSource<maplibregl.GeoJSONSource>(SPOTS_SOURCE_ID)
        ?.setData(spotsToGeoJson(spotsRef.current));
      map
        .getSource<maplibregl.GeoJSONSource>(DRAFT_SOURCE_ID)
        ?.setData(draftToGeoJson(draftRef.current));
      map
        .getSource<maplibregl.GeoJSONSource>(ALL_TRACKS_SOURCE_ID)
        ?.setData(
          allTracksToGeoJson(spotsRef.current, showAllTracksRef.current, selectedRef.current),
        );
      map
        .getSource<maplibregl.GeoJSONSource>(HOVER_TRACK_SOURCE_ID)
        ?.setData(hoverTrackToGeoJson(spotsRef.current, hoveredRef.current, selectedRef.current));
      const trackData = activeAndSiblingTracksToGeoJson(
        selectedTracksRef.current,
        activeTrackIdRef.current,
        draftGpxRef.current,
      );
      map.getSource<maplibregl.GeoJSONSource>(ACTIVE_TRACK_SOURCE_ID)?.setData(trackData.active);
      map
        .getSource<maplibregl.GeoJSONSource>(SIBLING_TRACKS_SOURCE_ID)
        ?.setData(trackData.siblings);
      map
        .getSource<maplibregl.GeoJSONSource>(TRACK_ENDPOINTS_SOURCE_ID)
        ?.setData(trackData.endpoints);
      map
        .getSource<maplibregl.GeoJSONSource>(TRACK_WAYPOINTS_SOURCE_ID)
        ?.setData(trackData.waypoints);
      map
        .getSource<maplibregl.GeoJSONSource>(SCRUB_POINT_SOURCE_ID)
        ?.setData(scrubPointToGeoJson(scrubPointRef.current));

      if (map.getLayer('trailmark-pin-selected')) {
        map.setFilter('trailmark-pin-selected', ['==', ['get', 'id'], selectedRef.current ?? '']);
      }
    });

    // Single priority-ordered click handler so pins/clusters always beat overlapping tracks and
    // tapping a GPX waypoint opens its info popup instead of creating a draft pin.
    map.on('click', (e) => {
      const wrapped = e.lngLat.wrap();
      const rawCoords = {
        lat: Number(wrapped.lat.toFixed(6)),
        lng: Number(wrapped.lng.toFixed(6)),
      };

      if (movingPinRef.current) {
        callbacksRef.current.onMovePinCoords(rawCoords);
        return;
      }

      const queryLayer = (layerId: string) =>
        map.getLayer(layerId) ? map.queryRenderedFeatures(e.point, { layers: [layerId] }) : [];

      const pinHit = queryLayer('trailmark-pins')[0];
      if (pinHit) {
        const id: unknown = pinHit.properties?.id;
        if (typeof id === 'string' && id) {
          hoverPopup.remove();
          callbacksRef.current.onSelectSpot(id);
          return;
        }
      }

      const clusterHit = queryLayer('trailmark-clusters')[0];
      if (clusterHit) {
        const clusterId: unknown = clusterHit.properties?.cluster_id;
        const center = extractPointCoords(clusterHit.geometry);
        const src = map.getSource<maplibregl.GeoJSONSource>(SPOTS_SOURCE_ID);
        if (typeof clusterId === 'number' && center && src) {
          src
            .getClusterExpansionZoom(clusterId)
            .then((zoom) => {
              if (mapRef.current === map) {
                map.easeTo({ center, zoom });
              }
            })
            .catch(() => {
              // A refresh can remove a cluster before its expansion zoom resolves.
            });
          return;
        }
      }

      const waypointHit = queryLayer('trailmark-track-waypoints')[0];
      if (waypointHit) {
        const center = extractPointCoords(waypointHit.geometry);
        const name = String(waypointHit.properties?.name ?? '');
        if (center && name) {
          const dom = buildWaypointPopupDom(
            name,
            waypointHit.properties?.ele_m,
            String(waypointHit.properties?.desc ?? ''),
          );
          hoverPopup.setLngLat(center).setDOMContent(dom).addTo(map);
          return;
        }
      }

      if (queryLayer('trailmark-track-endpoints').length > 0) {
        return;
      }

      const siblingHit = queryLayer('trailmark-sibling-tracks')[0];
      if (siblingHit) {
        const trackId: unknown = siblingHit.properties?.track_id;
        if (typeof trackId === 'string' && trackId) {
          hoverPopup.remove();
          callbacksRef.current.onSelectTrack?.(trackId);
          return;
        }
      }

      const allTrackHit = queryLayer('trailmark-all-tracks')[0];
      if (allTrackHit) {
        const spotId: unknown = allTrackHit.properties?.spot_id;
        if (typeof spotId === 'string' && spotId) {
          hoverPopup.remove();
          callbacksRef.current.onSelectSpot(spotId);
          return;
        }
      }

      hoverPopup.remove();
      const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
        [e.point.x - 12, e.point.y - 12],
        [e.point.x + 12, e.point.y + 12],
      ];
      const nearby: Array<RenderedFeatureLike> = map.queryRenderedFeatures(bbox);
      const snappedPlace = pickBestPlaceFeature(nearby);

      callbacksRef.current.onPickPoint({ rawCoords, snappedPlace });
    });

    const isFinePointer = () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    map.on('mouseenter', 'trailmark-pins', (e) => {
      map.getCanvas().style.cursor = movingPinRef.current ? 'crosshair' : 'pointer';
      if (!isFinePointer() || movingPinRef.current) {
        return;
      }
      const feat = e.features?.[0];
      const center = extractPointCoords(feat?.geometry);
      if (!feat || !center) {
        return;
      }
      const spotId: unknown = feat.properties?.id;
      if (typeof spotId === 'string' && spotId) {
        callbacksRef.current.onHoverSpot?.(spotId);
      }
      const title = String(feat.properties?.title ?? '');
      const loc = String(feat.properties?.location_label ?? '');
      const distRaw: unknown = feat.properties?.primary_distance_m;
      const gainRaw: unknown = feat.properties?.primary_elevation_gain_m;
      if (!title) {
        return;
      }

      const wrap = document.createElement('div');
      wrap.className = 'text-xs leading-snug';
      const strong = document.createElement('div');
      strong.className = 'font-semibold text-ink';
      strong.textContent = title;
      wrap.append(strong);
      if (loc) {
        const sub = document.createElement('div');
        sub.className = 'text-[11px] text-muted';
        sub.textContent = loc;
        wrap.append(sub);
      }
      if (typeof distRaw === 'number' && Number.isFinite(distRaw)) {
        const stats = document.createElement('div');
        stats.className = 'mt-0.5 font-mono text-[10px] font-medium text-pine';
        const gainText =
          typeof gainRaw === 'number' && Number.isFinite(gainRaw)
            ? ` · +${formatElevation(gainRaw)}`
            : '';
        stats.textContent = `${formatDistance(distRaw)}${gainText}`;
        wrap.append(stats);
      }

      hoverPopup.setLngLat(center).setDOMContent(wrap).addTo(map);
    });

    map.on('mouseleave', 'trailmark-pins', () => {
      hoverPopup.remove();
      callbacksRef.current.onHoverSpot?.(null);
      map.getCanvas().style.cursor = movingPinRef.current ? 'crosshair' : '';
    });

    map.on('mouseenter', 'trailmark-track-waypoints', (e) => {
      if (!isFinePointer() || movingPinRef.current) {
        return;
      }
      const feat = e.features?.[0];
      const center = extractPointCoords(feat?.geometry);
      const name = String(feat?.properties?.name ?? '');
      if (!feat || !center || !name) {
        return;
      }
      const dom = buildWaypointPopupDom(
        name,
        feat.properties?.ele_m,
        String(feat.properties?.desc ?? ''),
      );
      hoverPopup.setLngLat(center).setDOMContent(dom).addTo(map);
    });

    map.on('mouseleave', 'trailmark-track-waypoints', () => {
      hoverPopup.remove();
    });

    map.on('mouseenter', 'trailmark-clusters', () => {
      map.getCanvas().style.cursor = movingPinRef.current ? 'crosshair' : 'pointer';
    });
    map.on('mouseleave', 'trailmark-clusters', () => {
      map.getCanvas().style.cursor = movingPinRef.current ? 'crosshair' : '';
    });

    let hoverRaf = 0;
    map.on('mousemove', (e) => {
      if (movingPinRef.current) {
        map.getCanvas().style.cursor = 'crosshair';
        return;
      }
      if (!isFinePointer() || hoverRaf) {
        return;
      }
      const point = e.point;
      hoverRaf = window.requestAnimationFrame(() => {
        hoverRaf = 0;
        const hits: Array<RenderedFeatureLike> = map.queryRenderedFeatures(point);
        const overSpot = hits.some(
          (f) =>
            f.layer?.id === 'trailmark-pins' ||
            f.layer?.id === 'trailmark-clusters' ||
            f.layer?.id === 'trailmark-track-waypoints' ||
            f.layer?.id === 'trailmark-all-tracks' ||
            f.layer?.id === 'trailmark-sibling-tracks',
        );
        const overInteractive = overSpot || pickBestPlaceFeature(hits) !== null;
        map.getCanvas().style.cursor = overInteractive ? 'pointer' : '';
      });
    });

    return () => {
      mobileMq?.removeEventListener('change', collapseMobileAttribution);
      if (hoverRaf) {
        window.cancelAnimationFrame(hoverRaf);
      }
      hoverPopup.remove();
      hoverPopupRef.current = null;
      moveMarkerRef.current?.remove();
      moveMarkerRef.current = null;
      readyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    map.getSource<maplibregl.GeoJSONSource>(SPOTS_SOURCE_ID)?.setData(spotsToGeoJson(spots));
  }, [spots]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    map
      .getSource<maplibregl.GeoJSONSource>(ALL_TRACKS_SOURCE_ID)
      ?.setData(allTracksToGeoJson(spots, showAllTracks, selectedSpotId));
  }, [spots, showAllTracks, selectedSpotId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    map
      .getSource<maplibregl.GeoJSONSource>(HOVER_TRACK_SOURCE_ID)
      ?.setData(hoverTrackToGeoJson(spots, hoveredSpotId, selectedSpotId));
  }, [spots, hoveredSpotId, selectedSpotId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    const data = activeAndSiblingTracksToGeoJson(
      selectedSpotTracks,
      activeTrackId,
      draftGpxPreview,
    );
    map.getSource<maplibregl.GeoJSONSource>(ACTIVE_TRACK_SOURCE_ID)?.setData(data.active);
    map.getSource<maplibregl.GeoJSONSource>(SIBLING_TRACKS_SOURCE_ID)?.setData(data.siblings);
    map.getSource<maplibregl.GeoJSONSource>(TRACK_ENDPOINTS_SOURCE_ID)?.setData(data.endpoints);
    map.getSource<maplibregl.GeoJSONSource>(TRACK_WAYPOINTS_SOURCE_ID)?.setData(data.waypoints);
    hoverPopupRef.current?.remove();
  }, [selectedSpotTracks, activeTrackId, draftGpxPreview]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    map
      .getSource<maplibregl.GeoJSONSource>(SCRUB_POINT_SOURCE_ID)
      ?.setData(scrubPointToGeoJson(scrubPoint));
  }, [scrubPoint]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    map.getSource<maplibregl.GeoJSONSource>(DRAFT_SOURCE_ID)?.setData(draftToGeoJson(draftPoint));
  }, [draftPoint]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }

    if (!movingPin) {
      moveMarkerRef.current?.remove();
      moveMarkerRef.current = null;
      map.getCanvas().style.cursor = '';
      return;
    }

    map.getCanvas().style.cursor = 'crosshair';
    if (!moveMarkerRef.current) {
      const marker = new maplibregl.Marker({ color: '#D97706', draggable: true })
        .setLngLat([movingPin.lng, movingPin.lat])
        .addTo(map);
      marker.on('dragend', () => {
        const ll = marker.getLngLat().wrap();
        callbacksRef.current.onMovePinCoords({
          lat: Number(ll.lat.toFixed(6)),
          lng: Number(ll.lng.toFixed(6)),
        });
      });
      moveMarkerRef.current = marker;
    } else {
      moveMarkerRef.current.setLngLat([movingPin.lng, movingPin.lat]);
    }
  }, [movingPin]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    if (map.getLayer('trailmark-pin-selected')) {
      map.setFilter('trailmark-pin-selected', ['==', ['get', 'id'], selectedSpotId ?? '']);
    }
    if (!selectedSpotId) {
      hoverPopupRef.current?.remove();
    }
  }, [selectedSpotId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    syncMapViewLayers(map, mapView);
  }, [mapView]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    syncTerrain3d(map, terrain3d);
  }, [terrain3d]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) {
      return;
    }
    map.setPadding({
      top: mapPadding.top,
      right: mapPadding.right,
      bottom: mapPadding.bottom,
      left: mapPadding.left,
    });
  }, [mapPadding.top, mapPadding.right, mapPadding.bottom, mapPadding.left]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTo) {
      return;
    }
    map.easeTo({
      center: [flyTo.lng, flyTo.lat],
      zoom: flyTo.zoom ?? Math.max(map.getZoom(), 11),
      duration: 450,
    });
  }, [flyTo]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitBounds) {
      return;
    }
    fitMapToBBox(map, fitBounds.bbox);
  }, [fitBounds]);

  useEffect(() => {
    if (!selectedSpotId) {
      lastFittedSpotRef.current = null;
      return;
    }
    const map = mapRef.current;
    const primary = selectedSpotTracks[0];
    if (!map || !primary || lastFittedSpotRef.current === selectedSpotId) {
      return;
    }
    lastFittedSpotRef.current = selectedSpotId;
    fitMapToBBox(map, primary.bbox);
  }, [selectedSpotId, selectedSpotTracks]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full"
      aria-label="Interactive hiking spots map"
      role="region"
    />
  );
}
