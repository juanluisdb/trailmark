import type CreateClient from 'openapi-fetch';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';

import { invalidateJournal, listsQuery, spotQuery, spotsQuery } from './queries';

const transport = vi.hoisted(() => vi.fn<(request: Request) => Promise<Response>>());
vi.mock('openapi-fetch', async (importOriginal) => {
  const { default: createClient } = await importOriginal<{ default: typeof CreateClient }>();
  const testClient: typeof createClient = (options) =>
    createClient({ ...options, baseUrl: 'http://trailmark.test', fetch: transport });
  return { default: testClient };
});

beforeEach(() => {
  transport.mockReset();
});

it('fetches every page in order and carries filters and cursor into requests', async () => {
  transport
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'ridge' }], next_cursor: 'page-2' }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'valley' }] }));

  const client = new QueryClient();
  const options = spotsQuery('done', 'weekend-ideas', 'blazing star');
  expect(await client.fetchQuery(options)).toEqual([{ id: 'ridge' }, { id: 'valley' }]);
  expect(
    transport.mock.calls.map(([req]) => Object.fromEntries(new URL(req.url).searchParams)),
  ).toEqual([
    { status: 'done', list_id: 'weekend-ideas', q: 'blazing star', limit: '2000' },
    {
      status: 'done',
      list_id: 'weekend-ideas',
      q: 'blazing star',
      limit: '2000',
      cursor: 'page-2',
    },
  ]);
});

it('cancels the abandoned filter and keeps the new result when the old transport returns late', async () => {
  let finishOldRead: ((response: Response) => void) | undefined;
  transport
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOldRead = resolve;
        }),
    )
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'newer' }] }));

  const client = new QueryClient();
  const old = spotsQuery('done', null, 'old');
  const current = spotsQuery('done', null, 'new');
  const observer = new QueryObserver(client, old);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    observer.setOptions(current);
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual([{ id: 'newer' }]));
    expect(transport.mock.calls[0]?.[0].signal.aborted).toBe(true);
    finishOldRead?.(Response.json({ items: [{ id: 'abandoned' }] }));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(observer.getCurrentResult().data).toEqual([{ id: 'newer' }]);
    expect(client.getQueryData(old.queryKey)).toBeUndefined();
  } finally {
    unsubscribe();
  }
});

it('invalidates cached spot filters, lists and the affected detail together', async () => {
  const client = new QueryClient();
  const all = spotsQuery('all', null, '').queryKey;
  const filtered = spotsQuery('done', 'weekend-ideas', 'ridge').queryKey;
  const affected = spotQuery('changed').queryKey;
  const unrelated = spotQuery('unrelated').queryKey;
  const detail = {
    title: 'Ridge',
    lat: 42.375,
    lng: -0.8125,
    status: 'done' as const,
    created_at: '2026-03-01T10:16:00Z',
    updated_at: '2026-03-01T10:16:00Z',
    links: [],
    list_ids: [],
    tracks: [],
    visits: [],
  };
  client.setQueryData(all, []);
  client.setQueryData(filtered, []);
  client.setQueryData(listsQuery.queryKey, []);
  client.setQueryData(affected, { ...detail, id: 'changed' });
  client.setQueryData(unrelated, { ...detail, id: 'unrelated' });

  await invalidateJournal(client, 'changed');

  expect(client.getQueryState(all)?.isInvalidated).toBe(true);
  expect(client.getQueryState(filtered)?.isInvalidated).toBe(true);
  expect(client.getQueryState(listsQuery.queryKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(affected)?.isInvalidated).toBe(true);
  expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
});

it('retains the saved detail when a refresh fails after a write', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const selected = spotQuery('saved');
  const saved = {
    id: 'saved',
    title: 'Ridge',
    lat: 42.375,
    lng: -0.8125,
    status: 'want_to_go' as const,
    created_at: '2026-03-01T10:16:00Z',
    updated_at: '2026-03-01T10:16:00Z',
    links: [],
    list_ids: [],
    tracks: [],
    visits: [],
  };
  client.setQueryData(selected.queryKey, saved);
  transport
    .mockResolvedValueOnce(Response.json(saved))
    .mockRejectedValueOnce(new TypeError('Refresh failed'));
  const observer = new QueryObserver(client, selected);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));

    await expect(invalidateJournal(client, 'saved')).resolves.toBeUndefined();

    expect(observer.getCurrentResult()).toMatchObject({ isRefetchError: true, data: saved });
    expect(transport.mock.calls.map(([request]) => new URL(request.url).pathname)).toEqual([
      '/api/v1/spots/saved',
      '/api/v1/spots/saved',
    ]);
  } finally {
    unsubscribe();
  }
});

it('continues past 25 pages and rejects a repeated cursor instead of serving a partial journal', async () => {
  for (let page = 1; page <= 26; page++) {
    transport.mockResolvedValueOnce(
      Response.json({
        items: [{ id: String(page) }],
        next_cursor: page < 26 ? String(page) : null,
      }),
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const all = spotsQuery('all', null, '');
  expect(await client.fetchQuery(all)).toHaveLength(26);
  transport.mockImplementation(async () => Response.json({ items: [], next_cursor: 'same' }));
  await expect(client.fetchQuery(all)).rejects.toThrow('cursor');
  expect(client.getQueryData(all.queryKey)).toHaveLength(26);
});

it('replaces a pending first read after a write even if the old response arrives last', async () => {
  let deliver: ((result: Response) => void) | undefined;
  const stale = new Promise<Response>((resolve) => {
    deliver = resolve;
  });
  transport
    .mockReturnValueOnce(stale)
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'created' }] }));
  const client = new QueryClient();
  const options = spotsQuery('all', null, '');
  const observer = new QueryObserver(client, options);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    const refresh = invalidateJournal(client);
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
    await refresh;
    deliver?.(Response.json({ items: [] }));
    await stale;
    expect(transport.mock.calls[0]?.[0].signal.aborted).toBe(true);
    expect(client.getQueryData(options.queryKey)).toEqual([{ id: 'created' }]);
  } finally {
    unsubscribe();
  }
});
