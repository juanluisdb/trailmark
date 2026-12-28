import { api, uploadTrackGpx } from './client';
import type { SpotDetail } from './client';
import type { components } from './generated';
import { readSpot } from './queries';

type CreateSpotRequest = components['schemas']['CreateSpotRequest'];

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
