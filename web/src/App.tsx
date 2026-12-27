import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverPortal, PopoverTrigger } from '@radix-ui/react-popover';
import {
  Check,
  Layers,
  LogOut,
  MapPin,
  Mountain,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Star,
  X,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';

import { readAuthStatus } from './api/auth';
import { api } from './api/client';
import type { SpotDetail, SpotStatus } from './api/client';
import { invalidateJournal, listsQuery, spotQuery, spotsQuery } from './api/queries';
import { attachToSpot, beginSpotSave, createSpot, retrySpotAttachments } from './api/saveSpot';
import type { AttachmentResult, SpotSaveAttempt } from './api/saveSpot';
import { AuthGate } from './components/AuthGate';
import { DraftSpotForm } from './components/DraftSpotForm';
import type { DraftState } from './components/DraftSpotForm';
import { ListManager } from './components/ListManager';
import { SearchBar } from './components/SearchBar';
import { SpotDetailDrawer } from './components/SpotDetailDrawer';
import { MAP_VIEWS } from './map/basemaps';
import type { MapViewId } from './map/basemaps';
import { MapCanvas } from './map/MapCanvas';
import type { MapPickEvent } from './map/MapCanvas';

function cleanLocationLabel(title: string, location: string): string {
  const target = title.trim().toLowerCase();
  const parts = location
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  let i = 0;
  while (i < parts.length && target && parts[i]?.toLowerCase() === target) {
    i += 1;
  }
  return parts.slice(i).join(', ');
}

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  const [authError, setAuthError] = useState(false);
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<SpotStatus | 'all'>('all');
  const [listFilter, setListFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [mapView, setMapView] = useState<MapViewId>('map');
  const [terrain3d, setTerrain3d] = useState(false);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [movingPin, setMovingPin] = useState<{ lat: number; lng: number } | null>(null);

  const [draft, setDraft] = useState<DraftState | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftLocationLabel, setDraftLocationLabel] = useState('');
  const [draftSummary, setDraftSummary] = useState('');
  const [draftLinkUrl, setDraftLinkUrl] = useState('');
  const [draftAttachListId, setDraftAttachListId] = useState<string | null>(null);
  const [creatingSpot, setCreatingSpot] = useState(false);
  const [saveAttempt, setSaveAttempt] = useState<SpotSaveAttempt | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    Record<string, AttachmentResult | 'saving'>
  >({});
  const savingRef = useRef(false);
  const attachmentRequests = useRef(new Map<string, AbortController>());

  const [flyTo, setFlyTo] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const ready = authChecked && (!authRequired || authenticated);
  const spotResults = useQuery({
    ...spotsQuery(statusFilter, listFilter, debouncedQuery),
    enabled: ready,
  });
  const listResults = useQuery({ ...listsQuery, enabled: ready });
  const detail = useQuery({ ...spotQuery(selectedId), enabled: ready && selectedId !== null });
  const spots = spotResults.data ?? [];
  const lists = listResults.data ?? [];
  const selectedSpot = detail.data;

  const notifyError = useCallback((msg: string) => {
    toast.error(msg);
  }, []);

  const checkAuth = useCallback((signal?: AbortSignal) => {
    void readAuthStatus(signal).then((data) => {
      if (signal?.aborted) {
        return;
      }
      if (!data) {
        setAuthError(true);
        return;
      }
      setAuthError(false);
      setAuthRequired(data.auth_required);
      setAuthenticated(data.authenticated);
      setAuthChecked(true);
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    checkAuth(controller.signal);
    return () => controller.abort();
  }, [checkAuth]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchQuery.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (spotResults.isError) {
      notifyError('Could not load spots from the server.');
    }
    if (listResults.isError) {
      notifyError('Could not load lists from the server.');
    }
    if (detail.isError) {
      notifyError('Could not load this spot from the server.');
    }
  }, [spotResults.isError, listResults.isError, detail.isError, notifyError]);

  const abandonDraft = useCallback(() => {
    reverseAbortRef.current?.abort();
    setSaveAttempt(null);
    setSaveConflict(false);
    setDraft(null);
    setDraftTitle('');
    setDraftLocationLabel('');
    setDraftSummary('');
    setDraftLinkUrl('');
    setDraftAttachListId(null);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) {
        return;
      }
      if (document.querySelector('[role="dialog"][data-state="open"]')) {
        return;
      }
      if (movingPin) {
        setMovingPin(null);
      } else if (draft) {
        if (!savingRef.current && !saveAttempt) {
          abandonDraft();
        }
      } else if (selectedId) {
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draft, selectedId, movingPin, saveAttempt, abandonDraft]);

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
        if (controller.signal.aborted || !data) {
          return;
        }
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
      if (savingRef.current || saveAttempt) {
        return;
      }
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
        ...(snapped?.elevationMeters !== undefined && {
          snappedElevation: snapped.elevationMeters,
        }),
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
    [listFilter, fetchReverseForDraft, saveAttempt],
  );

  function clearAttachments(id: string) {
    attachmentRequests.current.get(id)?.abort();
    attachmentRequests.current.delete(id);
    setPendingAttachments((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }

  async function saveAttachments(spot: SpotDetail, attachments: AttachmentResult, retry = false) {
    const { id } = spot;
    if (attachmentRequests.current.has(id)) {
      return;
    }
    const controller = new AbortController();
    attachmentRequests.current.set(id, controller);
    setPendingAttachments((previous) => ({ ...previous, [id]: 'saving' }));
    try {
      const result = retry
        ? await retrySpotAttachments(id, attachments, controller.signal)
        : await attachToSpot(spot, attachments, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      if (result.rejected?.linkUrl) {
        notifyError('Spot saved. Link rejected. Add a different link in the spot details.');
      }
      if (result.rejected?.listId) {
        notifyError(
          'Spot saved. The list is unavailable. Choose another list in the spot details.',
        );
      }
      if (result.linkUrl || result.listId) {
        setPendingAttachments((previous) => ({ ...previous, [id]: result }));
      } else {
        clearAttachments(id);
      }
      void invalidateJournal(queryClient, id).catch(() =>
        notifyError('Could not refresh the journal.'),
      );
    } catch {
      if (!controller.signal.aborted) {
        setPendingAttachments((previous) => ({ ...previous, [id]: attachments }));
        notifyError('Could not check the saved spot. Try the attachments again once connected.');
      }
    } finally {
      if (attachmentRequests.current.get(id) === controller) {
        attachmentRequests.current.delete(id);
      }
    }
  }

  const handleCreateSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draftTitle.trim() || savingRef.current || saveConflict) {
      return;
    }
    savingRef.current = true;
    setCreatingSpot(true);
    reverseAbortRef.current?.abort();
    try {
      const attempt =
        saveAttempt ??
        beginSpotSave(
          {
            title: draftTitle.trim(),
            location_label: draftLocationLabel.trim() || null,
            lat: draft.lat,
            lng: draft.lng,
            status: 'want_to_go',
            summary: draftSummary.trim() || null,
          },
          { linkUrl: draftLinkUrl.trim() || null, listId: draftAttachListId },
        );

      const result = await createSpot(attempt);
      switch (result.kind) {
        case 'unknown':
          setSaveAttempt(result.attempt);
          return;
        case 'unsupported':
          notifyError('This server version cannot save spots from this web client.');
          return;
        case 'conflict':
          setSaveAttempt(attempt);
          setSaveConflict(true);
          return;
        case 'too-large':
          notifyError(
            saveAttempt
              ? 'The server rejected the retry. Check the journal before discarding this draft.'
              : 'This draft is too large. Shorten the title or note and save again.',
          );
          return;
        case 'rejected':
          notifyError('Could not save spot. Check your session, title and coordinates.');
          return;
        case 'saved':
          break;
      }

      const { spot } = result;
      abandonDraft();
      queryClient.setQueryData(spotQuery(spot.id).queryKey, spot);
      setSelectedId(spot.id);
      toast.success(`Saved "${spot.title}"`);

      void invalidateJournal(queryClient, spot.id).catch(() =>
        notifyError('Could not refresh the journal.'),
      );
      if (attempt.attachments.linkUrl || attempt.attachments.listId) {
        void saveAttachments(spot, attempt.attachments);
      }
    } catch {
      notifyError('Could not finish saving. Check your connection and try again.');
    } finally {
      savingRef.current = false;
      setCreatingSpot(false);
    }
  };

  const handleSaveMovePin = async () => {
    if (!selectedSpot || !movingPin) {
      return;
    }
    try {
      const { response } = await api.PATCH('/api/v1/spots/{id}', {
        params: { path: { id: selectedSpot.id } },
        body: { lat: movingPin.lat, lng: movingPin.lng },
      });
      if (!response.ok) {
        notifyError('Could not update pin position.');
        return;
      }
      setMovingPin(null);
      await invalidateJournal(queryClient, selectedSpot.id);
      toast.success('Pin position updated');
    } catch {
      notifyError('Network error while updating pin position.');
    }
  };

  const handleLogout = async () => {
    if (savingRef.current) {
      return;
    }
    reverseAbortRef.current?.abort();
    try {
      const { response } = await api.POST('/api/v1/auth/logout');
      if (!response.ok) {
        notifyError('Could not clear the server session; locking locally.');
      }
    } catch {
      notifyError('Could not reach server to clear session; locking locally.');
    }
    for (const request of attachmentRequests.current.values()) {
      request.abort();
    }
    attachmentRequests.current.clear();
    setAuthenticated(false);
    queryClient.clear();
    setSelectedId(null);
    setMovingPin(null);
    abandonDraft();
    setPendingAttachments({});
    setSearchQuery('');
    setDebouncedQuery('');
    setStatusFilter('all');
    setListFilter(null);
  };

  if (authError || !authChecked) {
    return (
      <main className="flex h-full w-full items-center justify-center bg-[#F7F7F5] text-xs text-[#52525B]">
        {authError ? (
          <div className="text-center">
            <p role="alert">Could not reach Trailmark to check your session.</p>
            <button type="button" className="mt-2 underline" onClick={() => checkAuth()}>
              Try again
            </button>
          </div>
        ) : (
          'Loading Trailmark…'
        )}
      </main>
    );
  }

  if (authRequired && !authenticated) {
    return <AuthGate onAuthenticated={() => checkAuth()} />;
  }

  const draftTargetList = lists.find((l) => l.id === draftAttachListId) ?? null;

  const pending = selectedId ? pendingAttachments[selectedId] : undefined;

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
          if (savingRef.current || saveAttempt) {
            return;
          }
          abandonDraft();
          setMovingPin(null);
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
              if (savingRef.current || saveAttempt) {
                return;
              }
              abandonDraft();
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
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Map view options"
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/95 text-[#18181B] backdrop-blur transition-transform active:scale-[0.96]"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <Layers className="h-4 w-4" />
              </button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent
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
                      terrain3d ? 'bg-[#18181B] text-white' : 'bg-[#F7F7F5] text-[#52525B]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <Mountain className="h-3.5 w-3.5" /> 3D terrain
                    </span>
                    <span>{terrain3d ? 'On' : 'Off'}</span>
                  </button>
                </div>
              </PopoverContent>
            </PopoverPortal>
          </Popover>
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
          <>
            {pending === 'saving' && (
              <p role="status" className="px-4 py-2 text-xs">
                Spot saved. Adding attachments…
              </p>
            )}
            {pending && pending !== 'saving' && (
              <div className="border-b border-[#E5E5E0] px-4 py-2 text-xs">
                <p role="status">
                  {pending.linkUrl && pending.listId
                    ? 'Spot saved. Link and list still pending.'
                    : pending.linkUrl
                      ? 'Spot saved. Link still pending.'
                      : 'Spot saved. List still pending.'}
                </p>
                {pending.linkUrl && <p className="break-all">{pending.linkUrl}</p>}
                <button
                  type="button"
                  className="mt-1 font-medium text-[#1F5E3B] underline"
                  onClick={() => void saveAttachments(selectedSpot, pending, true)}
                >
                  Retry attachments
                </button>
                <button
                  type="button"
                  className="ml-3 underline"
                  onClick={() => clearAttachments(selectedSpot.id)}
                >
                  Dismiss
                </button>
              </div>
            )}
            <SpotDetailDrawer
              key={selectedSpot.id}
              spot={selectedSpot}
              allLists={lists}
              movingPin={movingPin}
              onStartMovePin={() => setMovingPin({ lat: selectedSpot.lat, lng: selectedSpot.lng })}
              onCancelMovePin={() => setMovingPin(null)}
              onSaveMovePin={handleSaveMovePin}
              onClose={() => {
                setSelectedId(null);
                setMovingPin(null);
              }}
              onChanged={() => invalidateJournal(queryClient, selectedSpot.id)}
              onDeleted={async () => {
                setSelectedId((id) => (id === selectedSpot.id ? null : id));
                setMovingPin(null);
                clearAttachments(selectedSpot.id);
                await queryClient.cancelQueries({ queryKey: spotQuery(selectedSpot.id).queryKey });
                queryClient.removeQueries({ queryKey: spotQuery(selectedSpot.id).queryKey });
                await invalidateJournal(queryClient);
              }}
              onError={notifyError}
            />
          </>
        ) : draft ? (
          <DraftSpotForm
            draft={draft}
            title={draftTitle}
            locationLabel={draftLocationLabel}
            linkUrl={draftLinkUrl}
            summary={draftSummary}
            targetList={draftTargetList}
            creating={creatingSpot}
            recovery={saveConflict ? 'conflict' : saveAttempt ? 'unknown' : null}
            onTitleChange={setDraftTitle}
            onClearLocationLabel={() => setDraftLocationLabel('')}
            onLinkUrlChange={setDraftLinkUrl}
            onSummaryChange={setDraftSummary}
            onToggleSnapped={() => {
              setDraft((prev) => {
                if (!prev || !prev.snappedCoords) {
                  return prev;
                }
                const nextSnapped = !prev.usingSnapped;
                return {
                  ...prev,
                  usingSnapped: nextSnapped,
                  lat: nextSnapped ? prev.snappedCoords.lat : prev.rawCoords.lat,
                  lng: nextSnapped ? prev.snappedCoords.lng : prev.rawCoords.lng,
                };
              });
            }}
            onClearTargetList={() => setDraftAttachListId(null)}
            onCancel={abandonDraft}
            onSubmit={(e) => void handleCreateSpot(e)}
          />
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
                onChanged={() => invalidateJournal(queryClient)}
                onError={notifyError}
              />
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
              {spotResults.isPending ? (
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
                          if (savingRef.current || saveAttempt) {
                            return;
                          }
                          abandonDraft();
                          setMovingPin(null);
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
