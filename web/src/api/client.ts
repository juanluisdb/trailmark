import createClient from 'openapi-fetch';
import type { components, paths } from './generated';

export type SpotSummary = components['schemas']['SpotSummary'];
export type SpotDetail = components['schemas']['SpotDetail'];
export type SpotStatus = components['schemas']['SpotStatus'];
export type CreateSpotRequest = components['schemas']['CreateSpotRequest'];
export type UpdateSpotRequest = components['schemas']['UpdateSpotRequest'];

export const api = createClient<paths>({
  baseUrl: '',
  credentials: 'same-origin',
});
