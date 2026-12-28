import { api, uploadTrackGpx } from './client';
import type { SpotDetail } from './client';
import type { components } from './generated';
import { readSpot } from './queries';

type CreateSpotRequest = components['schemas']['CreateSpotRequest'];
type CreateLinkRequest = components['schemas']['CreateLinkRequest'];

const PENDING_SPOT_SAVE_KEY = 'trailmark.pendingSpotSave.v1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PendingGpxAttachment {
  content: Blob | string;
  filename: string;
  name?: string | null;
}

export interface PendingAttachments {
  gpx: PendingGpxAttachment | null;
}

export interface SpotSaveAttempt {
  requestId: string;
  body: Readonly<CreateSpotRequest>;
  attachments: PendingAttachments;
  hadGpxBeforeReload?: boolean;
}

interface StoredSpotSave {
  version: 1;
  requestId: string;
  body: CreateSpotRequest;
  hadGpx?: boolean;
}

function defaultSessionStorage(): Storage | null {
  try {
    return globalThis.sessionStorage !== undefined ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
}

function parseLink(value: unknown): CreateLinkRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  if (!('url' in value) || typeof value.url !== 'string') {
    return null;
  }
  const title = 'title' in value ? value.title : undefined;
  if (title !== undefined && title !== null && typeof title !== 'string') {
    return null;
  }
  const labels = 'labels' in value ? value.labels : undefined;
  if (
    labels !== undefined &&
    (!Array.isArray(labels) || !labels.every((item): item is string => typeof item === 'string'))
  ) {
    return null;
  }
  return {
    url: value.url,
    ...(title !== undefined && { title }),
    ...(labels !== undefined && { labels }),
  };
}

function parseCreateSpotBody(value: unknown): CreateSpotRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  if (!('title' in value) || typeof value.title !== 'string' || value.title.trim().length === 0) {
    return null;
  }
  if (!('lat' in value) || typeof value.lat !== 'number' || !Number.isFinite(value.lat)) {
    return null;
  }
  if (!('lng' in value) || typeof value.lng !== 'number' || !Number.isFinite(value.lng)) {
    return null;
  }
  const locationLabel = 'location_label' in value ? value.location_label : undefined;
  if (locationLabel !== undefined && locationLabel !== null && typeof locationLabel !== 'string') {
    return null;
  }
  const summary = 'summary' in value ? value.summary : undefined;
  if (summary !== undefined && summary !== null && typeof summary !== 'string') {
    return null;
  }
  const rawListIds = 'list_ids' in value ? value.list_ids : undefined;
  let listIds: Array<string> | undefined;
  if (rawListIds !== undefined) {
    if (
      !Array.isArray(rawListIds) ||
      !rawListIds.every((id): id is string => typeof id === 'string')
    ) {
      return null;
    }
    listIds = rawListIds;
  }
  const rawLinks = 'links' in value ? value.links : undefined;
  let links: Array<CreateLinkRequest> | undefined;
  if (rawLinks !== undefined) {
    if (!Array.isArray(rawLinks)) {
      return null;
    }
    const parsedLinks: Array<CreateLinkRequest> = [];
    for (const item of rawLinks) {
      const link = parseLink(item);
      if (!link) {
        return null;
      }
      parsedLinks.push(link);
    }
    links = parsedLinks;
  }
  return {
    title: value.title,
    ...(locationLabel !== undefined && { location_label: locationLabel }),
    lat: value.lat,
    lng: value.lng,
    ...(summary !== undefined && { summary }),
    ...(listIds !== undefined && { list_ids: listIds }),
    ...(links !== undefined && { links }),
  };
}

export function persistPendingSpotSave(
  attempt: SpotSaveAttempt,
  storage: Storage | null = defaultSessionStorage(),
): void {
  if (!storage) {
    return;
  }
  const payload: StoredSpotSave = {
    version: 1,
    requestId: attempt.requestId,
    body: { ...attempt.body },
    ...(Boolean(attempt.attachments.gpx || attempt.hadGpxBeforeReload) && { hadGpx: true }),
  };
  try {
    storage.setItem(PENDING_SPOT_SAVE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or privacy-mode errors; in-memory recovery still works.
  }
}

export function clearPendingSpotSave(storage: Storage | null = defaultSessionStorage()): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(PENDING_SPOT_SAVE_KEY);
  } catch {
    // Ignore storage access errors.
  }
}

export function loadPendingSpotSave(
  storage: Storage | null = defaultSessionStorage(),
): SpotSaveAttempt | null {
  if (!storage) {
    return null;
  }
  let raw: string | null;
  try {
    raw = storage.getItem(PENDING_SPOT_SAVE_KEY);
  } catch {
    return null;
  }
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      clearPendingSpotSave(storage);
      return null;
    }
    const version = 'version' in parsed ? parsed.version : undefined;
    const requestId = 'requestId' in parsed ? parsed.requestId : undefined;
    const rawBody = 'body' in parsed ? parsed.body : undefined;
    const hadGpx = 'hadGpx' in parsed ? parsed.hadGpx : undefined;
    const body = parseCreateSpotBody(rawBody);
    if (
      version !== 1 ||
      typeof requestId !== 'string' ||
      !UUID_RE.test(requestId) ||
      !body ||
      (hadGpx !== undefined && typeof hadGpx !== 'boolean')
    ) {
      clearPendingSpotSave(storage);
      return null;
    }
    return {
      requestId,
      body,
      attachments: { gpx: null },
      ...(hadGpx === true && { hadGpxBeforeReload: true }),
    };
  } catch {
    clearPendingSpotSave(storage);
    return null;
  }
}

export type SpotCreationResult =
  | { kind: 'saved'; spot: SpotDetail; droppedFields?: boolean }
  | { kind: 'unknown'; attempt: SpotSaveAttempt }
  | { kind: 'rejected'; message?: string }
  | { kind: 'conflict' | 'unsupported' | 'too-large' };

export function beginSpotSave(
  body: CreateSpotRequest,
  attachments: PendingAttachments = { gpx: null },
): SpotSaveAttempt {
  // getRandomValues is available on HTTP LAN origins where randomUUID may be unavailable.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const requestId = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
  return {
    requestId,
    body: { ...body },
    attachments: {
      gpx: attachments.gpx ?? null,
    },
  };
}

export async function createSpot(attempt: SpotSaveAttempt): Promise<SpotCreationResult> {
  try {
    const { data, error, response } = await api.PUT('/api/v1/spot-creations/{request_id}', {
      params: { path: { request_id: attempt.requestId } },
      body: attempt.body,
    });
    if (response.ok && data?.id) {
      const requestedListIds = attempt.body.list_ids ?? [];
      const requestedLinks = attempt.body.links ?? [];
      const droppedFields =
        response.status === 201 &&
        (requestedListIds.some((id) => !data.list_ids.includes(id)) ||
          data.links.length < requestedLinks.length);
      return { kind: 'saved', spot: data, ...(droppedFields && { droppedFields: true }) };
    }
    if (response.status === 405) {
      return { kind: 'unsupported' };
    }
    if (response.status === 404) {
      // Trailmark's `/api/{*rest}` fallback returns JSON `{ code: 'not_found', message: 'endpoint not found' }`
      // when an older server lacks `PUT /api/v1/spot-creations/{request_id}`.
      if (error?.code === 'not_found' && error.message !== 'endpoint not found') {
        return { kind: 'rejected', ...(error.message && { message: error.message }) };
      }
      return { kind: 'unsupported' };
    }
    if (response.status === 409) {
      return { kind: 'conflict' };
    }
    if (response.status === 413) {
      return { kind: 'too-large' };
    }
    if ([400, 401, 422].includes(response.status)) {
      return { kind: 'rejected', ...(error?.message && { message: error.message }) };
    }
  } catch {
    return { kind: 'unknown', attempt };
  }
  return { kind: 'unknown', attempt };
}

type Outcome = 'attached' | 'pending' | 'rejected';

export interface AttachmentResult extends PendingAttachments {
  rejected?: PendingAttachments;
}

function classify(response: Response): Outcome {
  if (response.ok) {
    return 'attached';
  }
  return [400, 404, 413, 422].includes(response.status) ? 'rejected' : 'pending';
}

async function attachGpx(
  spot: SpotDetail,
  gpx: PendingGpxAttachment,
  signal?: AbortSignal,
): Promise<Outcome> {
  try {
    const { response } = await uploadTrackGpx(spot.id, gpx.content, {
      name: gpx.name ?? null,
      filename: gpx.filename,
      ...(signal && { signal }),
    });
    // The server returns 409 when the identical GPX bytes (sha256) are already attached.
    return response.status === 409 ? 'attached' : classify(response);
  } catch {
    return 'pending';
  }
}

export async function attachToSpot(
  spot: SpotDetail,
  { gpx = null }: PendingAttachments,
  signal?: AbortSignal,
): Promise<AttachmentResult> {
  const track: Outcome = gpx ? await attachGpx(spot, gpx, signal) : 'attached';
  const result: AttachmentResult = { gpx: track === 'pending' ? gpx : null };
  return track === 'rejected' ? { ...result, rejected: { gpx } } : result;
}

export async function retrySpotAttachments(
  id: string,
  pending: PendingAttachments,
  signal?: AbortSignal,
) {
  return attachToSpot(await readSpot(id, signal), pending, signal);
}
