import { describe, expect, it } from 'vitest';

import { defaultLabelsForUrl, formatLinkDisplay } from './links';

describe('Smart link defaults and formatting', () => {
  it('pre-selects route for Wikiloc and video for TikTok/Instagram', () => {
    expect(defaultLabelsForUrl('https://www.wikiloc.com/hiking-trails/ordesa-123')).toEqual([
      'route',
    ]);
    expect(defaultLabelsForUrl('https://loc.wiki/t/999')).toEqual(['route']);
    expect(defaultLabelsForUrl('https://www.tiktok.com/@hiker/video/123')).toEqual(['video']);
    expect(defaultLabelsForUrl('https://www.instagram.com/reel/abc/')).toEqual(['video']);
    expect(defaultLabelsForUrl('https://maps.app.goo.gl/abc')).toEqual([]);
  });

  it('prefers explicit link title and falls back to readable URL slug', () => {
    expect(
      formatLinkDisplay('https://www.wikiloc.com/hiking-trails/volta-estany-12345', 'Main loop'),
    ).toEqual({ primary: 'Main loop', host: 'wikiloc.com' });

    expect(
      formatLinkDisplay('https://www.wikiloc.com/hiking-trails/volta-estany-de-banyoles-12345'),
    ).toEqual({ primary: 'Volta estany de banyoles', host: 'wikiloc.com' });

    expect(formatLinkDisplay('https://example.com/hikes/100%-pyrenees')).toEqual({
      primary: '100% pyrenees',
      host: 'example.com',
    });
  });
});

it('preserves invalid percent escapes in URL labels', () => {
  expect(formatLinkDisplay('https://example.com/hikes/ridge-%E0%A4%A')).toEqual({
    primary: 'Ridge %E0%A4%A',
    host: 'example.com',
  });
});
