import { describe, expect, it } from 'vitest';

import type { SpotSummary } from '../api/client';
import { findNearbySpots, formatDistance, formatElevationRange, parseGpxPreview } from './gpx';

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <wpt lat="42.2400" lon="1.7030"><ele>1650</ele><name>Parking</name></wpt>
  <trk>
    <name>Pedraforca Circular</name>
    <trkseg>
      <trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt>
      <trkpt lat="42.2430" lon="1.7050"><ele>2150</ele></trkpt>
      <trkpt lat="42.2402" lon="1.7031"><ele>1650</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;

function makeSpot(id: string, title: string, lat: number, lng: number): SpotSummary {
  return {
    id,
    title,
    lat,
    lng,
    list_ids: [],
    visit_count: 0,
    track_count: 0,
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  };
}

describe('client GPX preview parser', () => {
  it('parses track stats, waypoints, and nearby spot matches sorted by distance', () => {
    const parsed = parseGpxPreview(SAMPLE_GPX, 'pedraforca.gpx');
    expect(parsed.name).toBe('Pedraforca Circular');
    expect(parsed.elevationGainM).toBe(500);
    expect(parsed.elevationLossM).toBe(500);
    expect(parsed.isLoop).toBe(true);
    expect(parsed.waypoints).toHaveLength(1);
    expect(parsed.waypoints[0]?.name).toBe('Parking');
    expect(formatDistance(parsed.distanceM)).toMatch(/m$/);

    const nearby = findNearbySpots(parsed.start, [
      makeSpot('far', 'Banyoles', 42.126, 2.755),
      makeSpot('mid', 'Mirador Gresolet', 42.245, 1.708),
      makeSpot('close', 'Pedraforca', 42.2405, 1.7032),
    ]);
    expect(nearby.map((m) => m.spot.id)).toEqual(['close', 'mid']);
  });

  it('parses <rte> routes without elevation', () => {
    const rte = `<gpx version="1.1"><rte><name>Coastal &amp; Cove Path</name>
      <rtept lat="41.700" lon="2.850"/><rtept lat="41.710" lon="2.860"/>
    </rte></gpx>`;
    const parsed = parseGpxPreview(rte, 'coastal.gpx');
    expect(parsed.name).toBe('Coastal & Cove Path');
    expect(parsed.elevationGainM).toBeNull();
    expect(parsed.distanceM).toBeGreaterThan(1000);
    expect(formatDistance(parsed.distanceM)).toMatch(/km$/);
  });

  it('rejects malformed XML, invalid coordinates, empty lat/lon, and handles quoted > and bad entities', () => {
    expect(() => parseGpxPreview('<html><body>nope</body></html>')).toThrow(/<gpx>/);
    expect(() => parseGpxPreview('<gpx><trk></gpx>')).toThrow(/valid GPX XML/);
    expect(() =>
      parseGpxPreview(
        '<gpx><trk><trkseg><trkpt lat="" lon=""/><trkpt lat="42.1" lon="1.7"/></trkseg></trk></gpx>',
      ),
    ).toThrow(/missing lat or lon/);
    expect(() =>
      parseGpxPreview(
        '<gpx><trk><trkseg><trkpt lat="999" lon="1.7"/><trkpt lat="42.1" lon="1.7"/><trkpt lat="42.2" lon="1.8"/></trkseg></trk></gpx>',
      ),
    ).toThrow(/invalid coordinates/);

    const quoted = parseGpxPreview(
      '<gpx><trk><name>A&#x110000;B</name><trkseg><trkpt desc="a > b" lat="42.1" lon="1.7"/><trkpt lat="42.2" lon="1.8"/></trkseg></trk></gpx>',
    );
    expect(quoted.name).toBe('AB');
    expect(quoted.pointCount).toBe(2);
  });

  it('formats elevation ranges cleanly for positive, negative, and flat profiles', () => {
    expect(formatElevationRange(1650, 2320)).toBe('1650–2320 m');
    expect(formatElevationRange(-7, 90)).toBe('-7 to 90 m');
    expect(formatElevationRange(-12, -2)).toBe('-12 to -2 m');
    expect(formatElevationRange(500.2, 499.8)).toBe('500 m');
  });
});
