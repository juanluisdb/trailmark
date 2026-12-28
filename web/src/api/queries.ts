import { queryOptions } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { api } from './client';
import type { SpotSummary } from './client';

export type VisitFilter = 'all' | 'unvisited' | 'visited';

const spotsKey = ['spots'] as const;
const listsKey = ['lists'] as const;
const detailKey = ['spot'] as const;

export function spotQuery(id: string | null) {
  return queryOptions({
    queryKey: [...detailKey, id],
    enabled: id !== null,
    queryFn: ({ signal }) => {
      if (!id) {
        throw new Error('Choose a spot first.');
      }
      return readSpot(id, signal);
    },
  });
}

export async function readSpot(id: string, signal?: AbortSignal) {
  const { data } = await api.GET('/api/v1/spots/{id}', {
    params: { path: { id } },
    ...(signal && { signal }),
  });
  if (!data) {
    throw new Error('Could not load this spot from the server.');
  }
  return data;
}

export function spotsQuery(visitFilter: VisitFilter, listId: string | null, search: string) {
  return queryOptions({
    queryKey: [...spotsKey, visitFilter, listId, search],
    queryFn: async ({ signal }) => {
      const collected: Array<SpotSummary> = [];
      let cursor: string | undefined;
      const cursors = new Set<string>();
      do {
        const { data } = await api.GET('/api/v1/spots', {
          params: {
            query: {
              ...(visitFilter !== 'all' && { visited: visitFilter === 'visited' }),
              ...(listId && { list_id: listId }),
              ...(search && { q: search }),
              ...(cursor && { cursor }),
              limit: 2000,
            },
          },
          signal,
        });
        if (!data) {
          throw new Error('Could not load spots from the server.');
        }
        collected.push(...data.items);
        cursor = data.next_cursor ?? undefined;
        if (cursor) {
          if (cursors.has(cursor)) {
            throw new Error('The server returned a repeated pagination cursor.');
          }
          cursors.add(cursor);
        }
      } while (cursor);
      return collected;
    },
  });
}

export const listsQuery = queryOptions({
  queryKey: listsKey,
  queryFn: async ({ signal }) => {
    const { data } = await api.GET('/api/v1/lists', { signal });
    if (!data) {
      throw new Error('Could not load lists from the server.');
    }
    return data.items;
  },
});

export async function invalidateJournal(client: QueryClient, id?: string) {
  // A cold query can otherwise reuse an in-flight response from before the write.
  const keys = [spotsKey, listsKey, id === undefined ? detailKey : spotQuery(id).queryKey];
  await Promise.all(
    keys.map(async (queryKey) => {
      await client.cancelQueries({ queryKey });
      await client.invalidateQueries({ queryKey });
    }),
  );
}
