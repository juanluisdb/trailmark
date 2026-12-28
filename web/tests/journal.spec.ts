import type { APIRequestContext, Page } from '@playwright/test';

import type { List, SpotDetail, SpotSummary } from '../src/api/client.ts';
import { expect, test } from './fixtures.ts';

const spotsPath = '/api/v1/spots';
const creationPath = /\/api\/v1\/spot-creations\/[^/?]+$/;

async function dropPin(page: Page, title: string) {
  const canvas = page
    .getByRole('region', { name: 'Interactive hiking spots map' })
    .locator('canvas.maplibregl-canvas');
  await expect(canvas).toBeVisible();
  const bounds = await canvas.boundingBox();
  if (!bounds) {
    throw new Error('The map canvas has no clickable bounds.');
  }
  await canvas.click({
    position: { x: Math.floor(bounds.width * 0.75), y: Math.floor(bounds.height * 0.5) },
  });
  const draft = page.getByRole('form', { name: 'Save new spot' });
  await draft.getByLabel('Spot title').fill(title);
  return draft;
}

async function getSpot(request: APIRequestContext, id: string): Promise<SpotDetail> {
  const response = await request.get(`${spotsPath}/${id}`);
  await expect(response).toBeOK();
  const spot: SpotDetail = await response.json();
  return spot;
}

async function getSpots(
  request: APIRequestContext,
  params?: Record<string, string>,
): Promise<Array<SpotSummary>> {
  const response = await request.get(spotsPath, params ? { params } : {});
  await expect(response).toBeOK();
  const result: { items: Array<SpotSummary> } = await response.json();
  return result.items;
}

test('logs a visit on a map pin and finds the same Visited spot by its private note after reload', async ({
  page,
  request,
}) => {
  const title = 'Granite Saddle';
  const unrelatedTitle = 'Cedar Overlook';
  const note = 'Blue waxcap beside the cairn';
  const visitedOn = '2025-02-14';

  await page.goto('/');
  const draft = await dropPin(page, title);
  const createdResponse = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && creationPath.test(response.url()),
  );
  await draft.getByRole('button', { name: 'Save spot', exact: true }).click();
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  const { id }: SpotDetail = await created.json();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  const journal = page.getByRole('region', { name: 'Visit journal' });
  await journal.getByRole('button', { name: 'Log visit' }).click();
  await journal.getByLabel('Date', { exact: true }).fill(visitedOn);
  await journal.getByRole('button', { name: '4 stars', exact: true }).click();
  await journal.getByLabel('Private journal notes').fill(note);
  await journal.getByRole('button', { name: 'Save visit' }).click();
  await expect(journal.getByText(note, { exact: true })).toBeVisible();

  const unrelated = await request.post(spotsPath, {
    data: { title: unrelatedTitle, lat: 41.5, lng: 2.25 },
  });
  expect(unrelated.status()).toBe(201);
  const unrelatedSpot: SpotDetail = await unrelated.json();
  const unrelatedVisit = await request.post(`${spotsPath}/${unrelatedSpot.id}/visits`, {
    data: {},
  });
  expect(unrelatedVisit.status()).toBe(201);

  await page.reload();
  const panel = page.getByRole('complementary', { name: 'Saved hiking spots' });
  const visitedFilter = panel
    .getByRole('group', { name: 'Filter by visit status' })
    .getByRole('button', {
      name: 'Visited',
      exact: true,
    });
  const savedSpot = panel.getByRole('button', { name: new RegExp(title) });
  const unrelatedSpotBtn = panel.getByRole('button', { name: new RegExp(unrelatedTitle) });
  await visitedFilter.click();
  await expect(visitedFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(savedSpot).toBeVisible();
  await expect(unrelatedSpotBtn).toBeVisible();

  const filterResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === 'GET' &&
      url.pathname === spotsPath &&
      url.searchParams.get('q') === 'waxcap' &&
      url.searchParams.get('visited') === 'true'
    );
  });
  await panel.getByLabel('Filter saved spots, regions, and visit notes').fill('waxcap');
  expect((await filterResponse).status()).toBe(200);
  await expect(savedSpot).toBeVisible();
  await expect(unrelatedSpotBtn).toHaveCount(0);

  const detailResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === `${spotsPath}/${id}`,
  );
  await savedSpot.click();
  expect((await detailResponse).status()).toBe(200);
  await expect(panel.getByRole('heading', { name: title })).toBeVisible();
  await expect(panel.getByText('Visited', { exact: true })).toBeVisible();
  await expect(journal.getByText(note, { exact: true })).toBeVisible();

  const persisted = await getSpot(request, id);
  expect(persisted).toMatchObject({ id, title });
  expect(persisted.visits).toEqual([
    expect.objectContaining({ spot_id: id, visited_on: visitedOn, rating: 4, notes: note }),
  ]);
  const matching = await getSpots(request, { visited: 'true', q: 'waxcap' });
  expect(matching.map((spot) => spot.id)).toEqual([id]);
});

test('retrying a committed save whose response was lost recovers one spot with the same key', async ({
  page,
  request,
}) => {
  const title = 'Windward Pass';
  const attempts: Array<{ url: string; body: string | null }> = [];
  let committed: SpotDetail | undefined;
  await page.route(creationPath, async (route) => {
    const save = route.request();
    attempts.push({ url: save.url(), body: save.postData() });
    if (attempts.length === 1) {
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      committed = await response.json();
      await route.abort();
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  const draft = await dropPin(page, title);
  await draft.getByRole('button', { name: 'Save spot', exact: true }).click();
  await expect(draft.getByRole('alert')).toHaveText(
    'The server may have saved this spot. Retry to recover the same save.',
  );
  await expect(draft.getByLabel('Spot title')).toBeDisabled();
  await expect(draft.getByLabel('Spot title')).toHaveValue(title);
  const beforeRetry = await getSpots(request);
  expect(beforeRetry).toEqual([expect.objectContaining({ id: committed?.id, title })]);

  const replayResponse = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && creationPath.test(response.url()),
  );
  await draft.getByRole('button', { name: 'Retry save' }).click();
  const replay = await replayResponse;
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toMatchObject({ id: committed?.id, title });
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(draft).toHaveCount(0);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(await getSpots(request)).toEqual(beforeRetry);
});

test('retrying a committed save after a full page reload recovers one spot with the same key', async ({
  page,
  request,
}) => {
  const title = 'Mist Ridge';
  const listName = 'Reload Recovery';
  const linkUrl = 'https://example.com/mist-ridge';
  const listResponse = await request.post('/api/v1/lists', { data: { name: listName } });
  expect(listResponse.status()).toBe(201);
  const list: List = await listResponse.json();

  const attempts: Array<{ url: string; body: string | null }> = [];
  let committed: SpotDetail | undefined;
  await page.route(creationPath, async (route) => {
    const save = route.request();
    attempts.push({ url: save.url(), body: save.postData() });
    if (attempts.length === 1) {
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      committed = await response.json();
      await route.abort();
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await page.getByRole('button', { name: new RegExp(listName) }).click();
  const draft = await dropPin(page, title);
  await draft.getByLabel('Optional link').fill(linkUrl);
  await draft.getByRole('button', { name: 'Save spot', exact: true }).click();
  await expect(draft.getByRole('alert')).toHaveText(
    'The server may have saved this spot. Retry to recover the same save.',
  );

  await page.reload();

  const recoveredDraft = page.getByRole('form', { name: 'Save new spot' });
  await expect(recoveredDraft.getByRole('alert')).toHaveText(
    'The server may have saved this spot. Retry to recover the same save.',
  );
  await expect(recoveredDraft.getByLabel('Spot title')).toBeDisabled();
  await expect(recoveredDraft.getByLabel('Spot title')).toHaveValue(title);
  await expect(recoveredDraft.getByLabel('Optional link')).toHaveValue(linkUrl);

  const replayResponse = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && creationPath.test(response.url()),
  );
  await recoveredDraft.getByRole('button', { name: 'Retry save' }).click();
  const replay = await replayResponse;
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toMatchObject({
    id: committed?.id,
    title,
    list_ids: [list.id],
    links: [expect.objectContaining({ url: linkUrl })],
  });
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(recoveredDraft).toHaveCount(0);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(await getSpots(request)).toEqual([expect.objectContaining({ id: committed?.id, title })]);

  await page.reload();
  await expect(page.getByRole('form', { name: 'Save new spot' })).toHaveCount(0);
});

test('discarding an unconfirmed draft clears recovery state across page reload', async ({
  page,
}) => {
  await page.route(creationPath, async (route) => {
    await route.abort();
  });

  await page.goto('/');
  const draft = await dropPin(page, 'Discarded Ridge');
  await draft.getByRole('button', { name: 'Save spot', exact: true }).click();
  await expect(draft.getByRole('button', { name: 'Discard draft' })).toBeVisible();
  await draft.getByRole('button', { name: 'Discard draft' }).click();
  await expect(draft).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('form', { name: 'Save new spot' })).toHaveCount(0);
});

test('saves a spot with list and link atomically in one PUT without extra attachment calls', async ({
  page,
  request,
}) => {
  const title = 'Larch Traverse';
  const listName = 'Autumn outings';
  const linkUrl = 'https://example.com/larch-traverse';
  const listResponse = await request.post('/api/v1/lists', { data: { name: listName } });
  expect(listResponse.status()).toBe(201);
  const list: List = await listResponse.json();

  const creationUrls: Array<string> = [];
  await page.route(creationPath, async (route) => {
    creationUrls.push(route.request().url());
    await route.continue();
  });
  const extraAttachmentCalls: Array<string> = [];
  await page.route(
    /\/api\/v1\/(spots\/[^/]+\/links|lists\/[^/]+\/spots\/[^/]+)$/,
    async (route) => {
      extraAttachmentCalls.push(new URL(route.request().url()).pathname);
      await route.continue();
    },
  );

  await page.goto('/');
  await page.getByRole('button', { name: new RegExp(listName) }).click();
  const draft = await dropPin(page, title);
  await expect(draft.getByText(listName, { exact: true })).toBeVisible();
  await draft.getByLabel('Optional link').fill(linkUrl);
  await draft.getByRole('button', { name: 'Save spot', exact: true }).click();

  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Larch traverse', exact: true })).toHaveAttribute(
    'href',
    linkUrl,
  );
  expect(creationUrls).toHaveLength(1);
  expect(extraAttachmentCalls).toEqual([]);

  const spots = await getSpots(request);
  expect(spots).toEqual([expect.objectContaining({ title })]);
  const spot = spots[0];
  if (!spot) {
    throw new Error('The spot was missing after saving with list and link.');
  }
  expect(await getSpot(request, spot.id)).toMatchObject({
    list_ids: [list.id],
    links: [expect.objectContaining({ spot_id: spot.id, url: linkUrl })],
  });
});

test('switching to Topo requests a regional raster tile and an external Terrarium elevation tile', async ({
  page,
}) => {
  await page.goto('/');
  const view = page.getByRole('group', { name: 'Map view' });
  await expect(view.getByRole('button', { name: 'Map', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const regionalTile = page.waitForRequest((request) =>
    /^\/api\/v1\/tiles\/topo\/\d+\/\d+\/\d+$/.test(new URL(request.url()).pathname),
  );
  const externalTile = page.waitForRequest(
    /^https:\/\/s3\.amazonaws\.com\/elevation-tiles-prod\/terrarium\/\d+\/\d+\/\d+\.png$/,
  );
  const topo = view.getByRole('button', { name: 'Topo', exact: true });
  await topo.click();
  await expect(topo).toHaveAttribute('aria-pressed', 'true');
  await Promise.all([regionalTile, externalTile]);
});

test.describe('locked journal', () => {
  test.use({ authenticated: true });

  test('a lost unlock response restores the submit button and allows retrying', async ({
    page,
  }) => {
    const session = /\/api\/v1\/auth\/session$/;
    await page.route(
      session,
      async (route) => {
        const response = await route.fetch();
        expect(response.status()).toBe(204);
        await route.abort();
      },
      { times: 1 },
    );
    await page.goto('/');
    const token = page.getByLabel('Access token');
    const unlock = page.getByRole('button', { name: 'Unlock map', exact: true });
    await token.fill('test-password');
    await unlock.click();
    await expect(page.getByRole('alert')).toHaveText(
      'Could not reach Trailmark. Check your connection and try again.',
    );
    await expect(unlock).toBeEnabled();
    await expect(token).toHaveValue('test-password');

    await unlock.click();
    await expect(page.getByRole('region', { name: 'Interactive hiking spots map' })).toBeVisible();
    await expect(unlock).toHaveCount(0);
  });
});

test('a slow GPX upload does not block the saved map or navigation and retries cleanly', async ({
  page,
}) => {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1"><trk><name>Windy Gap</name><trkseg><trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt><trkpt lat="42.2450" lon="1.7070"><ele>1980</ele></trkpt></trkseg></trk></gpx>`;
  let release: (() => void) | undefined;
  let attempts = 0;
  const trackGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/v1\/spots\/[^/]+\/tracks/, async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await trackGate;
      await route.abort();
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  const fileChooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import GPX file' }).click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles({
    name: 'windy_gap.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(gpx, 'utf8'),
  });

  const started = page.waitForRequest(/\/api\/v1\/spots\/[^/]+\/tracks/);
  await page.getByRole('button', { name: 'Save as new hike' }).click();
  await started;
  try {
    await page.getByRole('button', { name: 'Spots', exact: true }).click();
    await page.getByRole('button', { name: /Windy Gap/ }).click();
    await expect(page.getByRole('heading', { name: 'Windy Gap' })).toBeVisible();
    await expect(page.getByText('Spot saved. Adding attachments…')).toBeVisible();
  } finally {
    release?.();
  }

  await expect(page.getByText('Spot saved. GPX route still pending.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry attachments' }).click();
  await expect(page.getByRole('button', { name: 'Retry attachments' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'GPX routes' })).toContainText('Windy Gap');
});

test('pasting a Google Maps link without coordinates prefills place search and attaches the link on selection', async ({
  page,
}) => {
  const expandedUrl = 'https://www.google.com/maps/place/Pine+Refuge/data=!4m2!3m1!1s0x1:0x2';
  await page.route(/\/api\/v1\/resolve-url$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'needs_location',
        suggested_title: 'Pine Refuge',
        search_query: 'Valley Road, Alpine Village',
        resolved_url: expandedUrl,
      }),
    });
  });
  await page.route(/\/api\/v1\/geocode\?/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            title: 'Alpine Village',
            subtitle: 'Valley Road, Alpine Village',
            lat: 42.12,
            lng: 2.75,
          },
        ],
      }),
    });
  });

  await page.goto('/');
  const searchInput = page.getByLabel('Search a place or paste a Google Maps URL');
  await searchInput.fill('https://maps.app.goo.gl/SyntheticPin123');
  await page.getByRole('button', { name: 'Locate', exact: true }).click();

  await expect(searchInput).toHaveValue('Valley Road, Alpine Village');
  await expect(page.getByRole('status')).toContainText('Pine Refuge');
  const suggestion = page.getByRole('option', { name: /Alpine Village/ });
  await expect(suggestion).toBeVisible();
  await suggestion.click();

  const draft = page.getByRole('form', { name: 'Save new spot' });
  await expect(draft.getByLabel('Spot title')).toHaveValue('Pine Refuge');
  await expect(draft.getByLabel('Optional link')).toHaveValue(expandedUrl);
});
