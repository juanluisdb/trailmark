import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Link2, Loader2, MapPin, Search, X } from 'lucide-react';

import { api } from '../api/client';
import type { GeocodeResult } from '../api/client';
import { looksLikeGoogleMapsUrl, normalizeGoogleMapsUrl } from '../lib/url';

interface SearchBarProps {
  onPickLocation: (picked: {
    lat: number;
    lng: number;
    suggestedTitle?: string;
    locationLabel?: string;
    attachedUrl?: string;
  }) => void;
  onNeedsLocation?: (info: {
    resolvedUrl: string;
    suggestedTitle?: string;
    searchQuery?: string;
  }) => void;
  onError: (msg: string) => void;
}

export function SearchBar({ onPickLocation, onNeedsLocation, onError }: SearchBarProps) {
  const [input, setInput] = useState('');
  const [results, setResults] = useState<Array<GeocodeResult>>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const resolveAbortRef = useRef<AbortController | null>(null);
  const reportSearchError = useEffectEvent(onError);
  const listboxId = useId();

  const isUrl = looksLikeGoogleMapsUrl(input);

  useEffect(() => {
    const trimmed = input.trim();
    if (trimmed.length < 2 || looksLikeGoogleMapsUrl(trimmed)) {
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
          if (controller.signal.aborted) {
            return;
          }
          setLoading(false);
          if (error || !data) {
            setResults([]);
            setActiveIndex(-1);
            setOpen(false);
            reportSearchError(
              'Place search is temporarily unavailable. Click the map to drop a pin.',
            );
            return;
          }
          setResults(data.items);
          setActiveIndex(data.items.length > 0 ? 0 : -1);
          setOpen(data.items.length > 0);
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') {
            return;
          }
          if (!controller.signal.aborted) {
            setLoading(false);
            reportSearchError('Place search failed. Check your connection or click the map.');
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
      if (containerRef.current && !e.composedPath().includes(containerRef.current)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  useEffect(() => () => resolveAbortRef.current?.abort(), []);

  const updateInput = (value: string) => {
    resolveAbortRef.current?.abort();
    resolveAbortRef.current = null;
    setInput(value);
    if (value.trim().length < 2 || looksLikeGoogleMapsUrl(value)) {
      setResults([]);
      setActiveIndex(-1);
      setOpen(false);
      setLoading(false);
    }
  };

  const selectResult = (r: GeocodeResult) => {
    updateInput('');
    onPickLocation({
      lat: r.lat,
      lng: r.lng,
      suggestedTitle: r.title,
      ...(typeof r.subtitle === 'string' && { locationLabel: r.subtitle }),
    });
  };

  const handleResolveUrl = async () => {
    const url = normalizeGoogleMapsUrl(input);
    if (!url || loading) {
      return;
    }
    resolveAbortRef.current?.abort();
    const controller = new AbortController();
    resolveAbortRef.current = controller;
    setLoading(true);
    try {
      const { data, error } = await api.POST('/api/v1/resolve-url', {
        body: { url },
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      if (error || !data) {
        const message =
          error && typeof error.message === 'string' && error.message.trim()
            ? error.message
            : 'Could not resolve that Google Maps link. Click the map to drop a pin instead.';
        onError(message);
        return;
      }
      if (data.status === 'needs_location') {
        const nextQuery = data.search_query ?? data.suggested_title ?? '';
        setResults([]);
        setActiveIndex(-1);
        setOpen(false);
        setInput(nextQuery);
        onNeedsLocation?.({
          resolvedUrl: data.resolved_url,
          ...(typeof data.suggested_title === 'string' && {
            suggestedTitle: data.suggested_title,
          }),
          ...(typeof data.search_query === 'string' && { searchQuery: data.search_query }),
        });
        return;
      }
      setInput('');
      setOpen(false);
      onPickLocation({
        lat: data.lat,
        lng: data.lng,
        ...(typeof data.suggested_title === 'string' && { suggestedTitle: data.suggested_title }),
        ...(typeof data.location_label === 'string' && { locationLabel: data.location_label }),
        attachedUrl: data.resolved_url,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (!controller.signal.aborted) {
        onError('Network error while resolving link. Check that the server is reachable.');
      }
    } finally {
      if (resolveAbortRef.current === controller) {
        resolveAbortRef.current = null;
        setLoading(false);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isUrl) {
      void handleResolveUrl();
    } else if (results.length > 0) {
      const picked = results[activeIndex >= 0 ? activeIndex : 0];
      if (picked) {
        selectResult(picked);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp' && results.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (open) {
        setOpen(false);
      } else if (input) {
        updateInput('');
      }
    }
  };

  const activeOptionId = open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined;

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1 max-w-md">
      <form
        onSubmit={handleSubmit}
        className="flex h-10 items-center gap-2 rounded-xl bg-paper/95 px-3 backdrop-blur focus-within:ring-2 focus-within:ring-pine/40"
        style={{ boxShadow: 'var(--shadow-panel)' }}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-pine" aria-hidden="true" />
        ) : isUrl ? (
          <Link2 className="h-4 w-4 shrink-0 text-pine" aria-hidden="true" />
        ) : (
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        )}

        <label htmlFor="place-search" className="sr-only">
          Search a place or paste a Google Maps URL
        </label>
        <input
          id="place-search"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-autocomplete="list"
          enterKeyHint="search"
          value={input}
          onChange={(e) => updateInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (results.length > 0) {
              setOpen(true);
            }
          }}
          placeholder="Search place or Maps URL…"
          className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-subtle focus:outline-none"
        />

        {isUrl && (
          <button
            type="submit"
            disabled={loading}
            className="shrink-0 rounded-lg bg-pine px-2.5 py-1 text-xs font-medium text-white transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60"
          >
            Locate
          </button>
        )}

        {input && (
          <button
            type="button"
            onClick={() => updateInput('')}
            aria-label="Clear place search"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-[transform,background-color] duration-150 hover:bg-fog active:scale-[0.95]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </form>

      {open && results.length > 0 && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Place search results"
          className="popover-animated absolute left-0 right-0 mt-1.5 max-h-64 overflow-y-auto overscroll-contain rounded-xl bg-paper p-1"
          style={{ boxShadow: 'var(--shadow-panel)' }}
        >
          {results.map((r, idx) => {
            const isActive = idx === activeIndex;
            return (
              <li
                key={`${r.lat}-${r.lng}-${idx}`}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isActive}
              >
                <button
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectResult(r)}
                  className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    isActive ? 'bg-pine-soft/70' : 'hover:bg-fog'
                  }`}
                >
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-pine" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{r.title}</span>
                    {r.subtitle && (
                      <span className="block truncate text-xs text-muted">{r.subtitle}</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
