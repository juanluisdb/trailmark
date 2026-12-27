import createClient from 'openapi-fetch';
import type { components, paths } from './generated';

export type SpotSummary = components['schemas']['SpotSummary'];
export type SpotDetail = components['schemas']['SpotDetail'];
export type SpotStatus = components['schemas']['SpotStatus'];
export type SpotLink = components['schemas']['SpotLink'];
export type LinkKind = components['schemas']['LinkKind'];
export type List = components['schemas']['List'];
export type Visit = components['schemas']['Visit'];
export type SpotTrack = components['schemas']['SpotTrack'];
export type TrackPoint = components['schemas']['TrackPoint'];
export type TrackWaypoint = components['schemas']['TrackWaypoint'];
export type TrackBBox = components['schemas']['TrackBBox'];
export type GeocodeResult = components['schemas']['GeocodeResult'];
export type ReverseGeocodeResponse = components['schemas']['ReverseGeocodeResponse'];
export type ResolvedUrlCoords = components['schemas']['ResolvedUrlCoords'];
export type AuthStatusResponse = components['schemas']['AuthStatusResponse'];

export const api = createClient<paths>({
  baseUrl: '',
  credentials: 'same-origin',
});

export function trackDownloadUrl(trackId: string): string {
  return `/api/v1/tracks/${encodeURIComponent(trackId)}/gpx`;
}

export async function downloadTrackGpxBlob(trackId: string): Promise<Blob | null> {
  const response = await fetch(trackDownloadUrl(trackId), { credentials: 'same-origin' });
  if (!response.ok) {
    return null;
  }
  return response.blob();
}

function isSpotTrack(value: unknown): value is SpotTrack {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'spot_id' in value &&
    typeof value.spot_id === 'string' &&
    'name' in value &&
    typeof value.name === 'string' &&
    'bbox' in value &&
    typeof value.bbox === 'object' &&
    value.bbox !== null
  );
}

export async function uploadTrackGpx(
  spotId: string,
  payload: Blob | string,
  options: { name?: string | null; filename?: string | null; signal?: AbortSignal } = {},
): Promise<{ data?: SpotTrack; response: Response }> {
  const params = new URLSearchParams();
  if (options.name?.trim()) {
    params.set('name', options.name.trim());
  }
  if (options.filename?.trim()) {
    params.set('filename', options.filename.trim());
  }
  const qs = params.toString();
  const url = `/api/v1/spots/${encodeURIComponent(spotId)}/tracks${qs ? `?${qs}` : ''}`;
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/gpx+xml; charset=utf-8' },
    body: payload,
    ...(options.signal && { signal: options.signal }),
  });
  if (response.ok) {
    const raw: unknown = await response.json();
    if (isSpotTrack(raw)) {
      return { data: raw, response };
    }
  }
  return { response };
}
