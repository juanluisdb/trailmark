import { useRef, useState } from 'react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '@radix-ui/react-dialog';
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from '@radix-ui/react-popover';
import {
  ArrowLeft,
  Check,
  Copy,
  Ellipsis,
  FolderPlus,
  Link2,
  Move,
  Navigation,
  Pencil,
  Route,
  Star,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import { api } from '../api/client';
import type { List, SpotDetail, TrackPoint } from '../api/client';
import { buildExternalMapsUrl } from '../lib/links';
import { LinkSection } from './LinkSection';
import { TrackSection } from './TrackSection';
import { VisitSection } from './VisitSection';

interface SpotDetailDrawerProps {
  spot: SpotDetail;
  allLists: Array<List>;
  movingPin: { lat: number; lng: number } | null;
  activeTrackId: string | null;
  onSelectTrack: (trackId: string) => void;
  onHoverTrackPoint: (point: TrackPoint | null) => void;
  onStartMovePin: () => void;
  onCancelMovePin: () => void;
  onSaveMovePin: () => Promise<void>;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
  onError: (msg: string) => void;
}

export function SpotDetailDrawer({
  spot,
  allLists,
  movingPin,
  activeTrackId,
  onSelectTrack,
  onHoverTrackPoint,
  onStartMovePin,
  onCancelMovePin,
  onSaveMovePin,
  onClose,
  onChanged,
  onDeleted,
  onError,
}: SpotDetailDrawerProps) {
  const [editingHeader, setEditingHeader] = useState(false);
  const [editTitle, setEditTitle] = useState(spot.title);
  const [editLocation, setEditLocation] = useState(spot.location_label ?? '');
  const [editSummary, setEditSummary] = useState(spot.summary ?? '');
  const [savingHeader, setSavingHeader] = useState(false);

  const [copiedCoords, setCopiedCoords] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [markingVisited, setMarkingVisited] = useState(false);
  const [addingVisit, setAddingVisit] = useState(false);
  const [addingLink, setAddingLink] = useState(false);
  const [showListPicker, setShowListPicker] = useState(false);
  const [uploadingTrack, setUploadingTrack] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingSpot, setDeletingSpot] = useState(false);
  const trackFileInputRef = useRef<HTMLInputElement | null>(null);
  const editTitleInputRef = useRef<HTMLInputElement | null>(null);
  const focusEditOnPopoverCloseRef = useRef(false);

  const latestRating = spot.visits.find((v) => v.rating !== null && v.rating !== undefined)?.rating;

  const handleSaveHeader = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim() || savingHeader) {
      return;
    }
    setSavingHeader(true);
    try {
      const { error } = await api.PATCH('/api/v1/spots/{id}', {
        params: { path: { id: spot.id } },
        body: {
          title: editTitle.trim(),
          location_label: editLocation.trim() ? editLocation.trim() : null,
          summary: editSummary.trim() ? editSummary.trim() : null,
        },
      });
      if (error) {
        onError('Could not update spot.');
        return;
      }
      setEditingHeader(false);
      await onChanged();
    } catch {
      onError('Network error while updating spot.');
    } finally {
      setSavingHeader(false);
    }
  };

  const handleCopyCoords = async () => {
    const text = `${spot.lat.toFixed(5)}, ${spot.lng.toFixed(5)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCoords(true);
      toast.success('Coordinates copied');
      window.setTimeout(() => setCopiedCoords(false), 1800);
    } catch {
      onError('Could not copy coordinates to clipboard.');
    }
  };

  const handleConfirmMovePin = async () => {
    if (savingPin) {
      return;
    }
    setSavingPin(true);
    try {
      await onSaveMovePin();
    } finally {
      setSavingPin(false);
    }
  };

  const handleBeenHere = async () => {
    if (markingVisited) {
      return;
    }
    setMarkingVisited(true);
    try {
      const { data, error } = await api.POST('/api/v1/spots/{id}/visits', {
        params: { path: { id: spot.id } },
        body: { visited_on: null, track_id: null, rating: null, notes: '' },
      });
      if (error || !data) {
        onError('Could not mark spot as visited.');
        return;
      }
      await onChanged();
      toast.success(`Marked "${spot.title}" visited`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void (async () => {
              try {
                const { error: delErr } = await api.DELETE('/api/v1/visits/{visit_id}', {
                  params: { path: { visit_id: data.id } },
                });
                if (delErr) {
                  onError('Could not undo visit.');
                  return;
                }
                await onChanged();
              } catch {
                onError('Network error while undoing visit.');
              }
            })();
          },
        },
      });
    } catch {
      onError('Network error while marking spot visited.');
    } finally {
      setMarkingVisited(false);
    }
  };

  const handleToggleList = async (listId: string) => {
    const attached = spot.list_ids.includes(listId);
    try {
      const { error } = attached
        ? await api.DELETE('/api/v1/lists/{list_id}/spots/{spot_id}', {
            params: { path: { list_id: listId, spot_id: spot.id } },
          })
        : await api.PUT('/api/v1/lists/{list_id}/spots/{spot_id}', {
            params: { path: { list_id: listId, spot_id: spot.id } },
          });
      if (error) {
        onError('Could not update list membership.');
        return;
      }
      await onChanged();
    } catch {
      onError('Network error while updating list membership.');
    }
  };

  const handleConfirmDeleteSpot = async () => {
    if (deletingSpot) {
      return;
    }
    setDeletingSpot(true);
    try {
      const { error } = await api.DELETE('/api/v1/spots/{id}', {
        params: { path: { id: spot.id } },
      });
      if (error) {
        onError('Could not delete spot.');
        return;
      }
      setDeleteDialogOpen(false);
      await onDeleted();
      toast(`Deleted "${spot.title}"`);
    } catch {
      onError('Network error while deleting spot.');
    } finally {
      setDeletingSpot(false);
    }
  };

  const hasAssignedLists = allLists.some((l) => spot.list_ids.includes(l.id));
  const showListsSection = allLists.length > 0 && (hasAssignedLists || showListPicker);
  const showQuietTrackTrigger = spot.tracks.length === 0;
  const showQuietLinkTrigger = spot.links.length === 0 && !addingLink;
  const showQuietListTrigger = allLists.length > 0 && !showListsSection;
  const hasQuietTriggers = showQuietTrackTrigger || showQuietLinkTrigger || showQuietListTrigger;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-paper">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule px-4 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-fog hover:text-ink active:scale-[0.97]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Spots
        </button>

        <div className="flex items-center gap-1.5">
          <a
            href={buildExternalMapsUrl(spot.lat, spot.lng)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-fog px-3 text-xs font-medium text-pine transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-pine-soft active:scale-[0.97]"
          >
            <Navigation className="h-3.5 w-3.5" aria-hidden="true" /> Directions
          </a>

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Spot actions"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-[transform,background-color,color] duration-150 hover:bg-fog hover:text-ink active:scale-[0.96]"
              >
                <Ellipsis className="h-4 w-4" />
              </button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent
                align="end"
                sideOffset={6}
                onCloseAutoFocus={(event) => {
                  if (focusEditOnPopoverCloseRef.current) {
                    focusEditOnPopoverCloseRef.current = false;
                    event.preventDefault();
                    editTitleInputRef.current?.focus();
                  }
                }}
                className="popover-animated z-40 w-52 rounded-xl bg-paper p-1.5 text-ink"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <PopoverClose asChild>
                  <button
                    type="button"
                    onClick={() => {
                      focusEditOnPopoverCloseRef.current = true;
                      setEditTitle(spot.title);
                      setEditLocation(spot.location_label ?? '');
                      setEditSummary(spot.summary ?? '');
                      setEditingHeader(true);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-fog"
                  >
                    <Pencil className="h-3.5 w-3.5 text-muted" aria-hidden="true" /> Edit spot
                  </button>
                </PopoverClose>
                <PopoverClose asChild>
                  <button
                    type="button"
                    onClick={() => (movingPin ? onCancelMovePin() : onStartMovePin())}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-fog"
                  >
                    <Move className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                    {movingPin ? 'Cancel moving pin' : 'Move pin on map'}
                  </button>
                </PopoverClose>
                <button
                  type="button"
                  onClick={() => void handleCopyCoords()}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left font-mono text-xs text-muted hover:bg-fog hover:text-ink"
                >
                  {copiedCoords ? (
                    <Check className="h-3.5 w-3.5 text-pine" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                  )}
                  <span className="truncate tabular-nums">
                    {spot.lat.toFixed(5)}, {spot.lng.toFixed(5)}
                  </span>
                </button>
                <div className="my-1 border-t border-rule" />
                <PopoverClose asChild>
                  <button
                    type="button"
                    onClick={() => setDeleteDialogOpen(true)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-danger hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete spot
                  </button>
                </PopoverClose>
              </PopoverContent>
            </PopoverPortal>
          </Popover>
        </div>
      </div>

      <div className="sheet-scroll-area flex-1 overflow-y-auto overscroll-contain px-5 pt-4">
        {movingPin && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-xs font-medium text-amber-950">
              Drag the amber marker or click the map to reposition.
            </p>
            <p className="mt-1 font-mono text-[11px] tabular-nums text-amber-800">
              {movingPin.lat.toFixed(5)}, {movingPin.lng.toFixed(5)}
            </p>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={savingPin}
                onClick={() => void handleConfirmMovePin()}
                className="rounded-lg bg-pine px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
              >
                {savingPin ? 'Saving…' : 'Save position'}
              </button>
              <button
                type="button"
                onClick={onCancelMovePin}
                className="rounded-lg bg-paper px-2.5 py-1.5 text-xs font-medium text-muted transition-transform active:scale-[0.97]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {editingHeader ? (
          <form onSubmit={(event) => void handleSaveHeader(event)} className="space-y-2.5">
            <label htmlFor="edit-spot-title" className="sr-only">
              Spot title
            </label>
            <input
              ref={editTitleInputRef}
              id="edit-spot-title"
              autoFocus
              required
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Spot name…"
              className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm font-semibold text-ink focus:border-pine focus:outline-none"
            />
            <label htmlFor="edit-spot-location" className="sr-only">
              Region or location
            </label>
            <input
              id="edit-spot-location"
              value={editLocation}
              onChange={(e) => setEditLocation(e.target.value)}
              placeholder="Region (e.g. Catalonia, Spain)"
              className="w-full rounded-lg border border-rule bg-paper px-3 py-1.5 text-xs text-ink focus:border-pine focus:outline-none"
            />
            <label htmlFor="edit-spot-summary" className="sr-only">
              Summary
            </label>
            <textarea
              id="edit-spot-summary"
              rows={3}
              value={editSummary}
              onChange={(e) => setEditSummary(e.target.value)}
              placeholder="Why you saved this spot…"
              className="w-full resize-none rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink focus:border-pine focus:outline-none"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={savingHeader}
                className="rounded-lg bg-pine px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
              >
                {savingHeader ? 'Saving…' : 'Save changes'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditTitle(spot.title);
                  setEditLocation(spot.location_label ?? '');
                  setEditSummary(spot.summary ?? '');
                  setEditingHeader(false);
                }}
                className="rounded-lg bg-fog px-3 py-1.5 text-xs font-medium text-muted"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div>
            <h2 className="min-w-0 break-words text-2xl font-semibold leading-tight tracking-tight text-ink [text-wrap:balance]">
              {spot.title}
            </h2>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
              {spot.location_label && <span>{spot.location_label}</span>}
              {spot.location_label && <span aria-hidden="true">·</span>}
              {spot.visits.length > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium text-pine">
                  <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                  {spot.visits.length === 1 ? 'Visited' : `Visited ${spot.visits.length}×`}
                </span>
              ) : (
                <span>To explore</span>
              )}
              {latestRating !== undefined && latestRating !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-0.5 font-medium tabular-nums text-amber-800">
                    <Star className="h-3 w-3 fill-amber text-amber" aria-hidden="true" />
                    {latestRating}
                  </span>
                </>
              )}
            </p>

            {spot.summary && (
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted">
                {spot.summary}
              </p>
            )}
          </div>
        )}

        <TrackSection
          spotId={spot.id}
          spotTitle={spot.title}
          tracks={spot.tracks}
          visits={spot.visits}
          activeTrackId={activeTrackId}
          fileInputRef={trackFileInputRef}
          uploading={uploadingTrack}
          onUploadingChange={setUploadingTrack}
          onSelectTrack={onSelectTrack}
          onHoverPoint={onHoverTrackPoint}
          onChanged={onChanged}
          onError={onError}
        />

        <VisitSection
          spotId={spot.id}
          visits={spot.visits}
          tracks={spot.tracks}
          activeTrackId={activeTrackId}
          adding={addingVisit}
          markingVisited={markingVisited}
          onAddingChange={setAddingVisit}
          onBeenHere={() => void handleBeenHere()}
          onSelectTrack={onSelectTrack}
          onChanged={onChanged}
          onError={onError}
        />

        {showListsSection && (
          <section className="mt-5 border-t border-rule pt-4" aria-label="Lists">
            <h3 className="mb-2 text-sm font-semibold tracking-tight text-ink">Lists</h3>
            <div className="flex flex-wrap gap-1.5">
              {allLists.map((list) => {
                const active = spot.list_ids.includes(list.id);
                return (
                  <button
                    key={list.id}
                    type="button"
                    onClick={() => void handleToggleList(list.id)}
                    aria-pressed={active}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                      active
                        ? 'border-pine bg-pine text-white'
                        : 'border-rule bg-fog text-muted hover:text-ink'
                    }`}
                  >
                    {list.name}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <LinkSection
          spotId={spot.id}
          links={spot.links}
          adding={addingLink}
          onAddingChange={setAddingLink}
          onChanged={onChanged}
          onError={onError}
        />

        {hasQuietTriggers && (
          <div className="mt-5 flex flex-wrap items-center gap-1.5 border-t border-rule pt-4">
            {showQuietTrackTrigger && (
              <button
                type="button"
                disabled={uploadingTrack}
                onClick={() => trackFileInputRef.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-fog px-2.5 text-xs font-medium text-muted transition-[transform,background-color,color] duration-150 hover:bg-pine-soft hover:text-pine active:scale-[0.97] disabled:opacity-60"
              >
                <Route className="h-3.5 w-3.5" aria-hidden="true" />
                {uploadingTrack ? 'Uploading…' : 'Add GPX'}
              </button>
            )}
            {showQuietLinkTrigger && (
              <button
                type="button"
                onClick={() => setAddingLink(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-fog px-2.5 text-xs font-medium text-muted transition-[transform,background-color,color] duration-150 hover:bg-pine-soft hover:text-pine active:scale-[0.97]"
              >
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Add link
              </button>
            )}
            {showQuietListTrigger && (
              <button
                type="button"
                onClick={() => setShowListPicker(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-fog px-2.5 text-xs font-medium text-muted transition-[transform,background-color,color] duration-150 hover:bg-pine-soft hover:text-pine active:scale-[0.97]"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" /> Add to list
              </button>
            )}
          </div>
        )}

        <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <DialogPortal>
            <DialogOverlay className="dialog-overlay-animated fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
            <DialogContent
              className="dialog-content-animated fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-paper p-5"
              style={{ boxShadow: 'var(--shadow-panel)' }}
            >
              <DialogTitle className="text-sm font-semibold text-ink">
                Delete “{spot.title}”?
              </DialogTitle>
              <DialogDescription className="mt-1.5 text-xs leading-relaxed text-muted">
                This permanently removes the spot along with its attached GPX routes, links, and
                private visit journal entries.
              </DialogDescription>
              <div className="mt-4 flex justify-end gap-2">
                <DialogClose asChild>
                  <button
                    type="button"
                    className="rounded-lg bg-fog px-3 py-1.5 text-xs font-medium text-ink transition-transform active:scale-[0.97]"
                  >
                    Cancel
                  </button>
                </DialogClose>
                <button
                  type="button"
                  disabled={deletingSpot}
                  onClick={() => void handleConfirmDeleteSpot()}
                  className="rounded-lg bg-danger px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
                >
                  {deletingSpot ? 'Deleting…' : 'Delete spot'}
                </button>
              </div>
            </DialogContent>
          </DialogPortal>
        </Dialog>
      </div>
    </div>
  );
}
