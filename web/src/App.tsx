import { useCallback, useEffect, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  Check,
  Layers,
  LogOut,
  MapPin,
  Mountain,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';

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
import { defaultLabelsForUrl } from './lib/links';
import { MAP_VIEWS, type MapViewId } from './map/basemaps';
import { MapCanvas, type MapPickEvent } from './map/MapCanvas';

interface DraftState {
  lat: number;
  lng: number;
  rawCoords: { lat: number; lng: number };
  snappedCoords: { lat: number; lng: number } | null;
  snappedTitle: string | null;
  snappedElevation?: number;
  usingSnapped: boolean;
  reverseSuggestion: string | null;
}

function cleanLocationLabel(title: string, location: string): string {
  const target = title.trim().toLowerCase();
  const parts = location
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  let i = 0;
  while (i < parts.length && target && parts[i].toLowerCase() === target) {
    i += 1;
  }
  return parts.slice(i).join(', ');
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

  const [mapView, setMapView] = useState<MapViewId>('map');
  const [terrain3d, setTerrain3d] = useState(false);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSpot, setSelectedSpot] = useState<SpotDetail | null>(null);
  const [movingPin, setMovingPin] = useState<{ lat: number; lng: number } | null>(null);

  const [draft, setDraft] = useState<DraftState | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftLocationLabel, setDraftLocationLabel] = useState('');
  const [draftSummary, setDraftSummary] = useState('');
  const [draftLinkUrl, setDraftLinkUrl] = useState('');
  const [draftAttachListId, setDraftAttachListId] = useState<string | null>(null);
  const [creatingSpot, setCreatingSpot] = useState(false);

  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; zoom?: number; seq: number } | null>(
    null,
  );
  const [loading, setLoading] = useState(true);

  const spotsAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  const notifyError = useCallback((msg: string) => {
    toast.error(msg);
  }, []);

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
          notifyError('Could not load spots from the server.');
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
        notifyError('Could not load spots from the server.');
      }
    }
  }, [statusFilter, listFilter, debouncedQuery, notifyError]);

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
      if (!controller.signal.aborted && data && selectedIdRef.current === id) {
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
      setMovingPin(null);
      return;
    }
    setMovingPin(null);
    void loadSelectedSpot(selectedId);
    return () => detailAbortRef.current?.abort();
  }, [selectedId, loadSelectedSpot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (movingPin) {
        setMovingPin(null);
      } else if (draft) {
        reverseAbortRef.current?.abort();
        setDraft(null);
      } else if (selectedId) {
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draft, selectedId, movingPin]);

  const fetchReverseForDraft = useCallback(
    async (lat: number, lng: number, snappedTitle: string | null) => {
      reverseAbortRef.current?.abort();
      const controller = new AbortController();
      reverseAbortRef.current = controller;
      try {
        const { data } = await api.GET('/api/v1/reverse-geocode', {
          params: { query: { lat, lng } },
          signal: controller.signal,
        });
        if (controller.signal.aborted || !data) return;
        if (data.location_label) {
          const cleaned = cleanLocationLabel(snappedTitle ?? data.title ?? '', data.location_label);
          if (cleaned) {
            setDraftLocationLabel((prev) => prev || cleaned);
          }
        }
        if (!snappedTitle && data.title) {
          setDraft((prev) => (prev ? { ...prev, reverseSuggestion: data.title ?? null } : prev));
        }
      } catch {
        // Reverse geocode is best-effort enrichment; silent fallback to coordinates.
      }
    },
    [],
  );

  const handleMapPick = useCallback(
    (event: MapPickEvent) => {
      setSelectedId(null);
      setMovingPin(null);
      const snapped = event.snappedPlace;
      const activeCoords = snapped ? snapped.coords : event.rawCoords;
      const snappedDiffers =
        snapped !== null &&
        Math.hypot(
          snapped.coords.lat - event.rawCoords.lat,
          snapped.coords.lng - event.rawCoords.lng,
        ) > 1e-5;
      setDraft({
        lat: activeCoords.lat,
        lng: activeCoords.lng,
        rawCoords: event.rawCoords,
        snappedCoords: snappedDiffers ? snapped.coords : null,
        snappedTitle: snapped?.title ?? null,
        snappedElevation: snapped?.elevationMeters,
        usingSnapped: snappedDiffers,
        reverseSuggestion: null,
      });
      setDraftTitle(snapped?.title ?? '');
      setDraftLocationLabel('');
      setDraftSummary('');
      setDraftLinkUrl('');
      setDraftAttachListId(listFilter);
      setSidebarOpenMobile(true);
      void fetchReverseForDraft(activeCoords.lat, activeCoords.lng, snapped?.title ?? null);
    },
    [listFilter, fetchReverseForDraft],
  );

  const handleCreateSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draftTitle.trim() || creatingSpot) return;
    setCreatingSpot(true);
    try {
      const { data, error: err } = await api.POST('/api/v1/spots', {
        body: {
          title: draftTitle.trim(),
          location_label: draftLocationLabel.trim() || null,
          lat: draft.lat,
          lng: draft.lng,
          status: 'want_to_go',
          summary: draftSummary.trim() || null,
        },
      });
      if (err || !data) {
        notifyError('Could not save spot. Check title and coordinates.');
        return;
      }

      const linkToAttach = draftLinkUrl.trim();
      if (linkToAttach) {
        const { error: linkErr } = await api.POST('/api/v1/spots/{id}/links', {
          params: { path: { id: data.id } },
          body: {
            url: linkToAttach,
            labels: defaultLabelsForUrl(linkToAttach),
          },
        });
        if (linkErr) {
          notifyError('Spot saved, but the initial link could not be attached.');
        }
      }

      if (draftAttachListId) {
        const { error: listErr } = await api.PUT('/api/v1/lists/{list_id}/spots/{spot_id}', {
          params: { path: { list_id: draftAttachListId, spot_id: data.id } },
        });
        if (listErr) {
          notifyError('Spot saved, but could not be added to the selected list.');
        }
      }

      reverseAbortRef.current?.abort();
      setDraft(null);
      setDraftTitle('');
      setDraftLocationLabel('');
      setDraftSummary('');
      setDraftLinkUrl('');
      setDraftAttachListId(null);
      setSelectedId(data.id);
      await Promise.all([loadSpots(), loadLists()]);
      toast.success(`Saved "${data.title}"`);
    } catch {
      notifyError('Network error while saving spot. Check that the server is reachable.');
    } finally {
      setCreatingSpot(false);
    }
  };

  const handleSaveMovePin = async () => {
    if (!selectedSpot || !movingPin) return;
    try {
      const { error: err } = await api.PATCH('/api/v1/spots/{id}', {
        params: { path: { id: selectedSpot.id } },
        body: { lat: movingPin.lat, lng: movingPin.lng },
      });
      if (err) {
        notifyError('Could not update pin position.');
        return;
      }
      setMovingPin(null);
      await Promise.all([loadSpots(), loadSelectedSpot(selectedSpot.id)]);
      toast.success('Pin position updated');
    } catch {
      notifyError('Network error while updating pin position.');
    }
  };

  const handleLogout = async () => {
    spotsAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    reverseAbortRef.current?.abort();
    try {
      await api.POST('/api/v1/auth/logout');
    } catch {
      notifyError('Could not reach server to clear session; locking locally.');
    }
    setAuthenticated(false);
    setSpots([]);
    setLists([]);
    setSelectedId(null);
    setSelectedSpot(null);
    setMovingPin(null);
    setDraft(null);
    setDraftTitle('');
    setDraftLocationLabel('');
    setDraftSummary('');
    setDraftLinkUrl('');
    setDraftAttachListId(null);
    setSearchQuery('');
    setDebouncedQuery('');
    setStatusFilter('all');
    setListFilter(null);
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

  const draftTargetList = lists.find((l) => l.id === draftAttachListId) ?? null;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#F7F7F5]">
      <Toaster position="bottom-center" richColors closeButton />

      <MapCanvas
        spots={spots}
        selectedSpotId={selectedId}
        draftPoint={draft ? { lat: draft.lat, lng: draft.lng } : null}
        movingPin={movingPin}
        mapView={mapView}
        terrain3d={terrain3d}
        flyTo={flyTo}
        onSelectSpot={(id) => {
          reverseAbortRef.current?.abort();
          setDraft(null);
          setSelectedId(id);
          setSidebarOpenMobile(true);
        }}
        onPickPoint={handleMapPick}
        onMovePinCoords={(coords) => setMovingPin(coords)}
      />

      {/* Top Overlay Bar: Search + Unified Map Views */}
      <div
        className="pointer-events-none absolute left-3 right-3 z-10 flex items-center justify-between gap-2 md:left-[25rem] md:right-4"
        style={{ top: 'max(0.75rem, env(safe-area-inset-top))' }}
      >
        <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpenMobile((v) => !v)}
            aria-label={sidebarOpenMobile ? 'Hide spots panel' : 'Show spots panel'}
            aria-expanded={sidebarOpenMobile}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/95 text-[#18181B] backdrop-blur transition-transform active:scale-[0.96] md:hidden"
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
              reverseAbortRef.current?.abort();
              setSelectedId(null);
              setMovingPin(null);
              setDraft({
                lat: picked.lat,
                lng: picked.lng,
                rawCoords: { lat: picked.lat, lng: picked.lng },
                snappedCoords: null,
                snappedTitle: null,
                usingSnapped: false,
                reverseSuggestion: null,
              });
              setDraftTitle(picked.suggestedTitle ?? '');
              setDraftLocationLabel(picked.locationLabel ?? '');
              setDraftSummary('');
              setDraftLinkUrl(picked.attachedUrl ?? '');
              setDraftAttachListId(listFilter);
              setSidebarOpenMobile(true);
              setFlyTo({ lat: picked.lat, lng: picked.lng, zoom: 12, seq: Date.now() });
            }}
            onError={notifyError}
          />
        </div>

        {/* Desktop Unified View Switcher + 3D Relief */}
        <div className="pointer-events-auto hidden items-center gap-1.5 md:flex">
          <div
            className="flex items-center gap-1 rounded-xl bg-white/95 p-1 backdrop-blur"
            style={{ boxShadow: 'var(--shadow-panel)' }}
            role="group"
            aria-label="Map view"
          >
            <Layers className="ml-1.5 mr-0.5 h-3.5 w-3.5 text-[#52525B]" aria-hidden="true" />
            {MAP_VIEWS.map((view) => (
              <button
                key={view.id}
                type="button"
                onClick={() => setMapView(view.id)}
                aria-pressed={mapView === view.id}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                  mapView === view.id
                    ? 'bg-[#1F5E3B] text-white'
                    : 'text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]'
                }`}
              >
                {view.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setTerrain3d((v) => !v)}
            aria-pressed={terrain3d}
            title="Toggle 3D mountain terrain"
            className={`flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium backdrop-blur transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
              terrain3d
                ? 'bg-[#18181B] text-white'
                : 'bg-white/95 text-[#52525B] hover:text-[#18181B]'
            }`}
            style={{ boxShadow: 'var(--shadow-panel)' }}
          >
            <Mountain className="h-3.5 w-3.5" aria-hidden="true" /> 3D
          </button>
        </div>

        {/* Mobile Compact Layers Popover */}
        <div className="pointer-events-auto md:hidden">
          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label="Map view options"
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/95 text-[#18181B] backdrop-blur transition-transform active:scale-[0.96]"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <Layers className="h-4 w-4" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                sideOffset={8}
                className="popover-animated z-30 w-52 rounded-xl bg-white p-2.5"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-[#71717A]">
                  Map view
                </p>
                <div className="grid grid-cols-3 gap-1" role="group" aria-label="Map view">
                  {MAP_VIEWS.map((view) => (
                    <button
                      key={view.id}
                      type="button"
                      onClick={() => setMapView(view.id)}
                      aria-pressed={mapView === view.id}
                      className={`rounded-lg px-2 py-2 text-xs font-medium transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
                        mapView === view.id
                          ? 'bg-[#1F5E3B] text-white'
                          : 'bg-[#F7F7F5] text-[#52525B]'
                      }`}
                    >
                      {view.label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 border-t border-[#E5E5E0] pt-2">
                  <button
                    type="button"
                    onClick={() => setTerrain3d((v) => !v)}
                    aria-pressed={terrain3d}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                      terrain3d
                        ? 'bg-[#18181B] text-white'
                        : 'bg-[#F7F7F5] text-[#52525B]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <Mountain className="h-3.5 w-3.5" /> 3D terrain
                    </span>
                    <span>{terrain3d ? 'On' : 'Off'}</span>
                  </button>
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>

      {/* Spots Panel: Floating shrink-wrap card on desktop, full-width bottom sheet on mobile */}
      <aside
        className={`${
          sidebarOpenMobile ? 'mobile-sheet-animated flex' : 'hidden md:flex'
        } absolute inset-x-0 bottom-0 z-20 max-h-[78dvh] flex-col overflow-hidden rounded-t-2xl bg-white/96 backdrop-blur md:inset-x-auto md:bottom-auto md:left-4 md:top-4 md:max-h-[calc(100dvh-2rem)] md:w-[368px] md:rounded-2xl`}
        style={{
          boxShadow: 'var(--shadow-panel)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
        aria-label="Saved hiking spots"
      >
        {/* Mobile sheet grab handle */}
        <div className="flex shrink-0 items-center justify-center pt-2 md:hidden">
          <button
            type="button"
            onClick={() => setSidebarOpenMobile(false)}
            aria-label="Close spots sheet"
            className="h-1.5 w-10 rounded-full bg-[#D4D4CE]"
          />
        </div>

        {selectedSpot ? (
          <SpotDetailDrawer
            key={selectedSpot.id}
            spot={selectedSpot}
            allLists={lists}
            movingPin={movingPin}
            onStartMovePin={() =>
              setMovingPin({ lat: selectedSpot.lat, lng: selectedSpot.lng })
            }
            onCancelMovePin={() => setMovingPin(null)}
            onSaveMovePin={handleSaveMovePin}
            onClose={() => {
              setSelectedId(null);
              setSelectedSpot(null);
            }}
            onChanged={async () => {
              const targetId = selectedSpot.id;
              const tasks: Array<Promise<unknown>> = [loadSpots(), loadLists()];
              if (selectedIdRef.current === targetId) {
                tasks.push(loadSelectedSpot(targetId));
              }
              await Promise.all(tasks);
            }}
            onDeleted={async () => {
              setSelectedId(null);
              setSelectedSpot(null);
              await Promise.all([loadSpots(), loadLists()]);
            }}
            onError={notifyError}
          />
        ) : draft ? (
          <form
            onSubmit={handleCreateSpot}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#F7F7F5] p-4"
            aria-label="Save new spot"
          >
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
                <Plus className="h-3.5 w-3.5 text-[#1F5E3B]" /> Save spot here
              </span>
              <button
                type="button"
                onClick={() => {
                  reverseAbortRef.current?.abort();
                  setDraft(null);
                }}
                aria-label="Cancel new spot"
                className="rounded p-1 text-[#52525B] hover:bg-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] tabular-nums text-[#52525B]">
                {draft.lat.toFixed(5)}, {draft.lng.toFixed(5)}
              </span>
              {draft.snappedTitle && draft.snappedCoords && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft((prev) => {
                      if (!prev || !prev.snappedCoords) return prev;
                      const nextSnapped = !prev.usingSnapped;
                      return {
                        ...prev,
                        usingSnapped: nextSnapped,
                        lat: nextSnapped ? prev.snappedCoords.lat : prev.rawCoords.lat,
                        lng: nextSnapped ? prev.snappedCoords.lng : prev.rawCoords.lng,
                      };
                    });
                  }}
                  className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#1F5E3B] shadow-xs transition-transform active:scale-[0.97]"
                >
                  {draft.usingSnapped
                    ? `Snapped · Use exact point`
                    : `Exact point · Snap to ${draft.snappedTitle}`}
                </button>
              )}
              {draft.snappedElevation && (
                <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#52525B]">
                  {draft.snappedElevation}m
                </span>
              )}
            </div>

            {draft.reverseSuggestion && !draftTitle.trim() && (
              <button
                type="button"
                onClick={() => setDraftTitle(draft.reverseSuggestion ?? '')}
                className="mb-2 inline-flex items-center gap-1 rounded-full border border-[#1F5E3B]/25 bg-white px-2.5 py-1 text-[11px] font-medium text-[#1F5E3B] transition-transform active:scale-[0.97]"
              >
                <Sparkles className="h-3 w-3" /> Use “{draft.reverseSuggestion}”
              </button>
            )}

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

            {draftLocationLabel && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-[#E5E5E0] bg-white/70 px-2.5 py-1 text-xs text-[#52525B]">
                <span className="flex min-w-0 items-center gap-1 truncate">
                  <MapPin className="h-3 w-3 shrink-0 text-[#71717A]" />
                  <span className="truncate">{draftLocationLabel}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setDraftLocationLabel('')}
                  aria-label="Clear region label"
                  className="rounded p-0.5 text-[#71717A] hover:text-[#18181B]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            <label className="sr-only" htmlFor="draft-link">
              Optional link
            </label>
            <input
              id="draft-link"
              type="url"
              value={draftLinkUrl}
              onChange={(e) => setDraftLinkUrl(e.target.value)}
              placeholder="Link (optional)"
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
              className="mb-2.5 w-full resize-none rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />

            {draftTargetList && (
              <div className="mb-2.5 flex items-center justify-between rounded-lg bg-[#EBF3EE] px-2.5 py-1.5 text-xs text-[#1F5E3B]">
                <span className="truncate">
                  Adding to list <strong>{draftTargetList.name}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setDraftAttachListId(null)}
                  aria-label={`Do not add to ${draftTargetList.name}`}
                  className="ml-2 rounded p-0.5 hover:bg-white/70"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={creatingSpot}
              className="w-full rounded-lg bg-[#1F5E3B] px-3 py-2 text-xs font-medium text-white transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-60"
            >
              {creatingSpot ? 'Saving…' : 'Save spot'}
            </button>
          </form>
        ) : (
          <>
            <header className="shrink-0 border-b border-[#E5E5E0] px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-[#18181B]">Trailmark</h1>
                <div className="flex items-center gap-2">
                  <span className="text-xs tabular-nums text-[#52525B]">
                    {spots.length} {spots.length === 1 ? 'spot' : 'spots'}
                  </span>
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
                  Filter saved spots, regions, and visit notes
                </label>
                <input
                  id="spot-filter-q"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter spots, regions & notes…"
                  className="min-w-0 flex-1 bg-transparent text-xs text-[#18181B] placeholder:text-[#71717A] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear filter"
                    className="rounded p-0.5 text-[#52525B] hover:bg-white"
                  >
                    <X className="h-3.5 w-3.5" />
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
                    className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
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
                onError={notifyError}
              />
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
              {loading ? (
                <p className="p-3 text-xs text-[#52525B]">Loading spots…</p>
              ) : spots.length === 0 ? (
                <div className="px-4 py-6 text-center">
                  <MapPin className="mx-auto mb-2 h-5 w-5 text-[#1F5E3B]" />
                  <p className="text-sm font-medium text-[#18181B]">
                    {debouncedQuery || listFilter || statusFilter !== 'all'
                      ? 'No matching spots'
                      : 'No spots yet'}
                  </p>
                  <p className="mt-1 text-xs text-[#52525B]">
                    {debouncedQuery || listFilter || statusFilter !== 'all'
                      ? 'Try clearing your search or status filter.'
                      : 'Click a place on the map, search, or paste a Google Maps URL.'}
                  </p>
                </div>
              ) : (
                <ul className="space-y-1">
                  {spots.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => {
                          reverseAbortRef.current?.abort();
                          setDraft(null);
                          setSelectedId(s.id);
                          setFlyTo({ lat: s.lat, lng: s.lng, seq: Date.now() });
                        }}
                        className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#F7F7F5] active:scale-[0.99]"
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
                          {s.location_label && (
                            <span className="block truncate text-[11px] text-[#71717A]">
                              {s.location_label}
                            </span>
                          )}
                          {s.summary && (
                            <span className="block truncate text-xs text-[#52525B]">
                              {s.summary}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
