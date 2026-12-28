import type maplibregl from 'maplibre-gl';

import type { SpotSummary, SpotTrack, TrackBBox, TrackPoint, TrackWaypoint } from '../api/client';
import { formatElevation } from '../lib/gpx';
import type { ParsedGpxPreview } from '../lib/gpx';
import type { MapPadding } from '../lib/sheetMath';

export const ALL_TRACKS_SOURCE_ID = 'trailmark-all-tracks-src';
export const HOVER_TRACK_SOURCE_ID = 'trailmark-hover-track-src';
export const SIBLING_TRACKS_SOURCE_ID = 'trailmark-sibling-tracks-src';
export const ACTIVE_TRACK_SOURCE_ID = 'trailmark-active-track-src';
export const TRACK_ENDPOINTS_SOURCE_ID = 'trailmark-track-endpoints-src';
export const TRACK_WAYPOINTS_SOURCE_ID = 'trailmark-track-waypoints-src';
export const SCRUB_POINT_SOURCE_ID = 'trailmark-scrub-point-src';

export const FIRST_TRACK_LAYER_ID = 'trailmark-all-tracks-casing';

export type PointFeatureCollection = {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: Record<string, string | number | boolean | null>;
  }>;
};

export type LineFeatureCollection = {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: { type: 'LineString'; coordinates: Array<[number, number]> };
    properties: Record<string, string | number | boolean | null>;
  }>;
};

const EMPTY_LINES: LineFeatureCollection = { type: 'FeatureCollection', features: [] };
const EMPTY_POINTS: PointFeatureCollection = { type: 'FeatureCollection', features: [] };

function toLngLatLine(
  coords: ReadonlyArray<ReadonlyArray<number>> | null | undefined,
): Array<[number, number]> {
  if (!coords || coords.length < 2) {
    return [];
  }
  const out: Array<[number, number]> = [];
  for (const pair of coords) {
    const lng = pair[0];
    const lat = pair[1];
    if (typeof lng === 'number' && typeof lat === 'number') {
      out.push([lng, lat]);
    }
  }
  return out;
}

export function allTracksToGeoJson(
  spots: ReadonlyArray<SpotSummary>,
  showAllTracks: boolean,
  selectedSpotId: string | null,
): LineFeatureCollection {
  if (!showAllTracks) {
    return EMPTY_LINES;
  }
  const features: LineFeatureCollection['features'] = [];
  for (const s of spots) {
    if (s.id === selectedSpotId) {
      continue;
    }
    const line = toLngLatLine(s.primary_preview_coords);
    if (line.length >= 2) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: { spot_id: s.id, visited: s.visit_count > 0 },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

export function hoverTrackToGeoJson(
  spots: ReadonlyArray<SpotSummary>,
  hoveredSpotId: string | null,
  selectedSpotId: string | null,
): LineFeatureCollection {
  if (!hoveredSpotId || hoveredSpotId === selectedSpotId) {
    return EMPTY_LINES;
  }
  const hovered = spots.find((s) => s.id === hoveredSpotId);
  const line = toLngLatLine(hovered?.primary_preview_coords);
  if (!hovered || line.length < 2) {
    return EMPTY_LINES;
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: { spot_id: hovered.id },
      },
    ],
  };
}

function waypointsToGeoJson(waypoints: ReadonlyArray<TrackWaypoint>): PointFeatureCollection {
  if (waypoints.length === 0) {
    return EMPTY_POINTS;
  }
  return {
    type: 'FeatureCollection',
    features: waypoints.map((w) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [w.lng, w.lat] },
      properties: {
        name: w.name,
        desc: w.desc ?? '',
        ele_m: w.ele_m ?? null,
      },
    })),
  };
}

export function activeAndSiblingTracksToGeoJson(
  tracks: ReadonlyArray<SpotTrack>,
  activeTrackId: string | null,
  draftGpx: ParsedGpxPreview | null,
): {
  active: LineFeatureCollection;
  siblings: LineFeatureCollection;
  endpoints: PointFeatureCollection;
  waypoints: PointFeatureCollection;
} {
  if (draftGpx && draftGpx.points.length >= 2) {
    const coords: Array<[number, number]> = draftGpx.points.map((p) => [p.lng, p.lat]);
    const endpoints: PointFeatureCollection['features'] = [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [draftGpx.start.lng, draftGpx.start.lat] },
        properties: { role: 'start' },
      },
    ];
    if (!draftGpx.isLoop) {
      endpoints.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [draftGpx.end.lng, draftGpx.end.lat] },
        properties: { role: 'end' },
      });
    }
    return {
      active: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: coords },
            properties: { draft: true },
          },
        ],
      },
      siblings: EMPTY_LINES,
      endpoints: { type: 'FeatureCollection', features: endpoints },
      waypoints: waypointsToGeoJson(draftGpx.waypoints),
    };
  }

  const activeTrack = tracks.find((t) => t.id === activeTrackId) ?? tracks[0];
  if (!activeTrack) {
    return {
      active: EMPTY_LINES,
      siblings: EMPTY_LINES,
      endpoints: EMPTY_POINTS,
      waypoints: EMPTY_POINTS,
    };
  }

  const activeCoords: Array<[number, number]> = activeTrack.detail_points.map((p) => [
    p.lng,
    p.lat,
  ]);
  const siblingFeatures: LineFeatureCollection['features'] = [];
  for (const t of tracks) {
    if (t.id === activeTrack.id) {
      continue;
    }
    const coords: Array<[number, number]> = t.detail_points.map((p) => [p.lng, p.lat]);
    if (coords.length >= 2) {
      siblingFeatures.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { track_id: t.id },
      });
    }
  }

  const endpoints: PointFeatureCollection['features'] = [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [activeTrack.start_lng, activeTrack.start_lat] },
      properties: { role: 'start' },
    },
  ];
  if (!activeTrack.is_loop) {
    endpoints.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [activeTrack.end_lng, activeTrack.end_lat] },
      properties: { role: 'end' },
    });
  }

  return {
    active:
      activeCoords.length >= 2
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'LineString', coordinates: activeCoords },
                properties: { draft: false, track_id: activeTrack.id },
              },
            ],
          }
        : EMPTY_LINES,
    siblings: { type: 'FeatureCollection', features: siblingFeatures },
    endpoints: { type: 'FeatureCollection', features: endpoints },
    waypoints: waypointsToGeoJson(activeTrack.waypoints),
  };
}

export function scrubPointToGeoJson(point: TrackPoint | null): PointFeatureCollection {
  if (!point) {
    return EMPTY_POINTS;
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
        properties: {},
      },
    ],
  };
}

export function ensureTrackSourcesAndBaseLayers(map: maplibregl.Map) {
  for (const srcId of [
    ALL_TRACKS_SOURCE_ID,
    HOVER_TRACK_SOURCE_ID,
    SIBLING_TRACKS_SOURCE_ID,
    ACTIVE_TRACK_SOURCE_ID,
    TRACK_ENDPOINTS_SOURCE_ID,
    TRACK_WAYPOINTS_SOURCE_ID,
    SCRUB_POINT_SOURCE_ID,
  ]) {
    if (!map.getSource(srcId)) {
      map.addSource(srcId, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
  }

  if (!map.getLayer('trailmark-all-tracks-casing')) {
    map.addLayer({
      id: 'trailmark-all-tracks-casing',
      type: 'line',
      source: ALL_TRACKS_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': 4.75,
        'line-opacity': 0.85,
      },
    });
  }

  if (!map.getLayer('trailmark-all-tracks')) {
    map.addLayer({
      id: 'trailmark-all-tracks',
      type: 'line',
      source: ALL_TRACKS_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['case', ['==', ['get', 'visited'], true], '#184D3E', '#C24B28'],
        'line-width': 2.75,
        'line-opacity': 0.88,
      },
    });
  }

  if (!map.getLayer('trailmark-hover-track-casing')) {
    map.addLayer({
      id: 'trailmark-hover-track-casing',
      type: 'line',
      source: HOVER_TRACK_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': 5.5,
        'line-opacity': 0.85,
      },
    });
  }

  if (!map.getLayer('trailmark-hover-track')) {
    map.addLayer({
      id: 'trailmark-hover-track',
      type: 'line',
      source: HOVER_TRACK_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#C24B28',
        'line-width': 3,
        'line-opacity': 0.92,
      },
    });
  }

  if (!map.getLayer('trailmark-sibling-tracks-casing')) {
    map.addLayer({
      id: 'trailmark-sibling-tracks-casing',
      type: 'line',
      source: SIBLING_TRACKS_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': 5,
        'line-opacity': 0.88,
      },
    });
  }

  if (!map.getLayer('trailmark-sibling-tracks')) {
    map.addLayer({
      id: 'trailmark-sibling-tracks',
      type: 'line',
      source: SIBLING_TRACKS_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#475569',
        'line-width': 2.75,
        'line-opacity': 0.92,
        'line-dasharray': [2.2, 1.8],
      },
    });
  }

  if (!map.getLayer('trailmark-active-track-casing')) {
    map.addLayer({
      id: 'trailmark-active-track-casing',
      type: 'line',
      source: ACTIVE_TRACK_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FFFEF9',
        'line-width': 7.5,
        'line-opacity': 0.95,
      },
    });
  }

  if (!map.getLayer('trailmark-active-track')) {
    map.addLayer({
      id: 'trailmark-active-track',
      type: 'line',
      source: ACTIVE_TRACK_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['case', ['==', ['get', 'draft'], true], '#D97706', '#C24B28'],
        'line-width': 4,
        'line-opacity': 0.98,
      },
    });
  }

  if (!map.getLayer('trailmark-track-endpoints')) {
    map.addLayer({
      id: 'trailmark-track-endpoints',
      type: 'circle',
      source: TRACK_ENDPOINTS_SOURCE_ID,
      paint: {
        'circle-color': ['match', ['get', 'role'], 'start', '#184D3E', '#192F27'],
        'circle-radius': 5.5,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#FFFEF9',
      },
    });
  }

  if (!map.getLayer('trailmark-track-waypoints')) {
    map.addLayer({
      id: 'trailmark-track-waypoints',
      type: 'circle',
      source: TRACK_WAYPOINTS_SOURCE_ID,
      paint: {
        'circle-color': '#D97706',
        'circle-radius': 4.5,
        'circle-stroke-width': 1.8,
        'circle-stroke-color': '#FFFFFF',
      },
    });
  }

  if (!map.getLayer('trailmark-track-waypoint-labels')) {
    map.addLayer({
      id: 'trailmark-track-waypoint-labels',
      type: 'symbol',
      source: TRACK_WAYPOINTS_SOURCE_ID,
      minzoom: 12,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 10.5,
        'text-offset': [0, 1.15],
        'text-anchor': 'top',
        'text-max-width': 11,
        'text-optional': true,
      },
      paint: {
        'text-color': '#192F27',
        'text-halo-color': 'rgba(255, 254, 249, 0.96)',
        'text-halo-width': 1.8,
      },
    });
  }
}

export function ensureScrubPointLayer(map: maplibregl.Map) {
  if (!map.getLayer('trailmark-scrub-point')) {
    map.addLayer({
      id: 'trailmark-scrub-point',
      type: 'circle',
      source: SCRUB_POINT_SOURCE_ID,
      paint: {
        'circle-color': '#C24B28',
        'circle-radius': 6.5,
        'circle-stroke-width': 2.5,
        'circle-stroke-color': '#FFFEF9',
      },
    });
  }
}

export function buildWaypointPopupDom(name: string, eleRaw: unknown, desc: string): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'max-w-[200px] text-xs leading-snug';
  const strong = document.createElement('div');
  strong.className = 'font-semibold text-ink';
  strong.textContent =
    typeof eleRaw === 'number' && Number.isFinite(eleRaw)
      ? `${name} · ${formatElevation(eleRaw)}`
      : name;
  wrap.append(strong);
  if (desc) {
    const sub = document.createElement('div');
    sub.className = 'mt-0.5 text-[11px] text-muted';
    sub.textContent = desc;
    wrap.append(sub);
  }
  return wrap;
}

export function fitMapToBBox(map: maplibregl.Map, bbox: TrackBBox, padding?: MapPadding) {
  const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
  const resolvedPadding: MapPadding = padding ?? {
    top: 88,
    bottom: 72,
    left: isDesktop ? 416 : 40,
    right: 44,
  };
  if (
    Math.abs(bbox.max_lng - bbox.min_lng) < 1e-6 &&
    Math.abs(bbox.max_lat - bbox.min_lat) < 1e-6
  ) {
    map.easeTo({
      center: [bbox.min_lng, bbox.min_lat],
      zoom: 14,
      padding: resolvedPadding,
      duration: 450,
    });
    return;
  }
  map.fitBounds(
    [
      [bbox.min_lng, bbox.min_lat],
      [bbox.max_lng, bbox.max_lat],
    ],
    {
      padding: resolvedPadding,
      maxZoom: 15,
      duration: 500,
    },
  );
}
