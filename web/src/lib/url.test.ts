import { describe, expect, it } from 'vitest';

import { looksLikeGoogleMapsUrl, normalizeGoogleMapsUrl } from './url';

describe('Google Maps URL helper', () => {
  it('recognizes standard and short Google Maps links and rejects non-maps URLs', () => {
    expect(looksLikeGoogleMapsUrl('https://maps.app.goo.gl/abc123')).toBe(true);
    expect(looksLikeGoogleMapsUrl('https://www.google.es/maps/place/Ordesa')).toBe(true);
    expect(looksLikeGoogleMapsUrl('http://maps.google.com/?q=42.6,0.1')).toBe(true);
    expect(looksLikeGoogleMapsUrl('https://www.wikiloc.com/hiking-trails/ordesa')).toBe(false);
    expect(looksLikeGoogleMapsUrl('Ordesa Valley')).toBe(false);
  });

  it('upgrades http Google Maps links to https for server-side resolution', () => {
    expect(normalizeGoogleMapsUrl(' http://maps.google.com/?q=42.6,0.1 ')).toBe(
      'https://maps.google.com/?q=42.6,0.1',
    );
  });
});
