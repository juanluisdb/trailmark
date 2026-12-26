import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  FolderPlus,
  Link2,
  MapPin,
  Move,
  Navigation,
  Pencil,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  api,
  type LinkKind,
  type List,
  type SpotDetail,
  type SpotLink,
  type SpotStatus,
  type Visit,
} from '../api/client';
import {
  LINK_PRESETS,
  buildExternalMapsUrl,
  defaultLabelsForUrl,
  formatLinkDisplay,
  formatLinkLabel,
} from '../lib/links';

interface SpotDetailDrawerProps {
  spot: SpotDetail;
  allLists: List[];
  movingPin: { lat: number; lng: number } | null;
  onStartMovePin: () => void;
  onCancelMovePin: () => void;
  onSaveMovePin: () => Promise<void>;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
  onError: (msg: string) => void;
}

const LINK_KIND_BADGE: Record<LinkKind, { label: string; style: string }> = {
  wikiloc: { label: 'Wikiloc', style: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  google_maps: { label: 'Google Maps', style: 'bg-sky-50 text-sky-800 border-sky-200' },
  tiktok: { label: 'TikTok', style: 'bg-zinc-100 text-zinc-800 border-zinc-300' },
  instagram: { label: 'Instagram', style: 'bg-rose-50 text-rose-800 border-rose-200' },
  web: { label: 'Web', style: 'bg-stone-100 text-stone-700 border-stone-200' },
};

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toggleLabel(current: string[], presetId: string): string[] {
  const exists = current.some((l) => l.toLowerCase() === presetId.toLowerCase());
  if (exists) {
    return current.filter((l) => l.toLowerCase() !== presetId.toLowerCase());
  }
  return [...current, presetId];
}

export function SpotDetailDrawer({
  spot,
  allLists,
  movingPin,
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

  // Add link state
  const [addingLink, setAddingLink] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkLabels, setLinkLabels] = useState<string[]>([]);
  const [linkLabelsTouched, setLinkLabelsTouched] = useState(false);
  const [submittingLink, setSubmittingLink] = useState(false);

  // Edit link state
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [editLinkUrl, setEditLinkUrl] = useState('');
  const [editLinkTitle, setEditLinkTitle] = useState('');
  const [editLinkLabels, setEditLinkLabels] = useState<string[]>([]);
  const [savingLinkEdit, setSavingLinkEdit] = useState(false);

  // Add visit state
  const [addingVisit, setAddingVisit] = useState(false);
  const [visitedOn, setVisitedOn] = useState(todayIso());
  const [visitRating, setVisitRating] = useState<number | null>(null);
  const [visitNotes, setVisitNotes] = useState('');
  const [submittingVisit, setSubmittingVisit] = useState(false);

  // Edit visit state
  const [editingVisitId, setEditingVisitId] = useState<string | null>(null);
  const [editVisitDate, setEditVisitDate] = useState('');
  const [editVisitRating, setEditVisitRating] = useState<number | null>(null);
  const [editVisitNotes, setEditVisitNotes] = useState('');
  const [savingVisitEdit, setSavingVisitEdit] = useState(false);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingSpot, setDeletingSpot] = useState(false);

  const handleSaveHeader = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim() || savingHeader) return;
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
    if (savingPin) return;
    setSavingPin(true);
    try {
      await onSaveMovePin();
    } finally {
      setSavingPin(false);
    }
  };

  const handleStatusChange = async (next: SpotStatus) => {
    try {
      const { error } = await api.PATCH('/api/v1/spots/{id}', {
        params: { path: { id: spot.id } },
        body: { status: next },
      });
      if (error) {
        onError('Could not update spot status.');
        return;
      }
      await onChanged();
    } catch {
      onError('Network error while updating spot status.');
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

  const handleNewLinkUrlChange = (nextUrl: string) => {
    setLinkUrl(nextUrl);
    if (!linkLabelsTouched) {
      setLinkLabels(defaultLabelsForUrl(nextUrl));
    }
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim() || submittingLink) return;
    setSubmittingLink(true);
    try {
      const { error } = await api.POST('/api/v1/spots/{id}/links', {
        params: { path: { id: spot.id } },
        body: {
          url: linkUrl.trim(),
          title: linkTitle.trim() ? linkTitle.trim() : null,
          labels: linkLabels,
        },
      });
      if (error) {
        onError(error.message ?? 'Could not attach link (must be a valid http/https URL).');
        return;
      }
      setLinkUrl('');
      setLinkTitle('');
      setLinkLabels([]);
      setLinkLabelsTouched(false);
      setAddingLink(false);
      await onChanged();
    } catch {
      onError('Network error while attaching link.');
    } finally {
      setSubmittingLink(false);
    }
  };

  const startEditLink = (link: SpotLink) => {
    setEditingLinkId(link.id);
    setEditLinkUrl(link.url);
    setEditLinkTitle(link.title ?? '');
    setEditLinkLabels(link.labels);
  };

  const handleSaveLinkEdit = async (e: React.FormEvent, linkId: string) => {
    e.preventDefault();
    if (!editLinkUrl.trim() || savingLinkEdit) return;
    setSavingLinkEdit(true);
    try {
      const { error } = await api.PATCH('/api/v1/links/{link_id}', {
        params: { path: { link_id: linkId } },
        body: {
          url: editLinkUrl.trim(),
          title: editLinkTitle.trim() ? editLinkTitle.trim() : null,
          labels: editLinkLabels,
        },
      });
      if (error) {
        onError(error.message ?? 'Could not update link.');
        return;
      }
      setEditingLinkId(null);
      await onChanged();
    } catch {
      onError('Network error while updating link.');
    } finally {
      setSavingLinkEdit(false);
    }
  };

  const handleDeleteLink = async (link: SpotLink) => {
    try {
      const { error } = await api.DELETE('/api/v1/links/{link_id}', {
        params: { path: { link_id: link.id } },
      });
      if (error) {
        onError('Could not remove link.');
        return;
      }
      await onChanged();
      toast('Link removed', {
        action: {
          label: 'Undo',
          onClick: () => {
            void (async () => {
              try {
                const { error: undoErr } = await api.POST('/api/v1/spots/{id}/links', {
                  params: { path: { id: spot.id } },
                  body: {
                    url: link.url,
                    title: link.title ?? null,
                    labels: link.labels,
                  },
                });
                if (undoErr) {
                  onError('Could not restore link.');
                  return;
                }
                await onChanged();
              } catch {
                onError('Network error while restoring link.');
              }
            })();
          },
        },
      });
    } catch {
      onError('Network error while removing link.');
    }
  };

  const handleAddVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingVisit) return;
    setSubmittingVisit(true);
    try {
      const { error } = await api.POST('/api/v1/spots/{id}/visits', {
        params: { path: { id: spot.id } },
        body: {
          visited_on: visitedOn,
          rating: visitRating,
          notes: visitNotes.trim(),
        },
      });
      if (error) {
        onError(error.message ?? 'Could not log visit.');
        return;
      }
      setVisitNotes('');
      setVisitRating(null);
      setVisitedOn(todayIso());
      setAddingVisit(false);
      await onChanged();
    } catch {
      onError('Network error while logging visit.');
    } finally {
      setSubmittingVisit(false);
    }
  };

  const startEditVisit = (visit: Visit) => {
    setEditingVisitId(visit.id);
    setEditVisitDate(visit.visited_on);
    setEditVisitRating(visit.rating ?? null);
    setEditVisitNotes(visit.notes);
  };

  const handleSaveVisitEdit = async (e: React.FormEvent, visitId: string) => {
    e.preventDefault();
    if (savingVisitEdit) return;
    setSavingVisitEdit(true);
    try {
      const { error } = await api.PATCH('/api/v1/visits/{visit_id}', {
        params: { path: { visit_id: visitId } },
        body: {
          visited_on: editVisitDate,
          rating: editVisitRating,
          notes: editVisitNotes.trim(),
        },
      });
      if (error) {
        onError(error.message ?? 'Could not update visit.');
        return;
      }
      setEditingVisitId(null);
      await onChanged();
    } catch {
      onError('Network error while updating visit.');
    } finally {
      setSavingVisitEdit(false);
    }
  };

  const handleDeleteVisit = async (visit: Visit) => {
    try {
      const { error } = await api.DELETE('/api/v1/visits/{visit_id}', {
        params: { path: { visit_id: visit.id } },
      });
      if (error) {
        onError('Could not delete visit.');
        return;
      }
      await onChanged();
      toast('Visit deleted', {
        action: {
          label: 'Undo',
          onClick: () => {
            void (async () => {
              try {
                const { error: undoErr } = await api.POST('/api/v1/spots/{id}/visits', {
                  params: { path: { id: spot.id } },
                  body: {
                    visited_on: visit.visited_on,
                    rating: visit.rating ?? null,
                    notes: visit.notes,
                  },
                });
                if (undoErr) {
                  onError('Could not restore visit.');
                  return;
                }
                await onChanged();
              } catch {
                onError('Network error while restoring visit.');
              }
            })();
          },
        },
      });
    } catch {
      onError('Network error while deleting visit.');
    }
  };

  const handleConfirmDeleteSpot = async () => {
    if (deletingSpot) return;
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
      {/* Sticky Detail Header */}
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

      {/* Scrollable Body */}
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
          <form onSubmit={handleSaveHeader} className="space-y-2">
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

            <div className="mt-3 flex gap-1.5" role="group" aria-label="Spot status">
              {(['want_to_go', 'done', 'archived'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => void handleStatusChange(st)}
                  aria-pressed={spot.status === st}
                  className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                    spot.status === st
                      ? st === 'done'
                        ? 'bg-[#334155] text-white'
                        : st === 'archived'
                          ? 'bg-[#71717A] text-white'
                          : 'bg-[#1F5E3B] text-white'
                      : 'bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  {st === 'want_to_go' ? 'Want to go' : st === 'done' ? 'Done' : 'Archived'}
                </button>
              ))}
            </div>

            {spot.summary && (
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[#52525B]">
                {spot.summary}
              </p>
            )}
          </div>
        )}

        {/* Lists */}
        <section className="mt-5 border-t border-[#E5E5E0] pt-4" aria-label="Lists">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
            <FolderPlus className="h-3.5 w-3.5 text-[#52525B]" aria-hidden="true" />
            Lists
          </div>
          {allLists.length === 0 ? (
            <p className="text-xs text-[#71717A]">Create a list from the spots panel to group spots.</p>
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

        {/* Links */}
        <section className="mt-5 border-t border-[#E5E5E0] pt-4" aria-label="Links">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
              <Link2 className="h-3.5 w-3.5 text-[#52525B]" aria-hidden="true" />
              Links ({spot.links.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setAddingLink((v) => !v);
                setLinkLabelsTouched(false);
              }}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#1F5E3B] transition-[transform,background-color] duration-150 hover:bg-[#F7F7F5] active:scale-[0.97]"
            >
              <Plus className="h-3.5 w-3.5" /> Add link
            </button>
          </div>

          {addingLink && (
            <form onSubmit={handleAddLink} className="mb-3 space-y-2.5 rounded-xl bg-[#F7F7F5] p-3">
              <label htmlFor="new-link-url" className="sr-only">
                Link URL
              </label>
              <input
                id="new-link-url"
                type="url"
                autoFocus
                required
                value={linkUrl}
                onChange={(e) => handleNewLinkUrlChange(e.target.value)}
                placeholder="Paste URL…"
                className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
              />
              <label htmlFor="new-link-title" className="sr-only">
                Optional link name
              </label>
              <input
                id="new-link-title"
                type="text"
                value={linkTitle}
                onChange={(e) => setLinkTitle(e.target.value)}
                placeholder="Name (optional)"
                className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
              />
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Link tags">
                {LINK_PRESETS.map((preset) => {
                  const selected = linkLabels.some((l) => l.toLowerCase() === preset.id);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setLinkLabelsTouched(true);
                        setLinkLabels((prev) => toggleLabel(prev, preset.id));
                      }}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-[transform,background-color,color] duration-150 active:scale-[0.96] ${
                        selected
                          ? 'border-[#1F5E3B] bg-[#1F5E3B] text-white'
                          : 'border-[#E5E5E0] bg-white text-[#52525B] hover:text-[#18181B]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={submittingLink}
                  className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
                >
                  {submittingLink ? 'Attaching…' : 'Attach link'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingLink(false);
                    setLinkUrl('');
                    setLinkTitle('');
                    setLinkLabels([]);
                    setLinkLabelsTouched(false);
                  }}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-[#52525B] hover:bg-white"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {spot.links.length === 0 ? (
            <p className="text-xs text-[#71717A]">
              No links yet. Attach Wikiloc routes, Google Maps pins, Reels, or TikToks.
            </p>
          ) : (
            <ul className="space-y-2">
              {spot.links.map((link) => {
                const badge = LINK_KIND_BADGE[link.kind];
                const display = formatLinkDisplay(link.url, link.title);

                if (editingLinkId === link.id) {
                  return (
                    <li key={link.id} className="rounded-xl bg-[#F7F7F5] p-3">
                      <form
                        onSubmit={(e) => void handleSaveLinkEdit(e, link.id)}
                        className="space-y-2"
                      >
                        <input
                          type="url"
                          required
                          value={editLinkUrl}
                          onChange={(e) => setEditLinkUrl(e.target.value)}
                          placeholder="Paste URL…"
                          aria-label="Edit link URL"
                          className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editLinkTitle}
                          onChange={(e) => setEditLinkTitle(e.target.value)}
                          placeholder="Name (optional)"
                          aria-label="Edit link name"
                          className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
                        />
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Edit link tags">
                          {LINK_PRESETS.map((preset) => {
                            const selected = editLinkLabels.some(
                              (l) => l.toLowerCase() === preset.id,
                            );
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                aria-pressed={selected}
                                onClick={() =>
                                  setEditLinkLabels((prev) => toggleLabel(prev, preset.id))
                                }
                                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                  selected
                                    ? 'border-[#1F5E3B] bg-[#1F5E3B] text-white'
                                    : 'border-[#E5E5E0] bg-white text-[#52525B]'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                          {editLinkLabels
                            .filter(
                              (lbl) =>
                                !LINK_PRESETS.some((p) => p.id === lbl.toLowerCase()),
                            )
                            .map((custom) => (
                              <button
                                key={custom}
                                type="button"
                                aria-pressed={true}
                                title={`Remove tag "${custom}"`}
                                onClick={() =>
                                  setEditLinkLabels((prev) => toggleLabel(prev, custom))
                                }
                                className="rounded-full border border-[#1F5E3B] bg-[#1F5E3B] px-2.5 py-1 text-[11px] font-medium text-white"
                              >
                                {custom} ×
                              </button>
                            ))}
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={savingLinkEdit}
                            className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                          >
                            {savingLinkEdit ? 'Saving…' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingLinkId(null)}
                            className="rounded-lg px-2.5 py-1.5 text-xs text-[#52525B] hover:bg-white"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    </li>
                  );
                }

                return (
                  <li
                    key={link.id}
                    className="rounded-xl border border-[#E5E5E0] bg-white p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${badge.style}`}
                      >
                        {badge.label}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${badge.label} link`}
                          className="rounded p-1.5 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => startEditLink(link)}
                          aria-label="Edit link"
                          className="rounded p-1.5 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteLink(link)}
                          aria-label="Remove link"
                          className="rounded p-1.5 text-[#52525B] hover:bg-red-50 hover:text-[#B91C1C]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={link.url}
                      className="mt-1.5 block truncate text-xs font-medium text-[#18181B] underline decoration-[#E5E5E0] underline-offset-2 hover:decoration-[#1F5E3B]"
                    >
                      {display.primary}
                    </a>
                    {display.host && (
                      <p className="mt-0.5 truncate text-[11px] text-[#71717A]">{display.host}</p>
                    )}
                    {link.labels.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {link.labels.map((lbl) => (
                          <span
                            key={lbl}
                            className="rounded-full bg-[#F7F7F5] px-2 py-0.5 text-[11px] font-medium text-[#52525B]"
                          >
                            {formatLinkLabel(lbl)}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Private Visits */}
        <section className="mt-5 border-t border-[#E5E5E0] pt-4" aria-label="Visit journal">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
              <Calendar className="h-3.5 w-3.5 text-[#52525B]" aria-hidden="true" />
              Visit journal ({spot.visits.length})
            </span>
            <button
              type="button"
              onClick={() => setAddingVisit((v) => !v)}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#1F5E3B] transition-[transform,background-color] duration-150 hover:bg-[#F7F7F5] active:scale-[0.97]"
            >
              <Plus className="h-3.5 w-3.5" /> Log visit
            </button>
          </div>

          {addingVisit && (
            <form onSubmit={handleAddVisit} className="mb-3 space-y-2.5 rounded-xl bg-[#F7F7F5] p-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="visit-date" className="text-xs font-medium text-[#52525B]">
                  Date
                </label>
                <input
                  id="visit-date"
                  type="date"
                  required
                  value={visitedOn}
                  onChange={(e) => setVisitedOn(e.target.value)}
                  className="rounded-lg border border-[#E5E5E0] bg-white px-2 py-1 text-xs tabular-nums text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#52525B]">Rating</span>
                <div className="flex items-center gap-1" role="group" aria-label="Rating 1 to 5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setVisitRating((prev) => (prev === n ? null : n))}
                      aria-label={`${n} star${n > 1 ? 's' : ''}`}
                      aria-pressed={visitRating !== null && n <= visitRating}
                      className="rounded p-1 transition-transform hover:bg-white active:scale-[0.92]"
                    >
                      <Star
                        className={`h-4 w-4 ${
                          visitRating !== null && n <= visitRating
                            ? 'fill-amber-500 text-amber-500'
                            : 'text-[#A1A1AA]'
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <label htmlFor="visit-notes" className="sr-only">
                Private journal notes
              </label>
              <textarea
                id="visit-notes"
                rows={3}
                value={visitNotes}
                onChange={(e) => setVisitNotes(e.target.value)}
                placeholder="Conditions, highlights, what you loved…"
                className="w-full resize-none rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
              />

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={submittingVisit}
                  className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
                >
                  {submittingVisit ? 'Saving…' : 'Save visit'}
                </button>
                <button
                  type="button"
                  onClick={() => setAddingVisit(false)}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-[#52525B] hover:bg-white"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {spot.visits.length === 0 ? (
            <p className="text-xs text-[#71717A]">
              No visits logged yet. Logging a visit automatically marks this spot Done.
            </p>
          ) : (
            <ul className="space-y-2">
              {spot.visits.map((visit) => {
                if (editingVisitId === visit.id) {
                  return (
                    <li key={visit.id} className="rounded-xl bg-[#F7F7F5] p-3">
                      <form
                        onSubmit={(e) => void handleSaveVisitEdit(e, visit.id)}
                        className="space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`edit-visit-date-${visit.id}`}
                            className="text-xs font-medium text-[#52525B]"
                          >
                            Date
                          </label>
                          <input
                            id={`edit-visit-date-${visit.id}`}
                            type="date"
                            required
                            value={editVisitDate}
                            onChange={(e) => setEditVisitDate(e.target.value)}
                            className="rounded-lg border border-[#E5E5E0] bg-white px-2 py-1 text-xs tabular-nums text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-[#52525B]">Rating</span>
                          <div className="flex items-center gap-1" role="group" aria-label="Edit rating">
                            {[1, 2, 3, 4, 5].map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() =>
                                  setEditVisitRating((prev) => (prev === n ? null : n))
                                }
                                aria-label={`${n} star${n > 1 ? 's' : ''}`}
                                aria-pressed={editVisitRating !== null && n <= editVisitRating}
                                className="rounded p-1 hover:bg-white"
                              >
                                <Star
                                  className={`h-4 w-4 ${
                                    editVisitRating !== null && n <= editVisitRating
                                      ? 'fill-amber-500 text-amber-500'
                                      : 'text-[#A1A1AA]'
                                  }`}
                                />
                              </button>
                            ))}
                          </div>
                        </div>
                        <label htmlFor={`edit-visit-notes-${visit.id}`} className="sr-only">
                          Visit notes
                        </label>
                        <textarea
                          id={`edit-visit-notes-${visit.id}`}
                          rows={3}
                          value={editVisitNotes}
                          onChange={(e) => setEditVisitNotes(e.target.value)}
                          placeholder="Conditions, highlights, what you loved…"
                          className="w-full resize-none rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
                        />
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={savingVisitEdit}
                            className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                          >
                            {savingVisitEdit ? 'Saving…' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingVisitId(null)}
                            className="rounded-lg px-2.5 py-1.5 text-xs text-[#52525B] hover:bg-white"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    </li>
                  );
                }

                return (
                  <li
                    key={visit.id}
                    className="rounded-xl border border-[#E5E5E0] bg-white p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-medium tabular-nums text-[#18181B]">
                          {visit.visited_on}
                        </span>
                        {visit.rating !== null && visit.rating !== undefined && (
                          <span
                            className="inline-flex items-center gap-0.5 text-xs font-medium tabular-nums text-amber-700"
                            aria-label={`Rated ${visit.rating} out of 5`}
                          >
                            <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                            {visit.rating}/5
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => startEditVisit(visit)}
                          aria-label={`Edit visit on ${visit.visited_on}`}
                          className="rounded p-1.5 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteVisit(visit)}
                          aria-label={`Delete visit on ${visit.visited_on}`}
                          className="rounded p-1.5 text-[#52525B] hover:bg-red-50 hover:text-[#B91C1C]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {visit.notes && (
                      <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-[#52525B]">
                        {visit.notes}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Delete Spot */}
        <div className="mt-6 border-t border-[#E5E5E0] pt-4">
          <Dialog.Root open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
            <Dialog.Trigger asChild>
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] transition-[transform,background-color] duration-150 hover:bg-red-50 active:scale-[0.97]"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete spot
              </button>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="dialog-overlay-animated fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
              <Dialog.Content
                className="dialog-content-animated fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-5"
                style={{ boxShadow: 'var(--shadow-panel)' }}
              >
                <Dialog.Title className="text-sm font-semibold text-[#18181B]">
                  Delete “{spot.title}”?
                </Dialog.Title>
                <Dialog.Description className="mt-1.5 text-xs leading-relaxed text-[#52525B]">
                  This permanently removes the spot along with its attached links and private visit
                  journal entries.
                </Dialog.Description>
                <div className="mt-4 flex justify-end gap-2">
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="rounded-lg bg-[#F7F7F5] px-3 py-1.5 text-xs font-medium text-[#18181B] transition-transform active:scale-[0.97]"
                    >
                      Cancel
                    </button>
                  </Dialog.Close>
                  <button
                    type="button"
                    disabled={deletingSpot}
                    onClick={() => void handleConfirmDeleteSpot()}
                    className="rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
                  >
                    {deletingSpot ? 'Deleting…' : 'Delete spot'}
                  </button>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      </div>
    </div>
  );
}
