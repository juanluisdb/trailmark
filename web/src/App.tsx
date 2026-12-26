import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Layers,
  LogOut,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';

import {
  api,
  type List,
  type SpotDetail,
  type SpotStatus,
  type SpotSummary,
} from './api/client';
import { AuthGate } from './components/AuthGate';
import { ListManager } from './components/ListManager';
import { SearchBar } from './components/SearchBar';
import { SpotDetailDrawer } from './components/SpotDetailDrawer';
import { BASEMAP_PRESETS, type BasemapId } from './map/basemaps';
import { MapCanvas } from './map/MapCanvas';

interface DraftPoint {
  lat: number;
  lng: number;
}

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  const [spots, setSpots] = useState<SpotSummary[]>([]);
  const [lists, setLists] = useState<List[]>([]);
  const [statusFilter, setStatusFilter] = useState<SpotStatus | 'all'>('all');
  const [listFilter, setListFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [basemap, setBasemap] = useState<BasemapId>('openfreemap');
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSpot, setSelectedSpot] = useState<SpotDetail | null>(null);

  const [draft, setDraft] = useState<DraftPoint | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSummary, setDraftSummary] = useState('');
  const [draftLinkUrl, setDraftLinkUrl] = useState('');
  const [creatingSpot, setCreatingSpot] = useState(false);

  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; zoom?: number; seq: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const spotsAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  const checkAuth = useCallback(async () => {
    const { data } = await api.GET('/api/v1/auth/status');
    if (data) {
      setAuthRequired(data.auth_required);
      setAuthenticated(data.authenticated);
    } else {
      setAuthenticated(true);
    }
    setAuthChecked(true);
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchQuery.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const loadSpots = useCallback(async () => {
    spotsAbortRef.current?.abort();
    const controller = new AbortController();
    spotsAbortRef.current = controller;

    try {
      const collected: SpotSummary[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 25; page += 1) {
        const { data, error: err } = await api.GET('/api/v1/spots', {
          params: {
            query: {
              status: statusFilter === 'all' ? undefined : statusFilter,
              list_id: listFilter ?? undefined,
              q: debouncedQuery || undefined,
              limit: 2000,
              cursor,
            },
          },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (err || !data) {
          setLoading(false);
          setError('Could not load spots from the server.');
          return;
        }
        collected.push(...data.items);
        if (!data.next_cursor) break;
        cursor = data.next_cursor;
      }
      if (!controller.signal.aborted) {
        setLoading(false);
        setSpots(collected);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLoading(false);
        setError('Could not load spots from the server.');
      }
    }
  }, [statusFilter, listFilter, debouncedQuery]);

  const loadLists = useCallback(async () => {
    const { data } = await api.GET('/api/v1/lists');
    if (data) {
      setLists(data.items);
    }
  }, []);

  const loadSelectedSpot = useCallback(async (id: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    try {
      const { data } = await api.GET('/api/v1/spots/{id}', {
        params: { path: { id } },
        signal: controller.signal,
      });
      if (!controller.signal.aborted && data) {
        setSelectedSpot(data);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }, []);

  useEffect(() => {
    if (!authChecked || (authRequired && !authenticated)) return;
    void loadSpots();
    return () => spotsAbortRef.current?.abort();
  }, [authChecked, authRequired, authenticated, loadSpots]);

  useEffect(() => {
    if (!authChecked || (authRequired && !authenticated)) return;
    void loadLists();
  }, [authChecked, authRequired, authenticated, loadLists]);

  useEffect(() => {
    if (!selectedId) {
      detailAbortRef.current?.abort();
      setSelectedSpot(null);
      return;
    }
    void loadSelectedSpot(selectedId);
    return () => detailAbortRef.current?.abort();
  }, [selectedId, loadSelectedSpot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Do not dismiss the drawer or draft while a Radix dialog/popover is handling Escape.
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (draft) {
        setDraft(null);
      } else if (selectedId) {
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draft, selectedId]);

  const handleCreateSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draftTitle.trim() || creatingSpot) return;
    setCreatingSpot(true);
    try {
      const { data, error: err } = await api.POST('/api/v1/spots', {
        body: {
          title: draftTitle.trim(),
          lat: draft.lat,
          lng: draft.lng,
          status: 'want_to_go',
          summary: draftSummary.trim() || null,
        },
      });
      if (err || !data) {
        setError('Could not save spot. Check title and coordinates.');
        return;
      }

      const linkToAttach = draftLinkUrl.trim();
      if (linkToAttach) {
        const { error: linkErr } = await api.POST('/api/v1/spots/{id}/links', {
          params: { path: { id: data.id } },
          body: { url: linkToAttach, labels: [] },
        });
        if (linkErr) {
          setError('Spot saved, but the initial link could not be attached.');
        }
      }

      if (listFilter) {
        const { error: listErr } = await api.PUT('/api/v1/lists/{list_id}/spots/{spot_id}', {
          params: { path: { list_id: listFilter, spot_id: data.id } },
        });
        if (listErr) {
          setError('Spot saved, but could not be added to the active list.');
        }
      }

      setDraft(null);
      setDraftTitle('');
      setDraftSummary('');
      setDraftLinkUrl('');
      setSelectedId(data.id);
      await Promise.all([loadSpots(), loadLists()]);
    } catch {
      setError('Network error while saving spot. Check that the server is reachable.');
    } finally {
      setCreatingSpot(false);
    }
  };

  const handleLogout = async () => {
    spotsAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    await api.POST('/api/v1/auth/logout');
    setAuthenticated(false);
    setSpots([]);
    setLists([]);
    setSelectedId(null);
    setSelectedSpot(null);
    setDraft(null);
    setDraftTitle('');
    setDraftSummary('');
    setDraftLinkUrl('');
    setSearchQuery('');
    setDebouncedQuery('');
    setStatusFilter('all');
    setListFilter(null);
    setError(null);
  };

  if (!authChecked) {
    return (
      <main className="flex h-full w-full items-center justify-center bg-[#F7F7F5] text-xs text-[#52525B]">
        Loading Trailmark…
      </main>
    );
  }

  if (authRequired && !authenticated) {
    return <AuthGate onAuthenticated={() => void checkAuth()} />;
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#F7F7F5]">
      <MapCanvas
        spots={spots}
        selectedSpotId={selectedId}
        draftPoint={draft}
        basemap={basemap}
        flyTo={flyTo}
        onSelectSpot={(id) => {
          setDraft(null);
          setSelectedId(id);
          setSidebarOpenMobile(true);
        }}
        onPickPoint={(coords) => {
          setSelectedId(null);
          setDraft(coords);
          setDraftTitle('');
          setDraftSummary('');
          setDraftLinkUrl('');
          setSidebarOpenMobile(true);
        }}
      />

      <div className="pointer-events-none absolute left-4 right-4 top-4 z-10 flex flex-wrap items-start justify-between gap-2 md:left-[22rem]">
        <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpenMobile((v) => !v)}
            aria-label={sidebarOpenMobile ? 'Hide spots panel' : 'Show spots panel'}
            aria-expanded={sidebarOpenMobile}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/95 text-[#18181B] backdrop-blur md:hidden"
            style={{ boxShadow: 'var(--shadow-panel)' }}
          >
            {sidebarOpenMobile ? (
              <PanelLeftClose className="h-4 w-4" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" />
            )}
          </button>

          <SearchBar
            onPickLocation={(picked) => {
              setSelectedId(null);
              setDraft({ lat: picked.lat, lng: picked.lng });
              setDraftTitle(picked.suggestedTitle ?? '');
              setDraftSummary('');
              setDraftLinkUrl(picked.attachedUrl ?? '');
              setSidebarOpenMobile(true);
              setFlyTo({ lat: picked.lat, lng: picked.lng, zoom: 12, seq: Date.now() });
            }}
            onError={setError}
          />
        </div>

        <div
          className="pointer-events-auto flex items-center gap-1 rounded-xl bg-white/95 p-1 backdrop-blur"
          style={{ boxShadow: 'var(--shadow-border)' }}
          role="group"
          aria-label="Map layer"
        >
          <Layers className="ml-1.5 mr-0.5 h-3.5 w-3.5 text-[#52525B]" aria-hidden="true" />
          {BASEMAP_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setBasemap(preset.id)}
              aria-pressed={basemap === preset.id}
              className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                basemap === preset.id
                  ? 'bg-[#1F5E3B] text-white'
                  : 'text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <aside
        className={`${
          sidebarOpenMobile ? 'flex' : 'hidden md:flex'
        } absolute bottom-4 left-4 top-28 z-10 w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white/95 backdrop-blur md:top-4`}
        style={{ boxShadow: 'var(--shadow-panel)' }}
        aria-label="Saved hiking spots"
      >
        <header className="border-b border-[#E5E5E0] px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-sm font-semibold tracking-tight text-[#18181B]">Trailmark</h1>
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-[#52525B]">{spots.length} spots</span>
              {authRequired && (
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  aria-label="Lock map"
                  className="rounded p-1 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-[#E5E5E0] bg-[#F7F7F5] px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#71717A]" aria-hidden="true" />
            <label htmlFor="spot-filter-q" className="sr-only">
              Filter saved spots and notes
            </label>
            <input
              id="spot-filter-q"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter spots & visit notes…"
              className="min-w-0 flex-1 bg-transparent text-xs text-[#18181B] placeholder:text-[#71717A] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear filter"
                className="text-[#52525B]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="mt-2 flex gap-1" role="group" aria-label="Filter by status">
            {(
              [
                ['all', 'All'],
                ['want_to_go', 'Want'],
                ['done', 'Done'],
                ['archived', 'Archived'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={statusFilter === value}
                onClick={() => setStatusFilter(value)}
                className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                  statusFilter === value
                    ? 'bg-[#1F5E3B] text-white'
                    : 'bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <ListManager
            lists={lists}
            selectedListId={listFilter}
            onSelectList={setListFilter}
            onChanged={async () => {
              await Promise.all([loadLists(), loadSpots()]);
            }}
            onError={setError}
          />
        </header>

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-[#B91C1C]"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="shrink-0 p-1"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {draft && (
          <form
            onSubmit={handleCreateSpot}
            className="border-b border-[#E5E5E0] bg-[#F7F7F5] p-4"
            aria-label="Save new spot"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
                <Plus className="h-3.5 w-3.5 text-[#1F5E3B]" /> Save spot here
              </span>
              <button
                type="button"
                onClick={() => setDraft(null)}
                aria-label="Cancel new spot"
                className="rounded p-1 text-[#52525B] hover:bg-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mb-2 font-mono text-[11px] tabular-nums text-[#52525B]">
              {draft.lat.toFixed(5)}, {draft.lng.toFixed(5)}
            </p>
            <label className="sr-only" htmlFor="draft-title">
              Spot title
            </label>
            <input
              id="draft-title"
              autoFocus
              required
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="Peak, trail, or place name…"
              className="mb-2 w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <label className="sr-only" htmlFor="draft-link">
              Optional link
            </label>
            <input
              id="draft-link"
              type="url"
              value={draftLinkUrl}
              onChange={(e) => setDraftLinkUrl(e.target.value)}
              placeholder="Link (Wikiloc, TikTok, Google Maps… optional)"
              className="mb-2 w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <label className="sr-only" htmlFor="draft-summary">
              Note
            </label>
            <textarea
              id="draft-summary"
              rows={2}
              value={draftSummary}
              onChange={(e) => setDraftSummary(e.target.value)}
              placeholder="Why you saved it (optional)…"
              className="mb-3 w-full resize-none rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <button
              type="submit"
              disabled={creatingSpot}
              className="w-full rounded-lg bg-[#1F5E3B] px-3 py-2 text-xs font-medium text-white transition-transform active:scale-[0.98] disabled:opacity-60"
            >
              {creatingSpot ? 'Saving…' : 'Save spot'}
            </button>
          </form>
        )}

        {selectedSpot ? (
          <SpotDetailDrawer
            key={selectedSpot.id}
            spot={selectedSpot}
            allLists={lists}
            onClose={() => setSelectedId(null)}
            onChanged={async () => {
              await Promise.all([loadSpots(), loadLists(), loadSelectedSpot(selectedSpot.id)]);
            }}
            onDeleted={async () => {
              setSelectedId(null);
              setSelectedSpot(null);
              await Promise.all([loadSpots(), loadLists()]);
            }}
            onError={setError}
          />
        ) : (
          <div className="flex-1 overflow-y-auto p-2">
            {loading ? (
              <p className="p-3 text-xs text-[#52525B]">Loading spots…</p>
            ) : spots.length === 0 ? (
              <div className="p-4 text-center">
                <MapPin className="mx-auto mb-2 h-5 w-5 text-[#1F5E3B]" />
                <p className="text-sm font-medium text-[#18181B]">
                  {debouncedQuery || listFilter || statusFilter !== 'all'
                    ? 'No matching spots'
                    : 'No spots yet'}
                </p>
                <p className="mt-1 text-xs text-[#52525B]">
                  {debouncedQuery || listFilter || statusFilter !== 'all'
                    ? 'Try clearing your search or status filter.'
                    : 'Click anywhere on the map, search a place, or paste a Google Maps URL.'}
                </p>
              </div>
            ) : (
              <ul className="space-y-1">
                {spots.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(null);
                        setSelectedId(s.id);
                        setFlyTo({ lat: s.lat, lng: s.lng, seq: Date.now() });
                      }}
                      className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[#F7F7F5]"
                    >
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white ${
                          s.status === 'done'
                            ? 'bg-[#334155]'
                            : s.status === 'archived'
                              ? 'bg-[#A1A1AA]'
                              : 'bg-[#1F5E3B]'
                        }`}
                        aria-hidden="true"
                      >
                        {s.status === 'done' ? (
                          <Check className="h-3 w-3" />
                        ) : (
                          <MapPin className="h-3 w-3" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-[#18181B]">
                            {s.title}
                          </span>
                          {s.last_rating !== null && s.last_rating !== undefined && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium tabular-nums text-amber-700">
                              <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                              {s.last_rating}
                            </span>
                          )}
                        </span>
                        {s.summary && (
                          <span className="block truncate text-xs text-[#52525B]">{s.summary}</span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
