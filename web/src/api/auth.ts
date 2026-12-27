import { api } from './client';

export async function login(token: string): Promise<string | null> {
  try {
    const { response } = await api.POST('/api/v1/auth/session', { body: { token } });
    if (response.ok) {
      return null;
    }
    if (response.status === 401) {
      return 'Invalid access token. Check your API_TOKEN and try again.';
    }
    if (response.status === 429) {
      return 'Too many unlock attempts. Wait a moment and try again.';
    }
    return 'Could not unlock Trailmark. Try again.';
  } catch {
    return 'Could not reach Trailmark. Check your connection and try again.';
  }
}

export async function readAuthStatus(signal?: AbortSignal) {
  try {
    const { data } = await api.GET('/api/v1/auth/status', signal ? { signal } : {});
    return data;
  } catch {
    return undefined;
  }
}
