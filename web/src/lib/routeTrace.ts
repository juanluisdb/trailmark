export interface ProjectedRouteTrace {
  points: Array<[number, number]>;
  start: [number, number];
}

export function projectRouteTrace(
  coords: ReadonlyArray<ReadonlyArray<number>>,
  latitude: number,
  width: number,
  height: number,
  padding = 4,
): ProjectedRouteTrace | null {
  const valid: Array<[number, number]> = [];
  const cosLat = Math.max(Math.cos((latitude * Math.PI) / 180), 0.1);
  for (const pair of coords) {
    const lng = pair[0];
    const lat = pair[1];
    if (lng !== undefined && lat !== undefined && Number.isFinite(lng) && Number.isFinite(lat)) {
      valid.push([lng * cosLat, -lat]);
    }
  }
  if (valid.length < 2) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of valid) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  if (spanX < 1e-9 && spanY < 1e-9) {
    return null;
  }

  const innerW = Math.max(width - padding * 2, 1);
  const innerH = Math.max(height - padding * 2, 1);
  const scale = Math.min(
    spanX > 1e-9 ? innerW / spanX : Number.POSITIVE_INFINITY,
    spanY > 1e-9 ? innerH / spanY : Number.POSITIVE_INFINITY,
  );
  if (!Number.isFinite(scale)) {
    return null;
  }

  const midX = minX + spanX / 2;
  const midY = minY + spanY / 2;
  const cx = width / 2;
  const cy = height / 2;
  const points: Array<[number, number]> = valid.map(([x, y]) => [
    cx + (x - midX) * scale,
    cy + (y - midY) * scale,
  ]);
  const start = points[0];
  if (!start) {
    return null;
  }
  return { points, start };
}
