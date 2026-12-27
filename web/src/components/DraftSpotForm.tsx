import { MapPin, Plus, Sparkles, X } from 'lucide-react';

import type { List } from '../api/client';

export interface DraftState {
  lat: number;
  lng: number;
  rawCoords: { lat: number; lng: number };
  snappedCoords: { lat: number; lng: number } | null;
  snappedTitle: string | null;
  snappedElevation?: number;
  usingSnapped: boolean;
  reverseSuggestion: string | null;
}

interface DraftSpotFormProps {
  draft: DraftState;
  title: string;
  locationLabel: string;
  linkUrl: string;
  summary: string;
  targetList: List | null;
  creating: boolean;
  recovery: 'unknown' | 'conflict' | null;
  onTitleChange: (value: string) => void;
  onClearLocationLabel: () => void;
  onLinkUrlChange: (value: string) => void;
  onSummaryChange: (value: string) => void;
  onToggleSnapped: () => void;
  onClearTargetList: () => void;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function DraftSpotForm({
  draft,
  title,
  locationLabel,
  linkUrl,
  summary,
  targetList,
  creating,
  recovery,
  onTitleChange,
  onClearLocationLabel,
  onLinkUrlChange,
  onSummaryChange,
  onToggleSnapped,
  onClearTargetList,
  onCancel,
  onSubmit,
}: DraftSpotFormProps) {
  return (
    <form
      onSubmit={onSubmit}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#F7F7F5] p-4"
      aria-label="Save new spot"
    >
      <div className="mb-1.5 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
          <Plus className="h-3.5 w-3.5 text-[#1F5E3B]" /> Save spot here
        </span>
        <button
          type="button"
          onClick={onCancel}
          disabled={creating || recovery !== null}
          aria-label="Cancel new spot"
          className="rounded p-1 text-[#52525B] hover:bg-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <fieldset disabled={creating || recovery !== null}>
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11px] tabular-nums text-[#52525B]">
            {draft.lat.toFixed(5)}, {draft.lng.toFixed(5)}
          </span>
          {draft.snappedTitle && draft.snappedCoords && (
            <button
              type="button"
              onClick={onToggleSnapped}
              className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#1F5E3B] shadow-xs transition-transform active:scale-[0.97]"
            >
              {draft.usingSnapped
                ? 'Snapped · Use exact point'
                : `Exact point · Snap to ${draft.snappedTitle}`}
            </button>
          )}
          {draft.snappedElevation && (
            <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#52525B]">
              {draft.snappedElevation}m
            </span>
          )}
        </div>

        {draft.reverseSuggestion && !title.trim() && (
          <button
            type="button"
            onClick={() => onTitleChange(draft.reverseSuggestion ?? '')}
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
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="Peak, trail, or place name…"
          className="mb-2 w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
        />

        {locationLabel && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-[#E5E5E0] bg-white/70 px-2.5 py-1 text-xs text-[#52525B]">
            <span className="flex min-w-0 items-center gap-1 truncate">
              <MapPin className="h-3 w-3 shrink-0 text-[#71717A]" />
              <span className="truncate">{locationLabel}</span>
            </span>
            <button
              type="button"
              onClick={onClearLocationLabel}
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
          value={linkUrl}
          onChange={(e) => onLinkUrlChange(e.target.value)}
          placeholder="Link (optional)"
          className="mb-2 w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
        />

        <label className="sr-only" htmlFor="draft-summary">
          Note
        </label>
        <textarea
          id="draft-summary"
          rows={2}
          value={summary}
          onChange={(e) => onSummaryChange(e.target.value)}
          placeholder="Why you saved it (optional)…"
          className="mb-2.5 w-full resize-none rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
        />

        {targetList && (
          <div className="mb-2.5 flex items-center justify-between rounded-lg bg-[#EBF3EE] px-2.5 py-1.5 text-xs text-[#1F5E3B]">
            <span className="truncate">
              Adding to list <strong>{targetList.name}</strong>
            </span>
            <button
              type="button"
              onClick={onClearTargetList}
              aria-label={`Do not add to ${targetList.name}`}
              className="ml-2 rounded p-0.5 hover:bg-white/70"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </fieldset>

      {recovery && (
        <div className="mb-2 text-xs">
          <p role="alert">
            {recovery === 'unknown'
              ? 'The server may have saved this spot. Retry to recover the same save.'
              : 'This save could not be recovered because the request conflicts with an earlier save.'}
          </p>
          <button type="button" disabled={creating} className="mt-1 underline" onClick={onCancel}>
            Discard draft
          </button>
        </div>
      )}

      <button
        type="submit"
        disabled={creating || recovery === 'conflict'}
        className="w-full rounded-lg bg-[#1F5E3B] px-3 py-2 text-xs font-medium text-white transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-60"
      >
        {creating ? 'Saving…' : recovery ? 'Retry save' : 'Save spot'}
      </button>
    </form>
  );
}
