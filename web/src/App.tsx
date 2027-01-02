import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Popover, PopoverContent, PopoverPortal, PopoverTrigger } from '@radix-ui/react-popover';
import {
  Check,
  Focus,
  Layers,
  LogOut,
  MapPin,
  Mountain,
  Route,
  Search,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';

import { readAuthStatus } from './api/auth';
import { api, uploadTrackGpx } from './api/client';
import type { SpotDetail, SpotSummary, TrackBBox, TrackPoint } from './api/client';
import { invalidateJournal, listsQuery, spotQuery, spotsQuery } from './api/queries';
import type { VisitFilter } from './api/queries';
import {
  attachToSpot,
  beginSpotSave,
  clearPendingSpotSave,
  createSpot,
  loadPendingSpotSave,
  persistPendingSpotSave,
  retrySpotAttachments,
} from './api/saveSpot';
import type { AttachmentResult, SpotSaveAttempt } from './api/saveSpot';
import { AuthGate } from './components/AuthGate';
import { DraftSpotForm } from './components/DraftSpotForm';
import type { DraftState } from './components/DraftSpotForm';
import { ListManager } from './components/ListManager';
import { MobileSheetContainer } from './components/MobileSheetContainer';
import { RouteTrace } from './components/RouteTrace';
import { SearchBar } from './components/SearchBar';
import { SpotDetailDrawer } from './components/SpotDetailDrawer';
import {
  findNearbySpots,
  formatDistance,
  formatElevation,
  MAX_GPX_UPLOAD_BYTES,
  parseGpxPreview,
} from './lib/gpx';
import { defaultLabelsForUrl } from './lib/links';
import { computeMapPadding, getSheetVisibleHeightPx } from './lib/sheetMath';
import type { SheetLevel } from './lib/sheetMath';
import { MAP_VIEWS } from './map/basemaps';
import type { MapViewId } from './map/basemaps';
import { MapCanvas } from './map/MapCanvas';
import type { MapPickEvent } from './map/MapCanvas';

const EMPTY_SPOTS: Array<SpotSummary> = [];

function isFileDrag(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes('Files');
}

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
  const [tokenAuth, setTokenAuth] = useState(false);
  const [logoutUrl, setLogoutUrl] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const [authError, setAuthError] = useState(false);
  const queryClient = useQueryClient();
  const [visitFilter, setVisitFilter] = useState<VisitFilter>('all');
  const [listFilter, setListFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [initialRecovered] = useState<SpotSaveAttempt | null>(() => loadPendingSpotSave());

  const [mapView, setMapView] = useState<MapViewId>('map');
  const [terrain3d, setTerrain3d] = useState(false);
  const [showAllTracks, setShowAllTracks] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const isMobile = viewport.width < 768;
  const [sheetLevel, setSheetLevel] = useState<SheetLevel>(() =>
    initialRecovered ? 'half' : 'peek',
  );
  const [chromeMetrics, setChromeMetrics] = useState({
    topBottomPx: 64,
    desktopPanelRightPx: 392,
  });
  const topChromeRef = useRef<HTMLDivElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredSpotId, setHoveredSpotId] = useState<string | null>(null);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [scrubPoint, setScrubPoint] = useState<TrackPoint | null>(null);
  const [movingPin, setMovingPin] = useState<{ lat: number; lng: number } | null>(null);
  const [pendingGoogleLink, setPendingGoogleLink] = useState<{
    url: string;
    suggestedTitle?: string;
  } | null>(null);

  const [draft, setDraft] = useState<DraftState | null>(() =>
    initialRecovered
      ? {
          lat: initialRecovered.body.lat,
          lng: initialRecovered.body.lng,
          rawCoords: { lat: initialRecovered.body.lat, lng: initialRecovered.body.lng },
          snappedCoords: null,
          snappedTitle: null,
          usingSnapped: false,
          reverseSuggestion: null,
        }
      : null,
  );
  const [draftTitle, setDraftTitle] = useState(() => initialRecovered?.body.title ?? '');
  const [draftLocationLabel, setDraftLocationLabel] = useState(
    () => initialRecovered?.body.location_label ?? '',
  );
  const [draftSummary, setDraftSummary] = useState(() => initialRecovered?.body.summary ?? '');
  const [draftLinkUrl, setDraftLinkUrl] = useState(
    () => initialRecovered?.body.links?.[0]?.url ?? '',
  );
  const [draftAttachListId, setDraftAttachListId] = useState<string | null>(
    () => initialRecovered?.body.list_ids?.[0] ?? null,
  );
  const [creatingSpot, setCreatingSpot] = useState(false);
  const [attachingGpx, setAttachingGpx] = useState(false);
  const [isDraggingGpx, setIsDraggingGpx] = useState(false);
  const [saveAttempt, setSaveAttempt] = useState<SpotSaveAttempt | null>(() => initialRecovered);
  const [saveConflict, setSaveConflict] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    Record<string, AttachmentResult | 'saving'>
  >({});
  const savingRef = useRef(false);
  const dragDepthRef = useRef(0);
  const gpxInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentRequests = useRef(new Map<string, AbortController>());

  const [flyTo, setFlyTo] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [fitBounds, setFitBounds] = useState<{ bbox: TrackBBox; seq: number } | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const ready = authChecked && (!authRequired || authenticated);
  const spotResults = useQuery({
    ...spotsQuery(visitFilter, listFilter, debouncedQuery),
    enabled: ready,
  });
  const listResults = useQuery({ ...listsQuery, enabled: ready });
  const detail = useQuery({ ...spotQuery(selectedId), enabled: ready && selectedId !== null });
  const spots = spotResults.data ?? EMPTY_SPOTS;
  const lists = listResults.data ?? [];
  const selectedSpot = detail.data;
  const selectedSpotTracks = selectedSpot?.tracks ?? [];
  const resolvedActiveTrackId =
    selectedSpotTracks.find((t) => t.id === activeTrackId)?.id ?? selectedSpotTracks[0]?.id ?? null;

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
      setTokenAuth(data.token_auth);
      setLogoutUrl(data.logout_url ?? null);
      setAuthChecked(true);
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    checkAuth(controller.signal);
    return () => controller.abort();
  }, [checkAuth]);

  useEffect(() => {
    const updateViewport = () => {
      setViewport({
        width: window.innerWidth,
        height: window.visualViewport?.height ?? window.innerHeight,
      });
    };
    window.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('resize', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('resize', updateViewport);
    };
  }, []);

  useEffect(() => {
    if (!ready) {
      return;
    }
    const measure = () => {
      const topRect = topChromeRef.current?.getBoundingClientRect();
      const panelRect = asideRef.current?.getBoundingClientRect();
      const nextTop = topRect ? Math.round(topRect.bottom) : 64;
      const nextRight = !isMobile && panelRect ? Math.round(panelRect.right) : 0;
      setChromeMetrics((prev) =>
        prev.topBottomPx === nextTop && prev.desktopPanelRightPx === nextRight
          ? prev
          : { topBottomPx: nextTop, desktopPanelRightPx: nextRight },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver(measure);
    if (topChromeRef.current) {
      ro.observe(topChromeRef.current);
    }
    if (asideRef.current) {
      ro.observe(asideRef.current);
    }
    return () => ro.disconnect();
  }, [ready, isMobile, selectedId, draft, movingPin]);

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
    clearPendingSpotSave();
    setSaveAttempt(null);
    setSaveConflict(false);
    setDraft(null);
    setDraftTitle('');
    setDraftLocationLabel('');
    setDraftSummary('');
    setDraftLinkUrl('');
    setDraftAttachListId(null);
    setPendingGoogleLink(null);
    setSheetLevel('peek');
  }, []);

  const clearSpotSelection = useCallback(() => {
    setSelectedId(null);
    setActiveTrackId(null);
    setScrubPoint(null);
    setMovingPin(null);
    setSheetLevel('peek');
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
      } else if (pendingGoogleLink) {
        setPendingGoogleLink(null);
      } else if (draft) {
        if (!savingRef.current && !saveAttempt) {
          abandonDraft();
        }
      } else if (selectedId) {
        clearSpotSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    draft,
    selectedId,
    movingPin,
    pendingGoogleLink,
    saveAttempt,
    abandonDraft,
    clearSpotSelection,
  ]);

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
      clearSpotSelection();
      const staged = pendingGoogleLink;
      setPendingGoogleLink(null);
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
      setDraftTitle(staged?.suggestedTitle ?? snapped?.title ?? '');
      setDraftLocationLabel('');
      setDraftSummary('');
      setDraftLinkUrl(staged?.url ?? '');
      setDraftAttachListId(listFilter);
      setSheetLevel('half');
      void fetchReverseForDraft(
        activeCoords.lat,
        activeCoords.lng,
        staged?.suggestedTitle ?? snapped?.title ?? null,
      );
    },
    [listFilter, fetchReverseForDraft, pendingGoogleLink, saveAttempt, clearSpotSelection],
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
      if (result.rejected?.gpx) {
        notifyError('Spot saved. GPX route was rejected. Attach it from the spot details.');
      }
      if (result.gpx) {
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

  const handleGpxFile = useCallback(
    async (file: File) => {
      if (savingRef.current || saveAttempt || attachingGpx) {
        return;
      }
      if (file.size > MAX_GPX_UPLOAD_BYTES) {
        notifyError('GPX file exceeds the 10 MB limit.');
        return;
      }
      try {
        const xmlText = await file.text();
        const preview = parseGpxPreview(xmlText, file.name);
        let allSpots: Array<SpotSummary>;
        try {
          allSpots = await queryClient.fetchQuery({
            ...spotsQuery('all', null, ''),
            staleTime: 0,
          });
        } catch {
          allSpots = spots;
        }
        const nearbyMatches = findNearbySpots(preview.start, allSpots);
        abandonDraft();
        clearSpotSelection();
        setDraft({
          lat: preview.start.lat,
          lng: preview.start.lng,
          rawCoords: preview.start,
          snappedCoords: null,
          snappedTitle: null,
          usingSnapped: false,
          reverseSuggestion: null,
          gpxPreview: preview,
          gpxFile: file,
          nearbyMatches,
        });
        setDraftTitle(preview.name);
        setDraftLocationLabel('');
        setDraftSummary('');
        setDraftLinkUrl('');
        setDraftAttachListId(listFilter);
        setSheetLevel('half');
        setFitBounds({ bbox: preview.bbox, seq: Date.now() });
        void fetchReverseForDraft(preview.start.lat, preview.start.lng, preview.name);
      } catch (error) {
        notifyError(error instanceof Error ? error.message : 'Could not parse GPX file.');
      }
    },
    [
      abandonDraft,
      attachingGpx,
      clearSpotSelection,
      fetchReverseForDraft,
      listFilter,
      notifyError,
      queryClient,
      saveAttempt,
      spots,
    ],
  );

  const handleAttachDraftGpxToExisting = async (spotId: string) => {
    if (!draft?.gpxFile || attachingGpx || savingRef.current) {
      return;
    }
    setAttachingGpx(true);
    try {
      const { data, response } = await uploadTrackGpx(spotId, draft.gpxFile, {
        name: draftTitle.trim() || draft.gpxPreview?.name || null,
        filename: draft.gpxFile.name,
      });
      if (response.status === 409) {
        notifyError('This exact GPX track is already attached to that spot.');
        return;
      }
      if (!response.ok || !data) {
        notifyError('Could not attach GPX route to that spot.');
        return;
      }
      abandonDraft();
      setSelectedId(spotId);
      setActiveTrackId(data.id);
      setScrubPoint(null);
      setSheetLevel('half');
      setFitBounds({ bbox: data.bbox, seq: Date.now() });
      await invalidateJournal(queryClient, spotId);
      toast.success(`Attached "${data.name}"`);
    } catch {
      notifyError('Network error while attaching GPX route.');
    } finally {
      setAttachingGpx(false);
    }
  };

  const handleCreateSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draftTitle.trim() || savingRef.current || saveConflict) {
      return;
    }
    savingRef.current = true;
    setCreatingSpot(true);
    reverseAbortRef.current?.abort();
    let attempt: SpotSaveAttempt | null = null;
    try {
      const gpxAttachment = draft.gpxFile
        ? {
            content: draft.gpxFile,
            filename: draft.gpxFile.name,
            name: draftTitle.trim() || draft.gpxPreview?.name || null,
          }
        : null;
      const trimmedLinkUrl = draftLinkUrl.trim();
      attempt =
        saveAttempt ??
        beginSpotSave(
          {
            title: draftTitle.trim(),
            location_label: draftLocationLabel.trim() || null,
            lat: draft.lat,
            lng: draft.lng,
            summary: draftSummary.trim() || null,
            list_ids: draftAttachListId ? [draftAttachListId] : [],
            links: trimmedLinkUrl
              ? [{ url: trimmedLinkUrl, labels: defaultLabelsForUrl(trimmedLinkUrl) }]
              : [],
          },
          { gpx: gpxAttachment },
        );

      persistPendingSpotSave(attempt);
      const result = await createSpot(attempt);
      switch (result.kind) {
        case 'unknown':
          setSaveAttempt(result.attempt);
          return;
        case 'unsupported':
          if (!saveAttempt) {
            clearPendingSpotSave();
          }
          notifyError('This server version cannot save spots from this web client.');
          return;
        case 'conflict':
          setSaveAttempt(attempt);
          setSaveConflict(true);
          return;
        case 'too-large':
          if (!saveAttempt) {
            clearPendingSpotSave();
          }
          notifyError(
            saveAttempt
              ? 'The server rejected the retry. Check the journal before discarding this draft.'
              : 'This draft is too large. Shorten the title or note and save again.',
          );
          return;
        case 'rejected':
          if (!saveAttempt) {
            clearPendingSpotSave();
          }
          notifyError(
            result.message ?? 'Could not save spot. Check your session, title and coordinates.',
          );
          return;
        case 'saved':
          break;
      }

      const { spot, droppedFields } = result;
      abandonDraft();
      queryClient.setQueryData(spotQuery(spot.id).queryKey, spot);
      setSelectedId(spot.id);
      setSheetLevel('half');
      const gpxNeedsReattach = Boolean(attempt.hadGpxBeforeReload && !attempt.attachments.gpx);
      if (droppedFields) {
        notifyError(
          gpxNeedsReattach
            ? 'Spot saved, but this server version ignored initial lists or links. Re-attach your GPX file from spot details.'
            : 'Spot saved, but this server version ignored initial lists or links. Add them in spot details or update the server.',
        );
      } else if (gpxNeedsReattach) {
        toast.success(`Saved "${spot.title}". Re-attach your GPX file from spot details.`);
      } else {
        toast.success(`Saved "${spot.title}"`);
      }

      void invalidateJournal(queryClient, spot.id).catch(() =>
        notifyError('Could not refresh the journal.'),
      );
      if (attempt.attachments.gpx) {
        void saveAttachments(spot, attempt.attachments);
      }
    } catch {
      if (attempt) {
        setSaveAttempt(attempt);
      }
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
    queryClient.clear();
    setSelectedId(null);
    setHoveredSpotId(null);
    setActiveTrackId(null);
    setScrubPoint(null);
    setMovingPin(null);
    abandonDraft();
    setPendingAttachments({});
    setSearchQuery('');
    setDebouncedQuery('');
    setVisitFilter('all');
    setListFilter(null);
    if (logoutUrl) {
      setSigningOut(true);
      window.location.assign(logoutUrl);
      return;
    }
    setAuthenticated(false);
  };

  if (signingOut) {
    return (
      <main className="flex h-full w-full items-center justify-center bg-canvas text-xs text-muted">
        Signing out…
      </main>
    );
  }

  if (authError || !authChecked) {
    return (
      <main className="flex h-full w-full items-center justify-center bg-canvas text-xs text-muted">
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
    if (!tokenAuth) {
      return (
        <main className="flex h-full w-full items-center justify-center bg-canvas p-4 text-xs text-muted">
          <div className="text-center">
            <p role="alert">Sign in via Cloudflare Access to continue.</p>
            <button
              type="button"
              className="mt-2 underline"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </div>
        </main>
      );
    }
    return <AuthGate onAuthenticated={() => checkAuth()} />;
  }

  const draftTargetList = lists.find((l) => l.id === draftAttachListId) ?? null;

  const pending = selectedId ? pendingAttachments[selectedId] : undefined;
  const hideMobileSearch =
    isMobile && (selectedId !== null || draft !== null || movingPin !== null);
  const activeTrack =
    selectedSpotTracks.find((t) => t.id === resolvedActiveTrackId) ?? selectedSpotTracks[0] ?? null;
  const activeBBox = activeTrack?.bbox ?? draft?.gpxPreview?.bbox ?? null;
  const mobileCameraVisiblePx =
    selectedId !== null || draft !== null
      ? getSheetVisibleHeightPx(sheetLevel === 'peek' ? 'peek' : 'half', viewport.height)
      : getSheetVisibleHeightPx('peek', viewport.height);
  const mapPadding = computeMapPadding({
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    isMobile,
    desktopPanelRightPx: chromeMetrics.desktopPanelRightPx,
    topChromeBottomPx: hideMobileSearch ? 12 : chromeMetrics.topBottomPx,
    mobileSheetVisiblePx: mobileCameraVisiblePx,
  });

  const handleFitActiveRoute = () => {
    if (activeBBox) {
      setFitBounds({ bbox: activeBBox, seq: Date.now() });
      return;
    }
    if (selectedSpot) {
      setFlyTo({ lat: selectedSpot.lat, lng: selectedSpot.lng, zoom: 14, seq: Date.now() });
      return;
    }
    if (draft) {
      setFlyTo({ lat: draft.lat, lng: draft.lng, zoom: 14, seq: Date.now() });
    }
  };

  const showFitButton =
    (activeBBox !== null || selectedSpot !== undefined || draft !== null) &&
    (!isMobile || sheetLevel !== 'full');
  const mobileSheetVisiblePx = getSheetVisibleHeightPx(sheetLevel, viewport.height);
  const mobileFitBottomPx = mobileSheetVisiblePx + 12;
  const rootStyle: (CSSProperties & { '--mobile-sheet-visible'?: string }) | undefined = isMobile
    ? { '--mobile-sheet-visible': `${mobileSheetVisiblePx}px` }
    : undefined;

  return (
    <div
      className="relative h-full w-full overflow-clip bg-canvas"
      style={rootStyle}
      onDragEnter={(e) => {
        if (!isFileDrag(e)) {
          return;
        }
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDraggingGpx(true);
      }}
      onDragOver={(e) => {
        if (!isFileDrag(e)) {
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) {
          return;
        }
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDraggingGpx(false);
        }
      }}
      onDrop={(e) => {
        if (!isFileDrag(e)) {
          return;
        }
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDraggingGpx(false);
        const files = Array.from(e.dataTransfer.files);
        const gpxFile = files.find((f) => f.name.toLowerCase().endsWith('.gpx')) ?? files[0];
        if (gpxFile) {
          void handleGpxFile(gpxFile);
        }
      }}
    >
      <Toaster
        position={isMobile ? 'top-center' : 'bottom-right'}
        offset={{ bottom: 44, right: 56 }}
        mobileOffset={{ top: 'calc(env(safe-area-inset-top, 0px) + 64px)' }}
        richColors
        closeButton
      />

      <input
        ref={gpxInputRef}
        type="file"
        accept=".gpx,application/gpx+xml,text/xml,application/xml"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            void handleGpxFile(file);
          }
        }}
      />

      {isDraggingGpx && (
        <div
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-pine/12 backdrop-blur-[2px]"
          role="status"
          aria-live="polite"
        >
          <div className="drop-overlay-animated flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-pine bg-paper/95 px-8 py-6 text-center shadow-xl">
            <Route className="h-7 w-7 text-rust" />
            <p className="text-sm font-semibold text-ink">Drop GPX file to preview route</p>
          </div>
        </div>
      )}

      <MapCanvas
        spots={spots}
        selectedSpotId={selectedId}
        hoveredSpotId={hoveredSpotId}
        showAllTracks={showAllTracks}
        selectedSpotTracks={selectedSpotTracks}
        activeTrackId={resolvedActiveTrackId}
        draftPoint={draft ? { lat: draft.lat, lng: draft.lng } : null}
        draftGpxPreview={draft?.gpxPreview ?? null}
        scrubPoint={scrubPoint}
        movingPin={movingPin}
        mapView={mapView}
        terrain3d={terrain3d}
        mapPadding={mapPadding}
        flyTo={flyTo}
        fitBounds={fitBounds}
        onSelectSpot={(id) => {
          if (savingRef.current || saveAttempt) {
            return;
          }
          abandonDraft();
          setMovingPin(null);
          setActiveTrackId(null);
          setScrubPoint(null);
          setSelectedId(id);
          setSheetLevel('half');
        }}
        onSelectTrack={(trackId) => {
          setActiveTrackId(trackId);
          setScrubPoint(null);
          const chosen = selectedSpotTracks.find((t) => t.id === trackId);
          if (chosen) {
            setFitBounds({ bbox: chosen.bbox, seq: Date.now() });
          }
        }}
        onHoverSpot={setHoveredSpotId}
        onPickPoint={handleMapPick}
        onMovePinCoords={(coords) => setMovingPin(coords)}
      />

      {/* Top Overlay Bar: Search + Unified Map Views */}
      <div
        ref={topChromeRef}
        className={`pointer-events-none absolute left-3 right-3 z-10 flex items-start gap-2 md:left-[25rem] md:right-4 md:top-4 ${
          hideMobileSearch ? 'justify-end' : 'justify-between'
        }`}
        style={!isMobile ? undefined : { top: 'max(0.75rem, env(safe-area-inset-top))' }}
      >
        {!hideMobileSearch && (
          <div className="pointer-events-auto flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <SearchBar
                onPickLocation={(picked) => {
                  if (savingRef.current || saveAttempt) {
                    return;
                  }
                  const staged = picked.attachedUrl ? null : pendingGoogleLink;
                  abandonDraft();
                  clearSpotSelection();
                  setDraft({
                    lat: picked.lat,
                    lng: picked.lng,
                    rawCoords: { lat: picked.lat, lng: picked.lng },
                    snappedCoords: null,
                    snappedTitle: null,
                    usingSnapped: false,
                    reverseSuggestion: null,
                  });
                  setDraftTitle(staged?.suggestedTitle ?? picked.suggestedTitle ?? '');
                  setDraftLocationLabel(picked.locationLabel ?? '');
                  setDraftSummary('');
                  setDraftLinkUrl(picked.attachedUrl ?? staged?.url ?? '');
                  setDraftAttachListId(listFilter);
                  setSheetLevel('half');
                  setFlyTo({ lat: picked.lat, lng: picked.lng, zoom: 12, seq: Date.now() });
                }}
                onNeedsLocation={(info) => {
                  if (savingRef.current || saveAttempt) {
                    return;
                  }
                  abandonDraft();
                  clearSpotSelection();
                  setPendingGoogleLink({
                    url: info.resolvedUrl,
                    ...(info.suggestedTitle !== undefined && {
                      suggestedTitle: info.suggestedTitle,
                    }),
                  });
                }}
                onError={notifyError}
              />
            </div>
            {pendingGoogleLink && (
              <div
                role="status"
                className="flex max-w-md items-center justify-between gap-2 rounded-xl bg-pine-soft px-3 py-2 text-xs text-pine"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <span className="truncate font-medium">
                  {pendingGoogleLink.suggestedTitle
                    ? `Pick a result or tap the map for “${pendingGoogleLink.suggestedTitle}”`
                    : 'Pick a search result or tap the map to place this link'}
                </span>
                <button
                  type="button"
                  onClick={() => setPendingGoogleLink(null)}
                  className="shrink-0 font-semibold underline"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}

        {/* Desktop Unified View Switcher + Tracks + 3D Relief */}
        <div className="pointer-events-auto hidden items-center gap-1.5 lg:flex">
          <div
            className="flex items-center gap-1 rounded-xl bg-paper/95 p-1 backdrop-blur"
            style={{ boxShadow: 'var(--shadow-panel)' }}
            role="group"
            aria-label="Map view"
          >
            <Layers className="ml-1.5 mr-0.5 h-3.5 w-3.5 text-muted" aria-hidden="true" />
            {MAP_VIEWS.map((view) => (
              <button
                key={view.id}
                type="button"
                onClick={() => setMapView(view.id)}
                aria-pressed={mapView === view.id}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                  mapView === view.id
                    ? 'bg-pine text-white'
                    : 'text-muted hover:bg-fog hover:text-ink'
                }`}
              >
                {view.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowAllTracks((v) => !v)}
            aria-pressed={showAllTracks}
            title="Show all GPX routes on the map"
            className={`flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium backdrop-blur transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
              showAllTracks ? 'bg-pine text-white' : 'bg-paper/95 text-muted hover:text-ink'
            }`}
            style={{ boxShadow: 'var(--shadow-panel)' }}
          >
            <Route className="h-3.5 w-3.5" aria-hidden="true" /> Tracks
          </button>

          <button
            type="button"
            onClick={() => setTerrain3d((v) => !v)}
            aria-pressed={terrain3d}
            title="Toggle 3D mountain terrain"
            className={`flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium backdrop-blur transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
              terrain3d ? 'bg-ink text-white' : 'bg-paper/95 text-muted hover:text-ink'
            }`}
            style={{ boxShadow: 'var(--shadow-panel)' }}
          >
            <Mountain className="h-3.5 w-3.5" aria-hidden="true" /> 3D
          </button>
        </div>

        {/* Compact Layers Popover on narrow viewports */}
        <div className="pointer-events-auto lg:hidden">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Map view options"
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-paper/95 text-ink backdrop-blur transition-transform active:scale-[0.96]"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <Layers className="h-4 w-4" />
              </button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent
                align="end"
                sideOffset={8}
                className="popover-animated z-30 w-52 rounded-xl bg-paper p-2.5"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-subtle">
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
                        mapView === view.id ? 'bg-pine text-white' : 'bg-fog text-muted'
                      }`}
                    >
                      {view.label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 space-y-1.5 border-t border-rule pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAllTracks((v) => !v)}
                    aria-pressed={showAllTracks}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                      showAllTracks ? 'bg-pine text-white' : 'bg-fog text-muted'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <Route className="h-3.5 w-3.5" /> All tracks
                    </span>
                    <span>{showAllTracks ? 'On' : 'Off'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTerrain3d((v) => !v)}
                    aria-pressed={terrain3d}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                      terrain3d ? 'bg-ink text-white' : 'bg-fog text-muted'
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

      {showFitButton && (
        <button
          type="button"
          onClick={handleFitActiveRoute}
          aria-label={activeBBox ? 'Fit route' : 'Center on spot'}
          title={activeBBox ? 'Fit route in view' : 'Center map on spot'}
          className="absolute right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-paper/95 text-ink backdrop-blur transition-[bottom,transform,background-color] duration-[280ms] ease-[var(--ease-drawer)] hover:bg-fog active:scale-[0.96] motion-reduce:transition-none md:bottom-auto md:right-4 md:top-[64px] md:h-9 md:w-9"
          style={{
            boxShadow: 'var(--shadow-panel)',
            ...(isMobile ? { bottom: `${mobileFitBottomPx}px` } : null),
          }}
        >
          <Focus className="h-4 w-4" aria-hidden="true" />
        </button>
      )}

      {/* Spots Panel: Floating shrink-wrap card on desktop, 3-stop bottom sheet on mobile */}
      <MobileSheetContainer
        asideRef={asideRef}
        isMobile={isMobile}
        viewportHeight={viewport.height}
        level={sheetLevel}
        onLevelChange={setSheetLevel}
        ariaLabel="Saved hiking spots"
      >
        {selectedSpot ? (
          <>
            {pending === 'saving' && (
              <p role="status" className="px-4 py-2 text-xs text-muted">
                Spot saved. Adding attachments…
              </p>
            )}
            {pending && pending !== 'saving' && (
              <div className="border-b border-rule px-4 py-2 text-xs">
                <p role="status" className="text-ink">
                  Spot saved. GPX route still pending.
                </p>
                {pending.gpx && <p className="truncate text-muted">{pending.gpx.filename}</p>}
                <button
                  type="button"
                  className="mt-1 font-medium text-pine underline"
                  onClick={() => void saveAttachments(selectedSpot, pending, true)}
                >
                  Retry attachments
                </button>
                <button
                  type="button"
                  className="ml-3 text-muted underline"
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
              activeTrackId={resolvedActiveTrackId}
              onSelectTrack={(trackId) => {
                setActiveTrackId(trackId);
                setScrubPoint(null);
                const chosen = selectedSpot.tracks.find((t) => t.id === trackId);
                if (chosen) {
                  setFitBounds({ bbox: chosen.bbox, seq: Date.now() });
                }
              }}
              onHoverTrackPoint={setScrubPoint}
              onStartMovePin={() => setMovingPin({ lat: selectedSpot.lat, lng: selectedSpot.lng })}
              onCancelMovePin={() => setMovingPin(null)}
              onSaveMovePin={handleSaveMovePin}
              onClose={clearSpotSelection}
              onChanged={() => invalidateJournal(queryClient, selectedSpot.id)}
              onDeleted={async () => {
                setSelectedId((id) => (id === selectedSpot.id ? null : id));
                setActiveTrackId(null);
                setScrubPoint(null);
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
            attachingToExisting={attachingGpx}
            recovery={saveConflict ? 'conflict' : saveAttempt ? 'unknown' : null}
            gpxLostAfterReload={Boolean(saveAttempt?.hadGpxBeforeReload)}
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
            onAttachGpxToExisting={(spotId) => void handleAttachDraftGpxToExisting(spotId)}
            onCancel={abandonDraft}
            onSubmit={(e) => void handleCreateSpot(e)}
          />
        ) : (
          <>
            <header className="shrink-0 border-b border-rule px-5 pt-2 pb-2.5 md:pt-4 md:pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <img src="/mark.svg" alt="" className="h-5 w-auto" />
                  <h1 className="text-lg font-bold tracking-tight text-pine">Trailmark</h1>
                </div>
                <div className="flex items-center gap-1.5">
                  {spots.length > 0 && (
                    <span className="text-xs tabular-nums text-subtle">{spots.length}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => gpxInputRef.current?.click()}
                    aria-label="Import GPX file"
                    title="Import .gpx route"
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-fog px-2.5 text-xs font-medium text-pine transition-[transform,background-color,color] duration-150 hover:bg-pine hover:text-white active:scale-[0.97]"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" /> GPX
                  </button>
                  {authRequired && (
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      aria-label="Lock map"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-fog hover:text-ink"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div
                className="mt-3 flex items-center gap-5 border-b border-rule"
                role="group"
                aria-label="Filter by visit status"
              >
                {(
                  [
                    ['all', 'All'],
                    ['unvisited', 'To explore'],
                    ['visited', 'Visited'],
                  ] as const
                ).map(([value, label]) => {
                  const active = visitFilter === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setVisitFilter(value)}
                      className={`relative pb-2.5 text-xs font-medium transition-colors ${
                        active ? 'font-semibold text-pine' : 'text-muted hover:text-ink'
                      }`}
                    >
                      {label}
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-pine"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {(!isMobile || sheetLevel !== 'peek') &&
                (spots.length > 0 ||
                  lists.length > 0 ||
                  Boolean(searchQuery) ||
                  listFilter !== null ||
                  visitFilter !== 'all') && (
                  <>
                    <div className="mt-3 flex items-center gap-1.5 rounded-xl border border-rule bg-fog/70 px-2.5 py-1.5 focus-within:border-pine focus-within:bg-paper">
                      <Search className="h-3.5 w-3.5 shrink-0 text-subtle" aria-hidden="true" />
                      <label htmlFor="spot-filter-q" className="sr-only">
                        Filter saved spots, regions, and visit notes
                      </label>
                      <input
                        id="spot-filter-q"
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter spots & notes…"
                        className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-subtle focus:outline-none"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Clear filter"
                          className="rounded p-0.5 text-muted hover:bg-paper"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <ListManager
                      lists={lists}
                      selectedListId={listFilter}
                      onSelectList={setListFilter}
                      onChanged={() => invalidateJournal(queryClient)}
                      onError={notifyError}
                    />
                  </>
                )}
            </header>

            <div className="sheet-scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-1">
              {spotResults.isPending ? (
                <p className="p-4 text-xs text-muted">Loading spots…</p>
              ) : spots.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  {debouncedQuery || listFilter || visitFilter !== 'all' ? (
                    <>
                      <p className="text-sm font-medium text-ink">No matching spots</p>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setListFilter(null);
                          setVisitFilter('all');
                        }}
                        className="mt-2.5 rounded-lg bg-fog px-3 py-1.5 text-xs font-medium text-pine transition-transform hover:bg-pine-soft active:scale-[0.97]"
                      >
                        Clear filters
                      </button>
                    </>
                  ) : (
                    <>
                      <img src="/mark.svg" alt="" className="mx-auto mb-3 h-7 w-auto opacity-90" />
                      <p className="text-sm font-semibold text-ink">Your trail map is empty</p>
                      <p className="mt-1 text-xs text-muted">
                        Tap the map, search a place, or drop a .gpx file.
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-rule">
                  {spots.map((s) => {
                    const visited = s.visit_count > 0;
                    const hasPreview = Boolean(s.primary_preview_coords?.length);
                    return (
                      <li key={s.id}>
                        <button
                          type="button"
                          onMouseEnter={() => setHoveredSpotId(s.id)}
                          onMouseLeave={() =>
                            setHoveredSpotId((cur) => (cur === s.id ? null : cur))
                          }
                          onClick={() => {
                            if (savingRef.current || saveAttempt) {
                              return;
                            }
                            abandonDraft();
                            setMovingPin(null);
                            setActiveTrackId(null);
                            setScrubPoint(null);
                            setSelectedId(s.id);
                            setSheetLevel('half');
                            if (s.track_count === 0) {
                              setFlyTo({ lat: s.lat, lng: s.lng, seq: Date.now() });
                            }
                          }}
                          className="flex w-full items-center gap-3 rounded-xl px-2.5 py-3 text-left transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-fog active:scale-[0.99]"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-[15px] font-semibold tracking-tight text-ink">
                                {s.title}
                              </span>
                              {s.last_rating !== null && s.last_rating !== undefined && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium tabular-nums text-amber-800">
                                  <Star className="h-3 w-3 fill-amber text-amber" />
                                  {s.last_rating}
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                              {visited ? (
                                <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-pine">
                                  <Check className="h-3 w-3" strokeWidth={2.75} />
                                  Visited
                                </span>
                              ) : (
                                <span className="inline-flex shrink-0 items-center gap-0.5 text-subtle">
                                  <MapPin className="h-3 w-3" />
                                  To explore
                                </span>
                              )}
                              {s.location_label && (
                                <>
                                  <span aria-hidden="true" className="text-subtle">
                                    ·
                                  </span>
                                  <span className="truncate">{s.location_label}</span>
                                </>
                              )}
                            </span>
                            {s.track_count > 0 &&
                            s.primary_distance_m !== null &&
                            s.primary_distance_m !== undefined ? (
                              <span className="mt-1 block truncate font-mono text-xs font-medium tabular-nums text-pine">
                                {formatDistance(s.primary_distance_m)}
                                {s.primary_elevation_gain_m !== null &&
                                  s.primary_elevation_gain_m !== undefined &&
                                  ` · +${formatElevation(s.primary_elevation_gain_m)}`}
                                {s.track_count > 1 && ` · ${s.track_count} routes`}
                              </span>
                            ) : (
                              s.summary && (
                                <span className="mt-1 block truncate text-xs text-subtle">
                                  {s.summary}
                                </span>
                              )
                            )}
                          </span>
                          {hasPreview && s.primary_preview_coords && (
                            <RouteTrace coords={s.primary_preview_coords} latitude={s.lat} />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}
      </MobileSheetContainer>
    </div>
  );
}
