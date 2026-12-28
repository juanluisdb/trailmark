import { useId, useState } from 'react';
import { Check, Pencil, Plus, Route, Star, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';

import { api } from '../api/client';
import type { SpotTrack, Visit } from '../api/client';

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface VisitFormValues {
  visited_on: string | null;
  track_id: string | null;
  rating: number | null;
  notes: string;
}

interface VisitFormProps {
  tracks: ReadonlyArray<SpotTrack>;
  initialDate?: string | null;
  initialTrackId?: string | null;
  initialRating?: number | null;
  initialNotes?: string;
  submitLabel: string;
  submittingLabel: string;
  onSubmit: (values: VisitFormValues) => Promise<boolean>;
  onCancel: () => void;
}

function VisitForm({
  tracks,
  initialDate = todayIso(),
  initialTrackId = null,
  initialRating = null,
  initialNotes = '',
  submitLabel,
  submittingLabel,
  onSubmit,
  onCancel,
}: VisitFormProps) {
  const [visitedOn, setVisitedOn] = useState(initialDate ?? '');
  const [trackId, setTrackId] = useState<string | null>(initialTrackId);
  const [rating, setRating] = useState<number | null>(initialRating);
  const [notes, setNotes] = useState(initialNotes);
  const [submitting, setSubmitting] = useState(false);

  const dateId = useId();
  const notesId = useId();
  const singleTrack = tracks.length === 1 ? (tracks[0] ?? null) : null;
  const resolvedTrackId = trackId && tracks.some((t) => t.id === trackId) ? trackId : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit({
        visited_on: visitedOn.trim() || null,
        track_id: resolvedTrackId,
        rating,
        notes: notes.trim(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="card-enter-animated space-y-2.5 rounded-xl bg-fog p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={dateId} className="text-xs font-medium text-muted">
          Date
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id={dateId}
            type="date"
            value={visitedOn}
            onChange={(e) => setVisitedOn(e.target.value)}
            className="rounded-lg border border-rule bg-paper px-2 py-1 text-xs tabular-nums text-ink focus:border-pine focus:outline-none"
          />
          {visitedOn ? (
            <button
              type="button"
              onClick={() => setVisitedOn('')}
              title="Clear date"
              aria-label="Clear date"
              className="rounded-md p-1 text-subtle transition-colors hover:bg-paper hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setVisitedOn(todayIso())}
              className="rounded-md bg-paper px-2 py-1 text-[11px] font-medium text-muted transition-transform hover:text-ink active:scale-[0.97]"
            >
              Today
            </button>
          )}
        </div>
      </div>

      {singleTrack && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted">Route</span>
          <button
            type="button"
            onClick={() => setTrackId((cur) => (cur ? null : singleTrack.id))}
            aria-pressed={trackId === singleTrack.id}
            className={`inline-flex max-w-[210px] items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
              trackId === singleTrack.id
                ? 'bg-pine text-white'
                : 'border border-rule bg-paper text-muted'
            }`}
          >
            <Route className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {trackId === singleTrack.id ? singleTrack.name : 'Place only'}
            </span>
          </button>
        </div>
      )}

      {tracks.length > 1 && (
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-muted">Route hiked</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Route hiked">
            {tracks.map((track) => {
              const selected = trackId === track.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setTrackId(track.id)}
                  className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                    selected
                      ? 'bg-pine text-white'
                      : 'border border-rule bg-paper text-muted hover:text-ink'
                  }`}
                >
                  <Route className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="max-w-[160px] truncate">{track.name}</span>
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={trackId === null}
              onClick={() => setTrackId(null)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                trackId === null
                  ? 'bg-ink text-white'
                  : 'border border-rule bg-paper text-muted hover:text-ink'
              }`}
            >
              Place only
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted">Rating</span>
        <div className="flex items-center gap-1" role="group" aria-label="Rating 1 to 5">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setRating((prev) => (prev === n ? null : n))}
              aria-label={`${n} star${n > 1 ? 's' : ''}`}
              aria-pressed={rating !== null && n <= rating}
              className="rounded p-1 transition-transform hover:bg-paper active:scale-[0.92]"
            >
              <Star
                className={`h-4 w-4 ${
                  rating !== null && n <= rating ? 'fill-amber text-amber' : 'text-subtle'
                }`}
              />
            </button>
          ))}
        </div>
      </div>

      <label htmlFor={notesId} className="sr-only">
        Private journal notes
      </label>
      <textarea
        id={notesId}
        rows={3}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Conditions, highlights, what you loved…"
        className="w-full resize-none rounded-lg border border-rule bg-paper px-2.5 py-2 text-sm text-ink placeholder:text-subtle focus:border-pine focus:outline-none"
      />

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-pine px-3 py-1.5 text-xs font-medium text-white transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60"
        >
          {submitting ? submittingLabel : submitLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-paper"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

interface VisitSectionProps {
  spotId: string;
  visits: ReadonlyArray<Visit>;
  tracks: ReadonlyArray<SpotTrack>;
  activeTrackId: string | null;
  adding: boolean;
  markingVisited: boolean;
  onAddingChange: (open: boolean) => void;
  onBeenHere: () => void;
  onSelectTrack: (trackId: string) => void;
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
}

export function VisitSection({
  spotId,
  visits,
  tracks,
  activeTrackId,
  adding,
  markingVisited,
  onAddingChange,
  onBeenHere,
  onSelectTrack,
  onChanged,
  onError,
}: VisitSectionProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const defaultTrackId =
    tracks.length === 1 ? (tracks[0]?.id ?? null) : (activeTrackId ?? tracks[0]?.id ?? null);

  const handleAdd = async (values: VisitFormValues) => {
    try {
      const { error } = await api.POST('/api/v1/spots/{id}/visits', {
        params: { path: { id: spotId } },
        body: values,
      });
      if (error) {
        onError(error.message ?? 'Could not log visit.');
        return false;
      }
      onAddingChange(false);
      await onChanged();
      return true;
    } catch {
      onError('Network error while logging visit.');
      return false;
    }
  };

  const handleEdit = async (visitId: string, values: VisitFormValues) => {
    try {
      const { error } = await api.PATCH('/api/v1/visits/{visit_id}', {
        params: { path: { visit_id: visitId } },
        body: values,
      });
      if (error) {
        onError(error.message ?? 'Could not update visit.');
        return false;
      }
      setEditingId(null);
      await onChanged();
      return true;
    } catch {
      onError('Network error while updating visit.');
      return false;
    }
  };

  const handleDelete = async (visit: Visit) => {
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
                  params: { path: { id: spotId } },
                  body: {
                    visited_on: visit.visited_on ?? null,
                    track_id: visit.track_id ?? null,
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

  return (
    <section className="mt-5 border-t border-rule pt-4" aria-label="Visit journal">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-tight text-ink">Journal</h3>
        <div className="flex items-center gap-1.5">
          {visits.length === 0 && (
            <button
              type="button"
              disabled={markingVisited}
              onClick={onBeenHere}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-fog px-2.5 text-xs font-medium text-ink transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-pine-soft hover:text-pine active:scale-[0.97] disabled:opacity-60"
            >
              <Check className="h-3.5 w-3.5 text-pine" aria-hidden="true" />
              {markingVisited ? 'Saving…' : 'Been here'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onAddingChange(!adding)}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-pine px-2.5 text-xs font-medium text-white transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-pine-dark active:scale-[0.97]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Log visit
          </button>
        </div>
      </div>

      {adding && (
        <div className="mt-3">
          <VisitForm
            tracks={tracks}
            initialTrackId={defaultTrackId}
            submitLabel="Save visit"
            submittingLabel="Saving…"
            onSubmit={handleAdd}
            onCancel={() => onAddingChange(false)}
          />
        </div>
      )}

      {visits.length > 0 && (
        <ul className="mt-3 divide-y divide-rule">
          {visits.map((visit) => {
            if (editingId === visit.id) {
              return (
                <li key={visit.id} className="py-3 first:pt-0">
                  <VisitForm
                    tracks={tracks}
                    initialDate={visit.visited_on ?? null}
                    initialTrackId={visit.track_id ?? null}
                    initialRating={visit.rating ?? null}
                    initialNotes={visit.notes}
                    submitLabel="Save"
                    submittingLabel="Saving…"
                    onSubmit={(values) => handleEdit(visit.id, values)}
                    onCancel={() => setEditingId(null)}
                  />
                </li>
              );
            }

            const linkedTrack = visit.track_id ? (trackById.get(visit.track_id) ?? null) : null;
            const dateLabel = visit.visited_on ?? 'Visited';

            return (
              <li key={visit.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums text-muted">
                      {!visit.visited_on && (
                        <Check className="h-3.5 w-3.5 text-pine" aria-hidden="true" />
                      )}
                      {dateLabel}
                    </span>
                    {visit.rating !== null && visit.rating !== undefined && (
                      <span
                        className="inline-flex items-center gap-0.5 text-xs font-medium tabular-nums text-amber-800"
                        aria-label={`Rated ${visit.rating} out of 5`}
                      >
                        <Star className="h-3 w-3 fill-amber text-amber" />
                        {visit.rating}/5
                      </span>
                    )}
                    {linkedTrack && (
                      <button
                        type="button"
                        onClick={() => onSelectTrack(linkedTrack.id)}
                        className="inline-flex max-w-[180px] items-center gap-1 rounded-full bg-fog px-2 py-0.5 text-[11px] font-medium text-pine transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-pine-soft active:scale-[0.97]"
                      >
                        <Route className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{linkedTrack.name}</span>
                      </button>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => setEditingId(visit.id)}
                      aria-label={`Edit visit ${dateLabel}`}
                      className="rounded-md p-1.5 text-subtle transition-colors hover:bg-fog hover:text-ink"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(visit)}
                      aria-label={`Delete visit ${dateLabel}`}
                      className="rounded-md p-1.5 text-subtle transition-colors hover:bg-red-50 hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {visit.notes && (
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink">
                    {visit.notes}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
