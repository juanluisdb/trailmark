import { defaultLabelsForUrl } from '../lib/links';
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
  linkUrl: string | null;
  listId: string | null;
  gpx?: PendingGpxAttachment | null;
}

export interface SpotSaveAttempt {
  requestId: string;
  body: Readonly<CreateSpotRequest>;
  attachments: PendingAttachments;
}

export type SpotCreationResult =
  | { kind: 'saved'; spot: SpotDetail }
  | { kind: 'unknown'; attempt: SpotSaveAttempt }
  | { kind: 'rejected' | 'conflict' | 'unsupported' | 'too-large' };

export function beginSpotSave(
  body: CreateSpotRequest,
  attachments: PendingAttachments,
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
      linkUrl: attachments.linkUrl,
      listId: attachments.listId,
      gpx: attachments.gpx ?? null,
    },
  };
}

export async function createSpot(attempt: SpotSaveAttempt): Promise<SpotCreationResult> {
  try {
    const { data, response } = await api.PUT('/api/v1/spot-creations/{request_id}', {
      params: { path: { request_id: attempt.requestId } },
      body: attempt.body,
    });
    if (response.ok && data?.id) {
      return { kind: 'saved', spot: data };
    }
    if (response.status === 404 || response.status === 405) {
      return { kind: 'unsupported' };
    }
    if (response.status === 409) {
      return { kind: 'conflict' };
    }
    if (response.status === 413) {
      return { kind: 'too-large' };
    }
    if ([400, 401, 422].includes(response.status)) {
      return { kind: 'rejected' };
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

async function attachLink(spot: SpotDetail, url: string, signal?: AbortSignal): Promise<Outcome> {
  try {
    if (spot.links.some((link) => link.url === new URL(url).href)) {
      return 'attached';
    }
    const { response } = await api.POST('/api/v1/spots/{id}/links', {
      params: { path: { id: spot.id } },
      body: { url, labels: defaultLabelsForUrl(url) },
      ...(signal && { signal }),
    });
    // The server returns 409 when this normalized URL is already attached.
    return response.status === 409 ? 'attached' : classify(response);
  } catch {
    return 'pending';
  }
}

async function attachList(
  spot: SpotDetail,
  listId: string,
  signal?: AbortSignal,
): Promise<Outcome> {
  if (spot.list_ids.includes(listId)) {
    return 'attached';
  }
  try {
    const { response } = await api.PUT('/api/v1/lists/{list_id}/spots/{spot_id}', {
      params: { path: { list_id: listId, spot_id: spot.id } },
      ...(signal && { signal }),
    });
    return classify(response);
  } catch {
    return 'pending';
  }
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
  { linkUrl, listId, gpx = null }: PendingAttachments,
  signal?: AbortSignal,
): Promise<AttachmentResult> {
  const [link, list, track] = await Promise.all([
    linkUrl ? attachLink(spot, linkUrl, signal) : 'attached',
    listId ? attachList(spot, listId, signal) : 'attached',
    gpx ? attachGpx(spot, gpx, signal) : 'attached',
  ]);
  const matching = (outcome: Outcome): PendingAttachments => ({
    linkUrl: link === outcome ? linkUrl : null,
    listId: list === outcome ? listId : null,
    gpx: track === outcome ? gpx : null,
  });
  const result = matching('pending');
  return link === 'rejected' || list === 'rejected' || track === 'rejected'
    ? { ...result, rejected: matching('rejected') }
    : result;
}

export async function retrySpotAttachments(
  id: string,
  pending: PendingAttachments,
  signal?: AbortSignal,
) {
  // Read the saved spot before replaying a write whose response may have been lost.
  return attachToSpot(await readSpot(id, signal), pending, signal);
}
