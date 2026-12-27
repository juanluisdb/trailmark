import type CreateClient from 'openapi-fetch';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SpotDetail } from './client';
import { attachToSpot, beginSpotSave, createSpot, retrySpotAttachments } from './saveSpot';

const transport = vi.hoisted(() => vi.fn<(request: Request) => Promise<Response>>());
vi.mock('openapi-fetch', async (importOriginal) => {
  const { default: createClient } = await importOriginal<{ default: typeof CreateClient }>();
  const testClient: typeof createClient = (options) =>
    createClient({ ...options, baseUrl: 'http://trailmark.test', fetch: transport });
  return { default: testClient };
});

const spot: SpotDetail = {
  id: 'existing-spot-id',
  title: 'Ridge route',
  lat: 42.375,
  lng: -0.8125,
  status: 'want_to_go',
  created_at: '2026-03-01T10:16:00Z',
  updated_at: '2026-03-01T10:16:00Z',
  links: [],
  list_ids: [],
  visits: [],
  tracks: [],
};

beforeEach(() => {
  transport.mockReset();
  vi.restoreAllMocks();
});

describe('idempotent spot creation', () => {
  it('replays the exact request after the first create response is lost', async () => {
    const body = { title: 'Ridge route', lat: 42.375, lng: -0.8125, summary: 'Eastern trail' };
    const seen: Array<{ url: string; method: string; body: string }> = [];
    transport.mockImplementation(async (request) => {
      seen.push({ url: request.url, method: request.method, body: await request.text() });
      if (seen.length === 1) {
        throw new TypeError('Connection lost after commit');
      }
      return Response.json(spot);
    });

    const attempt = beginSpotSave(body, { linkUrl: null, listId: null });
    expect(attempt.requestId).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    );
    const lost = await createSpot(attempt);
    expect(lost.kind).toBe('unknown');
    expect(seen).toEqual([
      {
        url: `http://trailmark.test/api/v1/spot-creations/${attempt.requestId}`,
        method: 'PUT',
        body: JSON.stringify(body),
      },
    ]);
    if (lost.kind !== 'unknown') {
      throw new Error('Expected to recover an unknown save');
    }
    expect(await createSpot(lost.attempt)).toEqual({ kind: 'saved', spot });
    expect(seen).toEqual([seen[0], seen[0]]);
  });

  it('distinguishes validation and request conflict from an unknown outcome', async () => {
    const attempt = beginSpotSave(
      { title: 'Ridge route', lat: 42.375, lng: -0.8125 },
      { linkUrl: null, listId: null },
    );
    transport
      .mockResolvedValueOnce(Response.json(null, { status: 400 }))
      .mockResolvedValueOnce(Response.json(null, { status: 409 }))
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockResolvedValueOnce(Response.json(null, { status: 502 }));
    expect(await createSpot(attempt)).toEqual({ kind: 'rejected' });
    expect(await createSpot(attempt)).toEqual({ kind: 'conflict' });
    expect(await createSpot(attempt)).toEqual({ kind: 'unsupported' });
    expect(await createSpot(attempt)).toEqual({ kind: 'unknown', attempt });
  });
});

describe('attachments for a saved spot', () => {
  it('returns the saved ID before making attachments and retries only a missing link', async () => {
    const linkUrl = 'https://routes.example/ridge';
    const listId = 'weekend-ideas';
    transport.mockResolvedValueOnce(Response.json(spot, { status: 201 }));
    const attempt = beginSpotSave(
      { title: 'Ridge route', lat: 42.375, lng: -0.8125 },
      { linkUrl, listId },
    );
    const result = await createSpot(attempt);
    expect(result).toEqual({ kind: 'saved', spot });
    expect(transport).toHaveBeenCalledTimes(1);
    if (result.kind !== 'saved') {
      throw new Error('Expected spot to save');
    }

    transport
      .mockRejectedValueOnce(new TypeError('Link response lost'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ ...spot, list_ids: [listId] }))
      .mockResolvedValueOnce(Response.json({}, { status: 201 }));

    const pending = await attachToSpot(result.spot, attempt.attachments);
    expect(pending).toEqual({ linkUrl, listId: null, gpx: null });
    expect(await retrySpotAttachments(result.spot.id, pending)).toEqual({
      linkUrl: null,
      listId: null,
      gpx: null,
    });
    expect(
      transport.mock.calls.slice(1).map(([req]) => [req.method, new URL(req.url).pathname]),
    ).toEqual([
      ['POST', '/api/v1/spots/existing-spot-id/links'],
      ['PUT', '/api/v1/lists/weekend-ideas/spots/existing-spot-id'],
      ['GET', '/api/v1/spots/existing-spot-id'],
      ['POST', '/api/v1/spots/existing-spot-id/links'],
    ]);
    const retry = transport.mock.calls[4]?.[0];
    expect(await retry?.json()).toEqual({ url: linkUrl, labels: [] });
  });

  it('keeps an existing link after a lost response and retries only the missing list', async () => {
    const linkUrl = 'https://routes.example';
    transport
      .mockResolvedValueOnce(
        Response.json({
          ...spot,
          links: [{ url: 'https://routes.example/' }],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await retrySpotAttachments(spot.id, { linkUrl, listId: 'weekend-ideas' })).toEqual({
      linkUrl: null,
      listId: null,
      gpx: null,
    });
    expect(transport.mock.calls.map(([req]) => [req.method, new URL(req.url).pathname])).toEqual([
      ['GET', '/api/v1/spots/existing-spot-id'],
      ['PUT', '/api/v1/lists/weekend-ideas/spots/existing-spot-id'],
    ]);
  });

  it('recovers a failed GPX upload without duplicating the spot and treats 409 as attached', async () => {
    const gpx = { content: '<gpx/>', filename: 'ridge.gpx', name: 'Ridge' };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));

    const first = await attachToSpot(spot, { linkUrl: null, listId: null, gpx });
    expect(first).toEqual({ linkUrl: null, listId: null, gpx });

    transport.mockResolvedValueOnce(Response.json(spot));
    const retried = await retrySpotAttachments(spot.id, first);
    expect(retried).toEqual({ linkUrl: null, listId: null, gpx: null });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('does not write attachments when reconciliation cannot read the saved spot', async () => {
    transport.mockRejectedValueOnce(new TypeError('Offline'));
    await expect(
      retrySpotAttachments(spot.id, { linkUrl: 'https://routes.example', listId: null }),
    ).rejects.toThrow('Offline');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0].method).toBe('GET');
  });
});

it('lets the user shorten an oversized draft', async () => {
  const attempt = beginSpotSave(
    { title: 'Ridge', lat: 42, lng: 1 },
    { linkUrl: null, listId: null },
  );
  transport.mockResolvedValueOnce(Response.json({ code: 'payload_too_large' }, { status: 413 }));
  expect(await createSpot(attempt)).toEqual({ kind: 'too-large' });
});

it('separates rejected attachments from requests worth retrying', async () => {
  const attachments = { linkUrl: 'ftp://example.com/route', listId: 'deleted', gpx: null };
  transport
    .mockResolvedValueOnce(Response.json({}, { status: 400 }))
    .mockResolvedValueOnce(Response.json({}, { status: 404 }));
  expect(await attachToSpot(spot, attachments)).toEqual({
    linkUrl: null,
    listId: null,
    gpx: null,
    rejected: attachments,
  });
});
