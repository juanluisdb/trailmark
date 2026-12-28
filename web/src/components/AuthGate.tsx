import { useState } from 'react';

import { login } from '../api/auth';

interface AuthGateProps {
  onAuthenticated: () => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim() || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);

    try {
      const message = await login(token.trim());
      if (message) {
        setError(message);
        return;
      }
      setToken('');
      onAuthenticated();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex h-full w-full items-center justify-center bg-canvas p-6">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-sm rounded-2xl bg-paper p-6"
        style={{ boxShadow: 'var(--shadow-panel)' }}
      >
        <div className="mb-5 flex items-center gap-2.5">
          <img src="/mark.svg" alt="" className="h-7 w-auto" />
          <div>
            <h1 className="text-lg font-bold tracking-tight text-pine">Trailmark</h1>
            <p className="text-xs text-muted">Enter your personal access token</p>
          </div>
        </div>

        <label htmlFor="api-token" className="mb-1.5 block text-xs font-medium text-ink">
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
          className="mb-3 w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-pine focus:outline-none"
        />

        {error && (
          <p role="alert" className="mb-3 text-xs text-danger">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-pine px-4 py-2.5 text-sm font-medium text-white transition-[transform,background-color] hover:bg-pine-dark active:scale-[0.98] disabled:opacity-60"
        >
          {submitting ? 'Verifying…' : 'Unlock map'}
        </button>
      </form>
    </main>
  );
}
