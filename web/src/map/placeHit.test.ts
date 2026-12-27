import { describe, expect, it } from 'vitest';

import { pickBestPlaceFeature } from './placeHit';

describe('Map vector place snapping', () => {
  it('prefers mountain peaks over cities, villages over parks, and ignores polygon fills', () => {
    const hit = pickBestPlaceFeature([
      {
        sourceLayer: 'place',
        geometry: { type: 'Point', coordinates: [2.0, 46.0] },
        properties: { name: 'France', class: 'country' },
      },
      {
        sourceLayer: 'park',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [2.0, 42.0],
              [3.0, 42.0],
              [3.0, 43.0],
            ],
          ],
        },
        properties: { name: 'Parc Naturel Regional' },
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
    ]);

    expect(hit).toEqual({
      title: 'Pic du Canigou',
      coords: { lat: 42.5189, lng: 2.4565 },
      elevationMeters: 2784,
      category: 'peak',
    });

    // Village Point outranks Park Point, and Polygon fills alone never trigger snapping.
    const villageOverPark = pickBestPlaceFeature([
      {
        sourceLayer: 'park',
        geometry: { type: 'Point', coordinates: [0.0, 42.6] },
        properties: { name: 'Parque Nacional de Ordesa' },
      },
      {
        sourceLayer: 'place',
        geometry: { type: 'Point', coordinates: [-0.111, 42.628] },
        properties: { name: 'Torla-Ordesa', class: 'village' },
      },
    ]);
    expect(villageOverPark?.title).toBe('Torla-Ordesa');

    const polygonOnly = pickBestPlaceFeature([
      {
        sourceLayer: 'park',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 42],
              [1, 42],
              [1, 43],
            ],
          ],
        },
        properties: { name: 'Parc Natural' },
      },
    ]);
    expect(polygonOnly).toBeNull();
  });
});

it('ignores a country even when it is the only point', () => {
  expect(
    pickBestPlaceFeature([
      {
        sourceLayer: 'place',
        geometry: { type: 'Point', coordinates: [2, 46] },
        properties: { name: 'France', class: 'country' },
      },
    ]),
  ).toBeNull();
});
