export const LINK_PRESETS = [
  { id: 'route', label: 'Route' },
  { id: 'parking', label: 'Parking' },
  { id: 'trailhead', label: 'Trailhead' },
  { id: 'food', label: 'Food' },
  { id: 'refuge', label: 'Refuge' },
  { id: 'video', label: 'Video' },
] as const;

export type LinkPresetId = (typeof LINK_PRESETS)[number]['id'];

export function defaultLabelsForUrl(rawUrl: string): Array<string> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return [];
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return [];
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return [];
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'wikiloc.com' || host.endsWith('.wikiloc.com') || host === 'loc.wiki') {
    return ['route'];
  }
  if (
    host === 'tiktok.com' ||
    host.endsWith('.tiktok.com') ||
    host === 'instagram.com' ||
    host.endsWith('.instagram.com')
  ) {
    return ['video'];
  }
  return [];
}

function safeDecodeUriComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function formatLinkLabel(label: string): string {
  const preset = LINK_PRESETS.find((p) => p.id === label.toLowerCase());
  return preset ? preset.label : label;
}

export function formatLinkDisplay(
  rawUrl: string,
  title?: string | null,
): { primary: string; host: string } {
  let host: string;
  let path: string;
  try {
    const parsed = new URL(rawUrl);
    host = parsed.hostname.replace(/^www\./i, '');
    path = parsed.pathname.replace(/\/+$/, '');
  } catch {
    return { primary: title?.trim() || rawUrl, host: '' };
  }

  const trimmedTitle = title?.trim();
  if (trimmedTitle) {
    return { primary: trimmedTitle, host };
  }

  const segments = path.split('/').filter(Boolean);
  const meaningful = [...segments]
    .reverse()
    .find((seg) => seg.length > 2 && !/^\d+$/.test(seg) && seg !== 'place' && seg !== 'video');
  if (meaningful) {
    const cleaned = safeDecodeUriComponent(meaningful.replaceAll('+', ' '))
      .replaceAll(/[-_]+/g, ' ')
      .replace(/\s+\d{4,}$/, '')
      .trim();
    if (cleaned.length >= 3) {
      const capitalized = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      return { primary: capitalized, host };
    }
  }

  return { primary: `${host}${path}`, host };
}

export function buildExternalMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
}
