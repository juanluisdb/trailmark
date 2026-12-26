import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Calendar,
  ExternalLink,
  FolderPlus,
  Link2,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react';

import {
  api,
  type LinkKind,
  type List,
  type SpotDetail,
  type SpotStatus,
} from '../api/client';

interface SpotDetailDrawerProps {
  spot: SpotDetail;
  allLists: List[];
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

export function SpotDetailDrawer({
  spot,
  allLists,
  onClose,
  onChanged,
  onDeleted,
  onError,
}: SpotDetailDrawerProps) {
  const [editingHeader, setEditingHeader] = useState(false);
  const [editTitle, setEditTitle] = useState(spot.title);
  const [editSummary, setEditSummary] = useState(spot.summary ?? '');

  const [addingLink, setAddingLink] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabelsRaw, setLinkLabelsRaw] = useState('');
  const [submittingLink, setSubmittingLink] = useState(false);

  const [addingVisit, setAddingVisit] = useState(false);
  const [visitedOn, setVisitedOn] = useState(todayIso());
  const [visitRating, setVisitRating] = useState<number | null>(null);
  const [visitNotes, setVisitNotes] = useState('');
  const [submittingVisit, setSubmittingVisit] = useState(false);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const handleSaveHeader = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim()) return;
    const { error } = await api.PATCH('/api/v1/spots/{id}', {
      params: { path: { id: spot.id } },
      body: {
        title: editTitle.trim(),
        summary: editSummary.trim() ? editSummary.trim() : null,
      },
    });
    if (error) {
      onError('Could not update spot.');
      return;
    }
    setEditingHeader(false);
    await onChanged();
  };

  const handleStatusChange = async (next: SpotStatus) => {
    const { error } = await api.PATCH('/api/v1/spots/{id}', {
      params: { path: { id: spot.id } },
      body: { status: next },
    });
    if (error) {
      onError('Could not update spot status.');
      return;
    }
    await onChanged();
  };

  const handleToggleList = async (listId: string) => {
    const attached = spot.list_ids.includes(listId);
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
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim() || submittingLink) return;
    setSubmittingLink(true);
    try {
      const labels = linkLabelsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const { error } = await api.POST('/api/v1/spots/{id}/links', {
        params: { path: { id: spot.id } },
        body: { url: linkUrl.trim(), labels },
      });
      if (error) {
        onError(error.message ?? 'Could not attach link (must be a valid http/https URL).');
        return;
      }
      setLinkUrl('');
      setLinkLabelsRaw('');
      setAddingLink(false);
      await onChanged();
    } catch {
      onError('Network error while attaching link. Check that the server is reachable.');
    } finally {
      setSubmittingLink(false);
    }
  };

  const handleDeleteLink = async (linkId: string) => {
    const { error } = await api.DELETE('/api/v1/links/{link_id}', {
      params: { path: { link_id: linkId } },
    });
    if (error) {
      onError('Could not remove link.');
      return;
    }
    await onChanged();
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
      onError('Network error while logging visit. Check that the server is reachable.');
    } finally {
      setSubmittingVisit(false);
    }
  };

  const handleDeleteVisit = async (visitId: string) => {
    const { error } = await api.DELETE('/api/v1/visits/{visit_id}', {
      params: { path: { visit_id: visitId } },
    });
    if (error) {
      onError('Could not delete visit.');
      return;
    }
    await onChanged();
  };

  const handleConfirmDeleteSpot = async () => {
    const { error } = await api.DELETE('/api/v1/spots/{id}', {
      params: { path: { id: spot.id } },
    });
    if (error) {
      onError('Could not delete spot.');
      return;
    }
    setDeleteDialogOpen(false);
    await onDeleted();
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-4">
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
            className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-sm font-semibold text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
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
              className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white"
            >
              Save changes
            </button>
            <button
              type="button"
              onClick={() => {
                setEditTitle(spot.title);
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
          <div className="flex items-start justify-between gap-2">
            <h2 className="min-w-0 break-words text-base font-semibold text-[#18181B] [text-wrap:balance]">
              {spot.title}
            </h2>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => {
                  setEditTitle(spot.title);
                  setEditSummary(spot.summary ?? '');
                  setEditingHeader(true);
                }}
                aria-label="Edit spot"
                className="rounded-lg p-1.5 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close spot details"
                className="rounded-lg p-1.5 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <p className="mt-1 font-mono text-[11px] tabular-nums text-[#52525B]">
            {spot.lat.toFixed(5)}, {spot.lng.toFixed(5)}
          </p>

          <div className="mt-3 flex gap-1.5" role="group" aria-label="Spot status">
            {(['want_to_go', 'done', 'archived'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => void handleStatusChange(st)}
                aria-pressed={spot.status === st}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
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
          <p className="text-xs text-[#71717A]">Create a list in the sidebar to group spots.</p>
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
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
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
            onClick={() => setAddingLink((v) => !v)}
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#1F5E3B] hover:bg-[#F7F7F5]"
          >
            <Plus className="h-3.5 w-3.5" /> Add link
          </button>
        </div>

        {addingLink && (
          <form onSubmit={handleAddLink} className="mb-3 space-y-2 rounded-xl bg-[#F7F7F5] p-3">
            <label htmlFor="new-link-url" className="sr-only">
              Link URL
            </label>
            <input
              id="new-link-url"
              type="url"
              autoFocus
              required
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://wikiloc.com/… or TikTok / Google Maps"
              className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <label htmlFor="new-link-labels" className="sr-only">
              Labels (comma separated)
            </label>
            <input
              id="new-link-labels"
              type="text"
              value={linkLabelsRaw}
              onChange={(e) => setLinkLabelsRaw(e.target.value)}
              placeholder="Labels, comma-separated (e.g. parking, loop)"
              className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={submittingLink}
                className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
              >
                {submittingLink ? 'Attaching…' : 'Attach link'}
              </button>
              <button
                type="button"
                onClick={() => setAddingLink(false)}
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
                    <div className="flex items-center gap-1">
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${badge.label} link`}
                        className="rounded p-1 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleDeleteLink(link.id)}
                        aria-label="Remove link"
                        className="rounded p-1 text-[#52525B] hover:bg-red-50 hover:text-[#B91C1C]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 block truncate text-xs text-[#18181B] underline decoration-[#E5E5E0] underline-offset-2 hover:decoration-[#1F5E3B]"
                  >
                    {link.url}
                  </a>
                  {link.labels.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {link.labels.map((lbl) => (
                        <span
                          key={lbl}
                          className="rounded bg-[#F7F7F5] px-1.5 py-0.5 text-[11px] text-[#52525B]"
                        >
                          {lbl}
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
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#1F5E3B] hover:bg-[#F7F7F5]"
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
                    className="rounded p-1 hover:bg-white"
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
              placeholder="Private notes — conditions, trail highlights, what you loved…"
              className="w-full resize-none rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={submittingVisit}
                className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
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
            {spot.visits.map((visit) => (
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
                  <button
                    type="button"
                    onClick={() => void handleDeleteVisit(visit.id)}
                    aria-label={`Delete visit on ${visit.visited_on}`}
                    className="rounded p-1 text-[#52525B] hover:bg-red-50 hover:text-[#B91C1C]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {visit.notes && (
                  <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-[#52525B]">
                    {visit.notes}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Delete Spot */}
      <div className="mt-6 border-t border-[#E5E5E0] pt-4">
        <Dialog.Root open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <Dialog.Trigger asChild>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-red-50"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete spot
            </button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
            <Dialog.Content
              className="fixed left-1/2 top-1/2 z-50 w-full max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-5"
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
                    className="rounded-lg bg-[#F7F7F5] px-3 py-1.5 text-xs font-medium text-[#18181B]"
                  >
                    Cancel
                  </button>
                </Dialog.Close>
                <button
                  type="button"
                  onClick={() => void handleConfirmDeleteSpot()}
                  className="rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white"
                >
                  Delete spot
                </button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </div>
  );
}
