import type { SpotDetail, SpotSummary } from '../src/api/client.ts';
import { expect, test } from './fixtures.ts';

const SYNTHETIC_LOOP_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TrailmarkTest">
  <wpt lat="42.2400" lon="1.7030"><ele>1650</ele><name>Refugi Trailhead</name><desc>Free parking</desc></wpt>
  <trk>
    <name>Pedraforca Synthetic Loop</name>
    <trkseg>
      <trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt>
      <trkpt lat="42.2450" lon="1.7070"><ele>1980</ele></trkpt>
      <trkpt lat="42.2490" lon="1.7040"><ele>2320</ele></trkpt>
      <trkpt lat="42.2440" lon="1.7010"><ele>1950</ele></trkpt>
      <trkpt lat="42.2402" lon="1.7031"><ele>1655</ele></trkpt>
    </trkseg>
  </trk>
</gpx>
`;

const SYNTHETIC_VARIANT_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TrailmarkTest">
  <trk>
    <name>Short Ridge Out and Back</name>
    <trkseg>
      <trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt>
      <trkpt lat="42.2460" lon="1.7090"><ele>2050</ele></trkpt>
    </trkseg>
  </trk>
</gpx>
`;

test('imports a GPX route as a new hike, persists across reload, and downloads lossless bytes', async ({
  page,
  request,
}) => {
  await page.goto('/');

  const fileChooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import GPX file' }).click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles({
    name: 'pedraforca_loop.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(SYNTHETIC_LOOP_GPX, 'utf8'),
  });

  const draft = page.getByRole('form', { name: 'Save new spot' });
  await expect(draft.getByLabel('Spot title')).toHaveValue('Pedraforca Synthetic Loop');
  await expect(draft.getByText('Loop', { exact: true })).toBeVisible();

  const trackUpload = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      /\/api\/v1\/spots\/[^/]+\/tracks/.test(new URL(response.url()).pathname),
  );
  await draft.getByRole('button', { name: 'Save as new hike', exact: true }).click();
  const uploaded = await trackUpload;
  expect(uploaded.status()).toBe(201);

  await expect(page.getByRole('heading', { name: 'Pedraforca Synthetic Loop' })).toBeVisible();
  const routesRegion = page.getByRole('region', { name: 'GPX routes' });
  await expect(routesRegion.getByRole('img', { name: 'Route elevation profile' })).toBeVisible();
  await expect(routesRegion.getByText(/1 waypoint/)).toBeVisible();

  await page.reload();
  const panel = page.getByRole('complementary', { name: 'Saved hiking spots' });
  const spotButton = panel.getByRole('button', { name: /Pedraforca Synthetic Loop/ });
  await expect(spotButton).toBeVisible();
  await expect(spotButton).toContainText('km');

  const tracksToggle = page.getByRole('button', { name: 'Tracks', exact: true });
  await tracksToggle.click();
  await expect(tracksToggle).toHaveAttribute('aria-pressed', 'true');

  await spotButton.click();
  await expect(routesRegion.getByRole('img', { name: 'Route elevation profile' })).toBeVisible();

  const downloadLink = routesRegion.getByRole('link', { name: /Download/ });
  const href = await downloadLink.getAttribute('href');
  expect(href).toMatch(/^\/api\/v1\/tracks\/.+\/gpx$/);
  const downloaded = await request.get(href ?? '');
  expect(downloaded.status()).toBe(200);
  expect(downloaded.headers()['content-type']).toContain('application/gpx+xml');
  expect(await downloaded.text()).toBe(SYNTHETIC_LOOP_GPX);
});

test('suggests a nearby spot on GPX import, attaches multiple variants, renames, and logs route-linked visits', async ({
  page,
  request,
}) => {
  const createResp = await request.post('/api/v1/spots', {
    data: { title: 'Pedraforca Base', lat: 42.2405, lng: 1.7034 },
  });
  expect(createResp.status()).toBe(201);
  const seeded: SpotDetail = await createResp.json();

  await page.goto('/');
  await expect(page.getByRole('button', { name: /Pedraforca Base/ })).toBeVisible();

  const fileChooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import GPX file' }).click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles({
    name: 'pedraforca_loop.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(SYNTHETIC_LOOP_GPX, 'utf8'),
  });

  const attachPill = page.getByRole('button', { name: /Attach to “Pedraforca Base”/ });
  await expect(attachPill).toBeVisible();
  await attachPill.click();

  await expect(page.getByRole('heading', { name: 'Pedraforca Base' })).toBeVisible();
  const routesRegion = page.getByRole('region', { name: 'GPX routes' });
  await expect(routesRegion.getByText('Pedraforca Synthetic Loop')).toBeVisible();

  // Confirm no duplicate spot was created.
  const listResp = await request.get('/api/v1/spots');
  const listData: { items: Array<SpotSummary> } = await listResp.json();
  expect(listData.items.map((s) => s.id)).toEqual([seeded.id]);

  // Attach a second variant directly from the Hero Route Card.
  const secondChooserPromise = page.waitForEvent('filechooser');
  await routesRegion.getByRole('button', { name: 'Add GPX' }).click();
  const secondChooser = await secondChooserPromise;
  await secondChooser.setFiles({
    name: 'short_ridge.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(SYNTHETIC_VARIANT_GPX, 'utf8'),
  });

  const tabs = routesRegion.getByRole('tablist', { name: 'Track variants' });
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  await expect(tabs.getByRole('tab', { name: /Short Ridge Out and Back/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // Rename the active track variant and confirm it persists.
  await routesRegion.getByRole('button', { name: 'Rename Short Ridge Out and Back' }).click();
  await routesRegion.getByLabel('Track name').fill('East Ridge Express');
  await routesRegion.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(tabs.getByRole('tab', { name: /East Ridge Express/ })).toBeVisible();

  // Log a visit specifically on East Ridge Express and verify only that route shows Hiked.
  const journal = page.getByRole('region', { name: 'Visit journal' });
  await journal.getByRole('button', { name: 'Log visit' }).click();
  await expect(
    journal
      .getByRole('group', { name: 'Route hiked' })
      .getByRole('button', { name: 'East Ridge Express' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await journal.getByLabel('Private journal notes').fill('Crisp morning ridge');
  await journal.getByRole('button', { name: 'Save visit' }).click();
  await expect(routesRegion.getByText(/· Hiked/)).toBeVisible();
  await expect(journal.getByRole('button', { name: 'East Ridge Express' })).toBeVisible();

  const detailResp = await request.get(`/api/v1/spots/${seeded.id}`);
  const detail: SpotDetail = await detailResp.json();
  const eastTrack = detail.tracks.find((t) => t.name === 'East Ridge Express');
  expect(eastTrack).toBeDefined();
  expect(detail.visits).toHaveLength(1);
  expect(detail.visits[0]?.track_id).toBe(eastTrack?.id);
});

test('marks a spot visited in one tap with Been here', async ({ page, request }) => {
  const createResp = await request.post('/api/v1/spots', {
    data: { title: 'Banyoles Lake', lat: 42.126, lng: 2.755 },
  });
  expect(createResp.status()).toBe(201);
  const seeded: SpotDetail = await createResp.json();

  await page.goto('/');
  await page.getByRole('button', { name: /Banyoles Lake/ }).click();
  await page.getByRole('button', { name: 'Been here' }).click();
  await expect(page.getByText('Visited', { exact: true }).first()).toBeVisible();

  const detailResp = await request.get(`/api/v1/spots/${seeded.id}`);
  const detail: SpotDetail = await detailResp.json();
  expect(detail.visits).toHaveLength(1);
  expect(detail.visits[0]?.visited_on).toBeNull();

  // Undo reverts the spot to unvisited
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Been here' })).toBeVisible();
  const afterUndoResp = await request.get(`/api/v1/spots/${seeded.id}`);
  const afterUndo: SpotDetail = await afterUndoResp.json();
  expect(afterUndo.visits).toHaveLength(0);
});

test('nearby spot suggestion ignores active sidebar filter', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Visited', exact: true }).click();
  await expect(page.getByText('No matching spots')).toBeVisible();

  // Seed spot after switching to Visited so the cached unfiltered query is stale
  const createResp = await request.post('/api/v1/spots', {
    data: { title: 'Pedraforca Summit', lat: 42.2389, lng: 1.7031 },
  });
  expect(createResp.status()).toBe(201);

  const fileChooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import GPX file' }).click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles({
    name: 'pedraforca.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(SYNTHETIC_LOOP_GPX, 'utf8'),
  });

  await expect(page.getByRole('button', { name: /Pedraforca Summit/ })).toBeVisible();
});

test('mobile viewport opens route detail at half-sheet with map unobstructed and search hidden', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });

  const createResp = await request.post('/api/v1/spots', {
    data: { title: 'Pedraforca Mobile', lat: 42.24, lng: 1.703 },
  });
  expect(createResp.status()).toBe(201);
  const seeded: SpotDetail = await createResp.json();

  const uploadResp = await request.post(`/api/v1/spots/${seeded.id}/tracks`, {
    headers: { 'content-type': 'application/gpx+xml' },
    data: SYNTHETIC_LOOP_GPX,
  });
  expect(uploadResp.status()).toBe(201);

  await page.goto('/');

  // Starts at peek on mobile with search visible and unclipped header.
  const sheet = page.getByRole('complementary', { name: 'Saved hiking spots' });
  await expect(sheet).toHaveAttribute('data-sheet-level', 'peek');
  await expect(page.getByRole('combobox', { name: /Search a place/i })).toBeVisible();
  const headerBox = await sheet.locator('header').boundingBox();
  expect(headerBox).not.toBeNull();
  expect(headerBox!.y + headerBox!.height).toBeLessThanOrEqual(844);

  // Drag handle upward to expand from peek to half.
  const handle = page.getByRole('button', { name: 'Expand spots sheet' });
  const handleBox = await handle.boundingBox();
  expect(handleBox).not.toBeNull();
  const hx = handleBox!.x + handleBox!.width / 2;
  const hy = handleBox!.y + handleBox!.height / 2;
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx, hy - 220, { steps: 6 });
  await page.mouse.up();
  await expect(sheet).toHaveAttribute('data-sheet-level', 'half');
  await sheet.getByRole('button', { name: /Pedraforca Mobile/ }).click();

  // Detail opens at half-height, hides top search bar, shows Fit route button, and displays elevation profile.
  await expect(sheet).toHaveAttribute('data-sheet-level', 'half');
  await expect(page.getByRole('combobox', { name: /Search a place/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Fit route' })).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'GPX routes' })
      .getByRole('img', { name: 'Route elevation profile' }),
  ).toBeVisible();

  // Top edge of the half-sheet leaves generous unobscured map space above.
  await expect.poll(async () => (await sheet.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(420);

  // Tapping handle cycles half -> full -> half, and closing detail returns to peek.
  await page.getByRole('button', { name: 'Expand spots sheet to full height' }).click();
  await expect(sheet).toHaveAttribute('data-sheet-level', 'full');
  await page.getByRole('button', { name: 'Collapse spots sheet to half height' }).click();
  await expect(sheet).toHaveAttribute('data-sheet-level', 'half');
  await page.getByRole('button', { name: 'Spots', exact: true }).click();
  await expect(sheet).toHaveAttribute('data-sheet-level', 'peek');
});
