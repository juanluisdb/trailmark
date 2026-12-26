import { useEffect, useRef, useState } from 'react';
import { Link2, Loader2, MapPin, Search, X } from 'lucide-react';

import { api, type GeocodeResult } from '../api/client';
import { looksLikeGoogleMapsUrl, normalizeGoogleMapsUrl } from '../lib/url';

interface SearchBarProps {
  onPickLocation: (picked: {
    lat: number;
    lng: number;
    suggestedTitle?: string;
    attachedUrl?: string;
  }) => void;
  onError: (msg: string) => void;
}

export function SearchBar({ onPickLocation, onError }: SearchBarProps) {
  const [input, setInput] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const isUrl = looksLikeGoogleMapsUrl(input);

  useEffect(() => {
    const trimmed = input.trim();
    if (trimmed.length < 2 || looksLikeGoogleMapsUrl(trimmed)) {
      setResults([]);
      setOpen(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        try {
          const { data, error } = await api.GET('/api/v1/geocode', {
            params: { query: { q: trimmed, limit: 6 } },
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setLoading(false);
          if (error || !data) {
            setResults([]);
            setOpen(false);
            onErrorRef.current('Place search is temporarily unavailable. Click the map to drop a pin.');
            return;
          }
          setResults(data.items);
          setOpen(data.items.length > 0);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (!controller.signal.aborted) {
            setLoading(false);
            onErrorRef.current('Place search failed. Check your connection or click the map.');
          }
        }
      })();
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [input]);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  const handleResolveUrl = async () => {
    const url = normalizeGoogleMapsUrl(input);
    if (!url || loading) return;
    setLoading(true);
    try {
      const { data, error } = await api.POST('/api/v1/resolve-url', {
        body: { url },
      });
      if (error || !data) {
        onError('Could not extract coordinates from that link. Click the map to drop a pin instead.');
        return;
      }
      setInput('');
      setOpen(false);
      onPickLocation({
        lat: data.lat,
        lng: data.lng,
        suggestedTitle: data.suggested_title ?? undefined,
        attachedUrl: data.resolved_url,
      });
    } catch {
      onError('Network error while resolving link. Check that the server is reachable.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isUrl) {
      void handleResolveUrl();
    } else if (results.length > 0) {
      const first = results[0];
      setInput('');
      setOpen(false);
      onPickLocation({ lat: first.lat, lng: first.lng, suggestedTitle: first.title });
    }
  };

  return (
    <div ref={containerRef} className="relative w-full max-w-md">
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 rounded-xl bg-white/95 px-3 py-2 backdrop-blur"
        style={{ boxShadow: 'var(--shadow-panel)' }}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#1F5E3B]" aria-hidden="true" />
        ) : isUrl ? (
          <Link2 className="h-4 w-4 shrink-0 text-[#1F5E3B]" aria-hidden="true" />
        ) : (
          <Search className="h-4 w-4 shrink-0 text-[#52525B]" aria-hidden="true" />
        )}

        <label htmlFor="place-search" className="sr-only">
          Search a place or paste a Google Maps URL
        </label>
        <input
          id="place-search"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onFocus={() => {
            if (results.length > 0) setOpen(true);
          }}
          placeholder="Search place or paste Google Maps URL…"
          className="min-w-0 flex-1 bg-transparent text-sm text-[#18181B] placeholder:text-[#71717A] focus:outline-none"
        />

        {isUrl && (
          <button
            type="submit"
            disabled={loading}
            className="shrink-0 rounded-lg bg-[#1F5E3B] px-2.5 py-1 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
          >
            Locate
          </button>
        )}

        {input && (
          <button
            type="button"
            onClick={() => {
              setInput('');
              setResults([]);
              setOpen(false);
            }}
            aria-label="Clear place search"
            className="rounded p-1 text-[#52525B] hover:bg-[#F7F7F5]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </form>

      {open && results.length > 0 && (
        <ul
          role="listbox"
          aria-label="Place search results"
          className="mt-1.5 max-h-64 overflow-y-auto rounded-xl bg-white p-1"
          style={{ boxShadow: 'var(--shadow-panel)' }}
        >
          {results.map((r, idx) => (
            <li key={`${r.lat}-${r.lng}-${idx}`} role="option" aria-selected={false}>
              <button
                type="button"
                onClick={() => {
                  setInput('');
                  setOpen(false);
                  onPickLocation({ lat: r.lat, lng: r.lng, suggestedTitle: r.title });
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-[#F7F7F5]"
              >
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#1F5E3B]" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[#18181B]">
                    {r.title}
                  </span>
                  {r.subtitle && (
                    <span className="block truncate text-xs text-[#52525B]">{r.subtitle}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
