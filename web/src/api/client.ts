import createClient from 'openapi-fetch';
import type { components, paths } from './generated';

export type SpotSummary = components['schemas']['SpotSummary'];
export type SpotDetail = components['schemas']['SpotDetail'];
export type SpotStatus = components['schemas']['SpotStatus'];
export type SpotLink = components['schemas']['SpotLink'];
export type LinkKind = components['schemas']['LinkKind'];
export type List = components['schemas']['List'];
export type Visit = components['schemas']['Visit'];
export type GeocodeResult = components['schemas']['GeocodeResult'];
export type ReverseGeocodeResponse = components['schemas']['ReverseGeocodeResponse'];
export type ResolvedUrlCoords = components['schemas']['ResolvedUrlCoords'];
export type AuthStatusResponse = components['schemas']['AuthStatusResponse'];

export const api = createClient<paths>({
  baseUrl: '',
  credentials: 'same-origin',
});
