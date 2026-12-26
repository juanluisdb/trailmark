import { describe, expect, it } from 'vitest';

import { MAP_VIEWS } from '../map/basemaps';
import { pickBestPlaceFeature } from '../map/placeHit';
import { defaultLabelsForUrl, formatLinkDisplay } from './links';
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

describe('Unified map views', () => {
  it('exposes semantic Map, Topo, and Satellite views without country labels', () => {
    expect(MAP_VIEWS.map((v) => v.id)).toEqual(['map', 'topo', 'satellite']);
    for (const v of MAP_VIEWS) {
      expect(v.label).not.toMatch(/spain|france|ign/i);
    }
  });
});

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
  });
});

describe('Map vector place snapping', () => {
  it('prefers mountain peaks over cities and skips country-level labels', () => {
    const hit = pickBestPlaceFeature(
      [
        {
          sourceLayer: 'place',
          geometry: { type: 'Point', coordinates: [2.0, 46.0] },
          properties: { name: 'France', class: 'country' },
        },
        {
          sourceLayer: 'place',
          geometry: { type: 'Point', coordinates: [2.4568, 42.6436] },
          properties: { name: 'Eus', class: 'village' },
        },
        {
          sourceLayer: 'mountain_peak',
          geometry: { type: 'Point', coordinates: [2.4565, 42.5189] },
          properties: { name: 'Pic du Canigou', ele: 2784 },
        },
      ],
      { lat: 42.52, lng: 2.46 },
    );

    expect(hit).toEqual({
      title: 'Pic du Canigou',
      coords: { lat: 42.5189, lng: 2.4565 },
      elevationMeters: 2784,
      category: 'peak',
    });
  });
});
