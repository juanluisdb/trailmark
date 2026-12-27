import { once } from 'node:events';
import { createServer } from 'node:http';
import { test as base, expect } from '@playwright/test';
import { startJournal } from '../tools/journal.ts';

export { expect };

// Only upstream services are synthetic. All journal reads and writes go through Axum.
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

export const test = base.extend<{ authenticated: boolean }>({
  authenticated: [false, { option: true }],
  baseURL: async ({ authenticated }, provide) => {
    const photon = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ features: [] }));
    });
    photon.listen(0, '127.0.0.1');
    await once(photon, 'listening');
    try {
      const addr = photon.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('No Photon fixture address');
      }
      const journal = await startJournal({
        photon: `http://127.0.0.1:${addr.port}/api`,
        ...(authenticated && { token: 'test-password' }),
      });
      try {
        await provide(journal.url);
      } finally {
        await journal.stop();
      }
    } finally {
      photon.close();
    }
  },
  page: async ({ page, baseURL }, provide) => {
    const errors: Array<string> = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.href === 'https://tiles.openfreemap.org/styles/liberty') {
        return route.fulfill({
          json: {
            version: 8,
            sources: {},
            glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
            layers: [{ id: 'background', type: 'background' }],
          },
        });
      }
      if (url.origin === 'https://tiles.openfreemap.org' && url.pathname.startsWith('/fonts/')) {
        return route.fulfill({ body: Buffer.alloc(0), contentType: 'application/x-protobuf' });
      }
      if (
        (url.origin === baseURL && url.pathname.startsWith('/api/v1/tiles/')) ||
        url.href.startsWith('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/')
      ) {
        return route.fulfill({ body: pixel, contentType: 'image/png' });
      }
      if (url.origin === baseURL) {
        return route.continue();
      }
      errors.push(`Unexpected network request: ${url.href}`);
      return route.abort();
    });
    await provide(page);
    expect(errors).toEqual([]);
  },
});
