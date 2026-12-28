import type CreateClient from 'openapi-fetch';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SpotDetail } from './client';
import {
  attachToSpot,
  beginSpotSave,
  clearPendingSpotSave,
  createSpot,
  loadPendingSpotSave,
  persistPendingSpotSave,
  retrySpotAttachments,
} from './saveSpot';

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

describe('idempotent composite spot creation', () => {
  it('replays the exact composite payload including list_ids and links after a lost response', async () => {
    const body = {
      title: 'Ridge route',
      lat: 42.375,
      lng: -0.8125,
      summary: 'Eastern trail',
      list_ids: ['weekend-ideas'],
      links: [{ url: 'https://routes.example/ridge', labels: ['route'] }],
    };
    const seen: Array<{ url: string; method: string; body: string }> = [];
    transport.mockImplementation(async (request) => {
      seen.push({ url: request.url, method: request.method, body: await request.text() });
      if (seen.length === 1) {
        throw new TypeError('Connection lost after commit');
      }
      return Response.json(spot);
    });

    const attempt = beginSpotSave(body);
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

  it('distinguishes validation, missing list, conflict, and unsupported server from unknown', async () => {
    const attempt = beginSpotSave({ title: 'Ridge route', lat: 42.375, lng: -0.8125 });
    transport
      .mockResolvedValueOnce(
        Response.json({ code: 'validation_error', message: 'bad link' }, { status: 400 }),
      )
      .mockResolvedValueOnce(
        Response.json({ code: 'not_found', message: 'list missing' }, { status: 404 }),
      )
      .mockResolvedValueOnce(
        Response.json({ code: 'not_found', message: 'endpoint not found' }, { status: 404 }),
      )
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockResolvedValueOnce(Response.json(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json(null, { status: 502 }));
    expect(await createSpot(attempt)).toEqual({ kind: 'rejected', message: 'bad link' });
    expect(await createSpot(attempt)).toEqual({ kind: 'rejected', message: 'list missing' });
    expect(await createSpot(attempt)).toEqual({ kind: 'unsupported' });
    expect(await createSpot(attempt)).toEqual({ kind: 'unsupported' });
    expect(await createSpot(attempt)).toEqual({ kind: 'conflict' });
    expect(await createSpot(attempt)).toEqual({ kind: 'unknown', attempt });
  });

  it('flags dropped initial lists or links on 201 from an older server but not on 200 replay', async () => {
    const attempt = beginSpotSave({
      title: 'Ridge route',
      lat: 42.375,
      lng: -0.8125,
      list_ids: ['weekend-ideas'],
      links: [{ url: 'https://routes.example/ridge', labels: ['route'] }],
    });
    transport
      .mockResolvedValueOnce(Response.json(spot, { status: 201 }))
      .mockResolvedValueOnce(Response.json(spot, { status: 200 }));
    expect(await createSpot(attempt)).toEqual({ kind: 'saved', spot, droppedFields: true });
    expect(await createSpot(attempt)).toEqual({ kind: 'saved', spot });
  });

  it('lets the user shorten an oversized draft', async () => {
    const attempt = beginSpotSave({ title: 'Ridge', lat: 42, lng: 1 });
    transport.mockResolvedValueOnce(Response.json({ code: 'payload_too_large' }, { status: 413 }));
    expect(await createSpot(attempt)).toEqual({ kind: 'too-large' });
  });
});

describe('GPX attachment recovery for a saved spot', () => {
  it('recovers a failed GPX upload without duplicating the spot and treats 409 as attached', async () => {
    const gpx = { content: '<gpx/>', filename: 'ridge.gpx', name: 'Ridge' };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));

    const first = await attachToSpot(spot, { gpx });
    expect(first).toEqual({ gpx });

    transport.mockResolvedValueOnce(Response.json(spot));
    const retried = await retrySpotAttachments(spot.id, first);
    expect(retried).toEqual({ gpx: null });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('separates rejected GPX uploads from requests worth retrying', async () => {
    const gpx = { content: '<bad/>', filename: 'bad.gpx', name: 'Bad' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 400 }));
    expect(await attachToSpot(spot, { gpx })).toEqual({
      gpx: null,
      rejected: { gpx },
    });
  });

  it('does not upload when reconciliation cannot read the saved spot', async () => {
    transport.mockRejectedValueOnce(new TypeError('Offline'));
    await expect(
      retrySpotAttachments(spot.id, { gpx: { content: '<gpx/>', filename: 'a.gpx' } }),
    ).rejects.toThrow('Offline');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0].method).toBe('GET');
  });
});

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe('pending spot save persistence', () => {
  it('round-trips a composite save attempt and tracks whether GPX must be re-attached', () => {
    const storage = createMemoryStorage();
    const attempt = beginSpotSave(
      {
        title: 'Ridge route',
        location_label: 'Pyrenees',
        lat: 42.375,
        lng: -0.8125,
        summary: 'Eastern trail',
        list_ids: ['weekend-ideas'],
        links: [{ url: 'https://routes.example/ridge', labels: ['route'] }],
      },
      { gpx: { content: '<gpx/>', filename: 'ridge.gpx', name: 'Ridge route' } },
    );

    persistPendingSpotSave(attempt, storage);
    expect(loadPendingSpotSave(storage)).toEqual({
      requestId: attempt.requestId,
      body: attempt.body,
      attachments: { gpx: null },
      hadGpxBeforeReload: true,
    });

    clearPendingSpotSave(storage);
    expect(loadPendingSpotSave(storage)).toBeNull();
  });

  it('clears corrupt or schema-invalid persisted payloads and returns null', () => {
    const storage = createMemoryStorage();
    const invalidPayloads = [
      '{not-json',
      JSON.stringify({
        version: 2,
        requestId: '6f932cec-31ea-4dc9-b558-f550b9a404a7',
        body: { title: 'X', lat: 1, lng: 2 },
      }),
      JSON.stringify({ version: 1, requestId: 'not-a-uuid', body: { title: 'X', lat: 1, lng: 2 } }),
      JSON.stringify({
        version: 1,
        requestId: '6f932cec-31ea-4dc9-b558-f550b9a404a7',
        body: { title: '', lat: 42, lng: 2 },
      }),
      JSON.stringify({
        version: 1,
        requestId: '6f932cec-31ea-4dc9-b558-f550b9a404a7',
        body: { title: 'X', lat: '42', lng: 2 },
      }),
      JSON.stringify({
        version: 1,
        requestId: '6f932cec-31ea-4dc9-b558-f550b9a404a7',
        body: { title: 'X', lat: 42, lng: 2, list_ids: [123] },
      }),
      JSON.stringify({
        version: 1,
        requestId: '6f932cec-31ea-4dc9-b558-f550b9a404a7',
        body: { title: 'X', lat: 42, lng: 2, links: [{ url: 42 }] },
      }),
      JSON.stringify({
        version: 1,
        requestId: '6f932cec-31ea-4dc9-b558-f550b9a404a7',
        body: { title: 'X', lat: 42, lng: 2 },
        hadGpx: 'yes',
      }),
    ];
    for (const raw of invalidPayloads) {
      storage.setItem('trailmark.pendingSpotSave.v1', raw);
      expect(loadPendingSpotSave(storage)).toBeNull();
      expect(storage.length).toBe(0);
    }
  });
});
