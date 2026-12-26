const GMAPS_URL_RE =
  /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.|maps\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)/i;

export function looksLikeGoogleMapsUrl(raw: string): boolean {
  return GMAPS_URL_RE.test(raw.trim());
}

export function normalizeGoogleMapsUrl(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.replace(/^http:\/\//i, 'https://');
}
