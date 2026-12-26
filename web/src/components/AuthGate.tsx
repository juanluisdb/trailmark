import { useState } from 'react';
import { Lock } from 'lucide-react';

import { api } from '../api/client';

interface AuthGateProps {
  onAuthenticated: () => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    setSubmitting(true);
    setError(null);

    const { error: err } = await api.POST('/api/v1/auth/session', {
      body: { token: token.trim() },
    });
    setSubmitting(false);

    if (err) {
      setError('Invalid access token. Check your API_TOKEN and try again.');
      return;
    }
    setToken('');
    onAuthenticated();
  };

  return (
    <main className="flex h-full w-full items-center justify-center bg-[#F7F7F5] p-6">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl bg-white p-6"
        style={{ boxShadow: 'var(--shadow-panel)' }}
      >
        <div className="mb-4 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1F5E3B] text-white">
            <Lock className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-base font-semibold text-[#18181B]">Trailmark</h1>
            <p className="text-xs text-[#52525B]">Enter your personal access token</p>
          </div>
        </div>

        <label htmlFor="api-token" className="mb-1.5 block text-xs font-medium text-[#18181B]">
          Access token
        </label>
        <input
          id="api-token"
          type="password"
          autoFocus
          required
          autoComplete="current-password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="API_TOKEN"
          className="mb-3 w-full rounded-xl border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
        />

        {error && (
          <p role="alert" className="mb-3 text-xs text-[#B91C1C]">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-[#1F5E3B] px-4 py-2.5 text-sm font-medium text-white transition-transform active:scale-[0.98] disabled:opacity-60"
        >
          {submitting ? 'Verifying…' : 'Unlock map'}
        </button>
      </form>
    </main>
  );
}
