import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import type { SpotSummary } from '../api/client';
import { BASEMAP_PRESETS, type BasemapId, OPENFREEMAP_STYLE_URL } from './basemaps';

const SPOTS_SOURCE_ID = 'trailmark-spots';
const DRAFT_SOURCE_ID = 'trailmark-draft';
const OVERLAY_SOURCE_ID = 'trailmark-overlay-src';
const OVERLAY_LAYER_ID = 'trailmark-overlay-layer';

export interface MapCanvasProps {
  spots: SpotSummary[];
  selectedSpotId: string | null;
  draftPoint: { lat: number; lng: number } | null;
  basemap: BasemapId;
  flyTo: { lat: number; lng: number; zoom?: number; seq: number } | null;
  onSelectSpot: (id: string) => void;
  onPickPoint: (coords: { lat: number; lng: number }) => void;
  onBoundsChange?: (bbox: string) => void;
}

type PointFeatureCollection = {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: Record<string, string | number | boolean | null>;
  }>;
};

function spotsToGeoJson(spots: SpotSummary[]): PointFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: spots.map((s) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
      properties: {
        id: s.id,
        title: s.title,
        status: s.status,
      },
    })),
  };
}

function draftToGeoJson(
  draft: { lat: number; lng: number } | null,
): PointFeatureCollection {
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

function syncOverlayLayer(map: maplibregl.Map, basemap: BasemapId) {
  if (map.getLayer(OVERLAY_LAYER_ID)) {
    map.removeLayer(OVERLAY_LAYER_ID);
  }
  if (map.getSource(OVERLAY_SOURCE_ID)) {
    map.removeSource(OVERLAY_SOURCE_ID);
  }

  const preset = BASEMAP_PRESETS.find((p) => p.id === basemap);
  if (!preset?.overlayTiles) return;

  map.addSource(OVERLAY_SOURCE_ID, {
    type: 'raster',
    tiles: preset.overlayTiles,
    tileSize: 256,
    bounds: preset.overlayBounds,
    attribution: preset.attribution,
  });

  const beforeId = map.getLayer('trailmark-clusters') ? 'trailmark-clusters' : undefined;
  map.addLayer(
    {
      id: OVERLAY_LAYER_ID,
      type: 'raster',
      source: OVERLAY_SOURCE_ID,
      paint: { 'raster-opacity': 1 },
    },
    beforeId,
  );
}

function ensureSpotLayers(map: maplibregl.Map) {
  if (!map.getSource(SPOTS_SOURCE_ID)) {
    map.addSource(SPOTS_SOURCE_ID, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      cluster: true,
      clusterMaxZoom: 12,
      clusterRadius: 44,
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
        'circle-color': '#1F5E3B',
        'circle-radius': ['step', ['get', 'point_count'], 16, 15, 20, 50, 26],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#FFFFFF',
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

  if (!map.getLayer('trailmark-pins')) {
    map.addLayer({
      id: 'trailmark-pins',
      type: 'circle',
      source: SPOTS_SOURCE_ID,
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': [
          'match',
          ['get', 'status'],
          'done',
          '#334155',
          'archived',
          '#A1A1AA',
          '#1F5E3B',
        ],
        'circle-radius': 8,
        'circle-stroke-width': 2.5,
        'circle-stroke-color': '#FFFFFF',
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
        'text-field': ['match', ['get', 'status'], 'done', '✓', 'archived', '–', '•'],
        'text-size': 10,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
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
        'circle-color': 'rgba(31, 94, 59, 0.18)',
        'circle-radius': 16,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#1F5E3B',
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
        'circle-radius': 9,
        'circle-stroke-width': 3,
        'circle-stroke-color': '#FFFFFF',
      },
    });
  }
}

export function MapCanvas({
  spots,
  selectedSpotId,
  draftPoint,
  basemap,
  flyTo,
  onSelectSpot,
  onPickPoint,
  onBoundsChange,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const spotsRef = useRef(spots);
  const draftRef = useRef(draftPoint);
  const basemapRef = useRef(basemap);
  const selectedRef = useRef(selectedSpotId);
  const callbacksRef = useRef({ onSelectSpot, onPickPoint, onBoundsChange });

  spotsRef.current = spots;
  draftRef.current = draftPoint;
  basemapRef.current = basemap;
  selectedRef.current = selectedSpotId;
  callbacksRef.current = { onSelectSpot, onPickPoint, onBoundsChange };

  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OPENFREEMAP_STYLE_URL,
      center: [-0.2, 42.5],
      zoom: 6,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    mapRef.current = map;

    map.on('load', () => {
      readyRef.current = true;
      ensureSpotLayers(map);
      syncOverlayLayer(map, basemapRef.current);

      const src = map.getSource(SPOTS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      src?.setData(spotsToGeoJson(spotsRef.current));
      const draftSrc = map.getSource(DRAFT_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      draftSrc?.setData(draftToGeoJson(draftRef.current));

      if (map.getLayer('trailmark-pin-selected')) {
        map.setFilter('trailmark-pin-selected', ['==', ['get', 'id'], selectedRef.current ?? '']);
      }
    });

    map.on('click', 'trailmark-clusters', async (e) => {
      const feature = e.features?.[0];
      const clusterId = feature?.properties?.cluster_id as number | undefined;
      if (clusterId === undefined) return;
      const src = map.getSource(SPOTS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      if (!src) return;
      try {
        const zoom = await src.getClusterExpansionZoom(clusterId);
        const geom = feature?.geometry;
        if (!geom || geom.type !== 'Point') return;
        const coords = geom.coordinates as [number, number];
        map.easeTo({ center: coords, zoom });
      } catch {
        // Ignore transient cluster expansion races while data refreshes.
      }
    });

    map.on('click', 'trailmark-pins', (e) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) {
        callbacksRef.current.onSelectSpot(id);
      }
    });

    map.on('click', (e) => {
      const hit = map.queryRenderedFeatures(e.point, {
        layers: ['trailmark-pins', 'trailmark-clusters'].filter((id) => Boolean(map.getLayer(id))),
      });
      if (hit.length > 0) return;
      callbacksRef.current.onPickPoint({
        lat: Number(e.lngLat.lat.toFixed(6)),
        lng: Number(e.lngLat.lng.toFixed(6)),
      });
    });

    for (const layer of ['trailmark-pins', 'trailmark-clusters']) {
      map.on('mouseenter', layer, () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', layer, () => {
        map.getCanvas().style.cursor = '';
      });
    }

    map.on('moveend', () => {
      const b = map.getBounds();
      const bbox = `${b.getWest().toFixed(5)},${b.getSouth().toFixed(5)},${b.getEast().toFixed(5)},${b.getNorth().toFixed(5)}`;
      callbacksRef.current.onBoundsChange?.(bbox);
    });

    return () => {
      readyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(SPOTS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    src?.setData(spotsToGeoJson(spots));
  }, [spots]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(DRAFT_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    src?.setData(draftToGeoJson(draftPoint));
  }, [draftPoint]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (map.getLayer('trailmark-pin-selected')) {
      map.setFilter('trailmark-pin-selected', ['==', ['get', 'id'], selectedSpotId ?? '']);
    }
  }, [selectedSpotId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    syncOverlayLayer(map, basemap);
  }, [basemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTo) return;
    map.easeTo({
      center: [flyTo.lng, flyTo.lat],
      zoom: flyTo.zoom ?? Math.max(map.getZoom(), 11),
      duration: 450,
    });
  }, [flyTo]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full"
      aria-label="Interactive hiking spots map"
      role="region"
    />
  );
}
