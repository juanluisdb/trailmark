import { useRef, useState } from 'react';
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  Dialog,
  DialogTitle,
  DialogTrigger,
} from '@radix-ui/react-dialog';
import {
  ArrowLeft,
  Check,
  Copy,
  FolderPlus,
  MapPin,
  Move,
  Navigation,
  Pencil,
  Plus,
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
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingSpot, setDeletingSpot] = useState(false);
  const visitAnchorRef = useRef<HTMLDivElement | null>(null);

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

  const openVisitComposer = () => {
    setAddingVisit(true);
    window.requestAnimationFrame(() => {
      visitAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E5E5E0] px-3 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-[#52525B] transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-[#F7F7F5] hover:text-[#18181B] active:scale-[0.97]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Spots
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setEditTitle(spot.title);
              setEditLocation(spot.location_label ?? '');
              setEditSummary(spot.summary ?? '');
              setEditingHeader((v) => !v);
            }}
            aria-label="Edit spot"
            title="Edit spot details"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#52525B] transition-[transform,background-color,color] duration-150 hover:bg-[#F7F7F5] hover:text-[#18181B] active:scale-[0.96]"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => (movingPin ? onCancelMovePin() : onStartMovePin())}
            aria-label={movingPin ? 'Cancel moving pin' : 'Move pin on map'}
            title="Move pin on map"
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-[transform,background-color,color] duration-150 active:scale-[0.96] ${
              movingPin
                ? 'bg-amber-100 text-amber-900'
                : 'text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]'
            }`}
          >
            <Move className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain p-4">
        {movingPin && (
          <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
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
                className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
              >
                {savingPin ? 'Saving…' : 'Save position'}
              </button>
              <button
                type="button"
                onClick={onCancelMovePin}
                className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-medium text-[#52525B] transition-transform active:scale-[0.97]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {editingHeader ? (
          <form onSubmit={(event) => void handleSaveHeader(event)} className="space-y-2">
            <label htmlFor="edit-spot-title" className="sr-only">
              Spot title
            </label>
            <input
              id="edit-spot-title"
              autoFocus
              required
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Spot name…"
              className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-sm font-semibold text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <label htmlFor="edit-spot-location" className="sr-only">
              Region or location
            </label>
            <input
              id="edit-spot-location"
              value={editLocation}
              onChange={(e) => setEditLocation(e.target.value)}
              placeholder="Region (e.g. Catalonia, Spain)"
              className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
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
              className="w-full resize-none rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={savingHeader}
                className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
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
                className="rounded-lg bg-[#F7F7F5] px-3 py-1.5 text-xs font-medium text-[#52525B]"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div>
            <h2 className="min-w-0 break-words text-base font-semibold text-[#18181B] [text-wrap:balance]">
              {spot.title}
            </h2>
            {spot.location_label && (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-[#52525B]">
                <MapPin className="h-3 w-3 shrink-0 text-[#71717A]" aria-hidden="true" />
                <span>{spot.location_label}</span>
              </p>
            )}

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyCoords()}
                title="Copy coordinates"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#F7F7F5] px-2 py-1 font-mono text-[11px] tabular-nums text-[#52525B] transition-[transform,background-color,color] duration-150 hover:bg-[#ECECE7] hover:text-[#18181B] active:scale-[0.97]"
              >
                <span>
                  {spot.lat.toFixed(5)}, {spot.lng.toFixed(5)}
                </span>
                {copiedCoords ? (
                  <Check className="h-3 w-3 text-[#1F5E3B]" />
                ) : (
                  <Copy className="h-3 w-3 opacity-70" />
                )}
              </button>

              <a
                href={buildExternalMapsUrl(spot.lat, spot.lng)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md bg-[#F7F7F5] px-2 py-1 text-[11px] font-medium text-[#1F5E3B] transition-[transform,background-color] duration-150 hover:bg-[#ECECE7] active:scale-[0.97]"
              >
                <Navigation className="h-3 w-3" /> Directions
              </a>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] px-3 py-2">
              {spot.visits.length === 0 ? (
                <>
                  <span className="flex items-center gap-1.5 text-xs font-medium text-[#52525B]">
                    <span className="h-2 w-2 rounded-full bg-[#1F5E3B]" aria-hidden="true" />
                    To explore
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={markingVisited}
                      onClick={() => void handleBeenHere()}
                      className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] shadow-xs transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#ECECE7] active:scale-[0.97] disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5 text-[#1F5E3B]" aria-hidden="true" />
                      {markingVisited ? 'Saving…' : 'Been here'}
                    </button>
                    <button
                      type="button"
                      onClick={openVisitComposer}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1F5E3B] px-2.5 py-1 text-xs font-medium text-white transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Log visit
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#334155] px-2 py-0.5 text-[11px] font-medium text-white">
                      <Check className="h-3 w-3" aria-hidden="true" />
                      {spot.visits.length === 1 ? 'Visited' : `Visited ${spot.visits.length}×`}
                    </span>
                    {(() => {
                      const latestDate = spot.visits.find((v) => v.visited_on)?.visited_on;
                      const latestRating = spot.visits.find(
                        (v) => v.rating !== null && v.rating !== undefined,
                      )?.rating;
                      return (
                        <>
                          {latestDate && (
                            <span className="font-mono text-[11px] tabular-nums text-[#52525B]">
                              {latestDate}
                            </span>
                          )}
                          {latestRating !== undefined && latestRating !== null && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums text-amber-700">
                              <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                              {latestRating}
                            </span>
                          )}
                        </>
                      );
                    })()}
                  </div>
                  <button
                    type="button"
                    onClick={openVisitComposer}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-medium text-[#1F5E3B] shadow-xs transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#EBF3EE] active:scale-[0.97]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Log visit
                  </button>
                </>
              )}
            </div>

            {spot.summary && (
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[#52525B]">
                {spot.summary}
              </p>
            )}
          </div>
        )}

        <TrackSection
          spotId={spot.id}
          tracks={spot.tracks}
          visits={spot.visits}
          activeTrackId={activeTrackId}
          onSelectTrack={onSelectTrack}
          onHoverPoint={onHoverTrackPoint}
          onChanged={onChanged}
          onError={onError}
        />

        <section className="mt-5 border-t border-[#E5E5E0] pt-4" aria-label="Lists">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
            <FolderPlus className="h-3.5 w-3.5 text-[#52525B]" aria-hidden="true" />
            Lists
          </div>
          {allLists.length === 0 ? (
            <p className="text-xs text-[#71717A]">
              Create a list from the spots panel to group spots.
            </p>
          ) : (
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
                        ? 'border-[#1F5E3B] bg-[#1F5E3B] text-white'
                        : 'border-[#E5E5E0] bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
                    }`}
                  >
                    {list.name}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <LinkSection spotId={spot.id} links={spot.links} onChanged={onChanged} onError={onError} />

        <div ref={visitAnchorRef}>
          <VisitSection
            spotId={spot.id}
            visits={spot.visits}
            tracks={spot.tracks}
            activeTrackId={activeTrackId}
            adding={addingVisit}
            onAddingChange={setAddingVisit}
            onSelectTrack={onSelectTrack}
            onChanged={onChanged}
            onError={onError}
          />
        </div>

        <div className="mt-6 border-t border-[#E5E5E0] pt-4">
          <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
            <DialogTrigger asChild>
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] transition-[transform,background-color] duration-150 hover:bg-red-50 active:scale-[0.97]"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete spot
              </button>
            </DialogTrigger>
            <DialogPortal>
              <DialogOverlay className="dialog-overlay-animated fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
              <DialogContent
                className="dialog-content-animated fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-5"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <DialogTitle className="text-sm font-semibold text-[#18181B]">
                  Delete “{spot.title}”?
                </DialogTitle>
                <DialogDescription className="mt-1.5 text-xs leading-relaxed text-[#52525B]">
                  This permanently removes the spot along with its attached GPX routes, links, and
                  private visit journal entries.
                </DialogDescription>
                <div className="mt-4 flex justify-end gap-2">
                  <DialogClose asChild>
                    <button
                      type="button"
                      className="rounded-lg bg-[#F7F7F5] px-3 py-1.5 text-xs font-medium text-[#18181B] transition-transform active:scale-[0.97]"
                    >
                      Cancel
                    </button>
                  </DialogClose>
                  <button
                    type="button"
                    disabled={deletingSpot}
                    onClick={() => void handleConfirmDeleteSpot()}
                    className="rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
                  >
                    {deletingSpot ? 'Deleting…' : 'Delete spot'}
                  </button>
                </div>
              </DialogContent>
            </DialogPortal>
          </Dialog>
        </div>
      </div>
    </div>
  );
}
