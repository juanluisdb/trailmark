interface PlaceProperties {
  name?: unknown;
  'name:latin'?: unknown;
  'name:en'?: unknown;
  class?: unknown;
  ele?: unknown;
}

export interface RenderedFeatureLike {
  sourceLayer?: string;
  layer?: { id?: string; 'source-layer'?: string };
  geometry?: { type?: string; coordinates?: unknown };
  properties?: PlaceProperties | null;
}

export interface SnappedPlaceHit {
  title: string;
  coords: { lat: number; lng: number };
  elevationMeters?: number;
  category: 'peak' | 'poi' | 'water' | 'park' | 'place';
}

const SOURCE_LAYER_PRIORITY: Record<
  string,
  { rank: number; category: SnappedPlaceHit['category'] }
> = {
  mountain_peak: { rank: 0, category: 'peak' },
  poi: { rank: 1, category: 'poi' },
  water_name: { rank: 2, category: 'water' },
  place: { rank: 3, category: 'place' },
  park: { rank: 4, category: 'park' },
};

function getSourceLayer(feature: RenderedFeatureLike): string | undefined {
  return feature.sourceLayer ?? feature.layer?.['source-layer'];
}

function extractFeatureName(props: PlaceProperties | null | undefined): string | null {
  if (!props) {
    return null;
  }
  for (const val of [props.name, props['name:latin'], props['name:en']]) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

export function extractPointCoords(geometry: unknown): { lat: number; lng: number } | null {
  if (
    typeof geometry !== 'object' ||
    geometry === null ||
    !('type' in geometry) ||
    geometry.type !== 'Point' ||
    !('coordinates' in geometry) ||
    !Array.isArray(geometry.coordinates)
  ) {
    return null;
  }
  const values: ReadonlyArray<unknown> = geometry.coordinates;
  const [lng, lat] = values;
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return null;
  }
  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };
}

export function pickBestPlaceFeature(
  features: ReadonlyArray<RenderedFeatureLike>,
): SnappedPlaceHit | null {
  let best: { rank: number; hit: SnappedPlaceHit } | null = null;

  for (const feature of features) {
    const sourceLayer = getSourceLayer(feature);
    if (!sourceLayer) {
      continue;
    }
    const meta = SOURCE_LAYER_PRIORITY[sourceLayer];
    if (!meta) {
      continue;
    }

    // Require Point geometry so polygon fills (e.g. national park areas) never hijack clicks/hovers.
    const coords = extractPointCoords(feature.geometry);
    if (!coords) {
      continue;
    }

    const title = extractFeatureName(feature.properties);
    if (!title) {
      continue;
    }

    if (
      sourceLayer === 'place' &&
      typeof feature.properties?.class === 'string' &&
      (feature.properties.class === 'continent' ||
        feature.properties.class === 'country' ||
        feature.properties.class === 'state')
    ) {
      continue;
    }

    const rawEle = feature.properties?.ele;
    const elevationMeters =
      typeof rawEle === 'number' && Number.isFinite(rawEle) && rawEle > 0
        ? Math.round(rawEle)
        : undefined;

    if (!best || meta.rank < best.rank) {
      best = {
        rank: meta.rank,
        hit: {
          title,
          coords,
          ...(elevationMeters !== undefined && { elevationMeters }),
          category: meta.category,
        },
      };
    }
  }

  return best?.hit ?? null;
}
