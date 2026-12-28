import { MapPin, Mountain, Sparkles, X } from 'lucide-react';

import type { List } from '../api/client';
import { formatDistance, formatElevation } from '../lib/gpx';
import type { NearbySpotMatch, ParsedGpxPreview } from '../lib/gpx';

export interface DraftState {
  lat: number;
  lng: number;
  rawCoords: { lat: number; lng: number };
  snappedCoords: { lat: number; lng: number } | null;
  snappedTitle: string | null;
  snappedElevation?: number;
  usingSnapped: boolean;
  reverseSuggestion: string | null;
  gpxPreview?: ParsedGpxPreview | null;
  gpxFile?: File | null;
  nearbyMatches?: Array<NearbySpotMatch>;
}

interface DraftSpotFormProps {
  draft: DraftState;
  title: string;
  locationLabel: string;
  linkUrl: string;
  summary: string;
  targetList: List | null;
  creating: boolean;
  attachingToExisting?: boolean;
  recovery: 'unknown' | 'conflict' | null;
  gpxLostAfterReload?: boolean;
  onTitleChange: (value: string) => void;
  onClearLocationLabel: () => void;
  onLinkUrlChange: (value: string) => void;
  onSummaryChange: (value: string) => void;
  onToggleSnapped: () => void;
  onClearTargetList: () => void;
  onAttachGpxToExisting?: (spotId: string) => void;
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
  attachingToExisting = false,
  recovery,
  gpxLostAfterReload = false,
  onTitleChange,
  onClearLocationLabel,
  onLinkUrlChange,
  onSummaryChange,
  onToggleSnapped,
  onClearTargetList,
  onAttachGpxToExisting,
  onCancel,
  onSubmit,
}: DraftSpotFormProps) {
  const gpx = draft.gpxPreview ?? null;
  const nearby = draft.nearbyMatches ?? [];
  const busy = creating || attachingToExisting;
  const heroHeading = title.trim() || (gpx ? gpx.name : 'New spot');

  return (
    <form
      onSubmit={onSubmit}
      className="sheet-scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain bg-paper px-5 pt-4"
      aria-label="Save new spot"
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-subtle">
            {gpx ? 'GPX route' : 'New spot'}
          </span>
          <h2 className="mt-0.5 truncate text-xl font-semibold tracking-tight text-ink">
            {heroHeading}
          </h2>
          {locationLabel ? (
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
              <MapPin className="h-3 w-3 shrink-0 text-subtle" aria-hidden="true" />
              <span className="truncate">{locationLabel}</span>
              <button
                type="button"
                disabled={busy || recovery !== null}
                onClick={onClearLocationLabel}
                aria-label="Clear region label"
                className="rounded p-0.5 text-subtle hover:bg-fog hover:text-ink disabled:opacity-50"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <p className="mt-1 font-mono text-[11px] tabular-nums text-subtle">
              {draft.lat.toFixed(5)}, {draft.lng.toFixed(5)}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy || recovery !== null}
          aria-label="Cancel new spot"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-fog hover:text-ink disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {gpx && (
        <div className="card-enter-animated mb-4 rounded-xl bg-fog p-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs tabular-nums text-ink">
            <span className="rounded-full bg-paper px-2 py-0.5 font-sans text-[11px] font-medium text-pine">
              {gpx.isLoop ? 'Loop' : 'Point-to-point'}
            </span>
            <span className="font-medium">{formatDistance(gpx.distanceM)}</span>
            {gpx.elevationGainM !== null && (
              <span className="inline-flex items-center gap-0.5">
                <Mountain className="h-3 w-3 text-rust" aria-hidden="true" />+
                {formatElevation(gpx.elevationGainM)}
              </span>
            )}
            {gpx.maxEleM !== null && (
              <span className="text-muted">max {formatElevation(gpx.maxEleM)}</span>
            )}
            {gpx.waypoints.length > 0 && (
              <span className="text-muted">
                {gpx.waypoints.length} {gpx.waypoints.length === 1 ? 'wpt' : 'wpts'}
              </span>
            )}
          </div>

          {nearby.length > 0 && onAttachGpxToExisting && (
            <div className="mt-2.5 border-t border-rule pt-2.5">
              <p className="mb-1.5 text-[11px] font-medium text-muted">Attach to nearby spot</p>
              <div className="flex flex-wrap gap-1.5">
                {nearby.map(({ spot, distanceM }) => (
                  <button
                    key={spot.id}
                    type="button"
                    disabled={busy}
                    onClick={() => onAttachGpxToExisting(spot.id)}
                    className="inline-flex max-w-full items-center gap-1 rounded-full bg-paper px-2.5 py-1 text-xs font-medium text-pine shadow-xs transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-pine hover:text-white active:scale-[0.97] disabled:opacity-60"
                  >
                    <span className="truncate">Attach to “{spot.title}”</span>
                    <span className="shrink-0 font-mono text-[10px] opacity-75">
                      ({formatDistance(distanceM)})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <fieldset disabled={busy || recovery !== null} className="space-y-2.5">
        {(draft.snappedTitle && draft.snappedCoords) || draft.snappedElevation ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {draft.snappedTitle && draft.snappedCoords && (
              <button
                type="button"
                onClick={onToggleSnapped}
                className="rounded-full bg-fog px-2.5 py-1 text-xs font-medium text-pine transition-transform active:scale-[0.97]"
              >
                {draft.usingSnapped
                  ? 'Snapped · Use exact point'
                  : `Exact point · Snap to ${draft.snappedTitle}`}
              </button>
            )}
            {draft.snappedElevation && (
              <span className="rounded-full bg-fog px-2.5 py-1 font-mono text-xs tabular-nums text-muted">
                {draft.snappedElevation}m
              </span>
            )}
          </div>
        ) : null}

        {draft.reverseSuggestion && !title.trim() && (
          <button
            type="button"
            onClick={() => onTitleChange(draft.reverseSuggestion ?? '')}
            className="inline-flex items-center gap-1 rounded-full border border-pine/25 bg-pine-soft/50 px-2.5 py-1 text-xs font-medium text-pine transition-transform active:scale-[0.97]"
          >
            <Sparkles className="h-3 w-3" aria-hidden="true" /> Use “{draft.reverseSuggestion}”
          </button>
        )}

        <div>
          <label className="sr-only" htmlFor="draft-title">
            Spot title
          </label>
          <input
            id="draft-title"
            autoFocus
            required
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="Name…"
            className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-pine focus:outline-none"
          />
        </div>

        <div>
          <label className="sr-only" htmlFor="draft-link">
            Optional link
          </label>
          <input
            id="draft-link"
            type="url"
            value={linkUrl}
            onChange={(e) => onLinkUrlChange(e.target.value)}
            placeholder="Link (optional)"
            className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-xs text-ink placeholder:text-subtle focus:border-pine focus:outline-none"
          />
        </div>

        <div>
          <label className="sr-only" htmlFor="draft-summary">
            Note
          </label>
          <textarea
            id="draft-summary"
            rows={2}
            value={summary}
            onChange={(e) => onSummaryChange(e.target.value)}
            placeholder="Why you saved it…"
            className="w-full resize-none rounded-xl border border-rule bg-paper px-3 py-2 text-xs text-ink placeholder:text-subtle focus:border-pine focus:outline-none"
          />
        </div>

        {targetList && (
          <div className="flex items-center justify-between rounded-xl bg-pine-soft px-3 py-2 text-xs text-pine">
            <span className="truncate">
              List: <strong>{targetList.name}</strong>
            </span>
            <button
              type="button"
              onClick={onClearTargetList}
              aria-label={`Do not add to ${targetList.name}`}
              className="ml-2 rounded p-0.5 hover:bg-paper/70"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </fieldset>

      {recovery && (
        <div className="mt-3 rounded-xl bg-fog p-3 text-xs text-ink">
          <p role="alert">
            {recovery === 'unknown'
              ? 'The server may have saved this spot. Retry to recover the same save.'
              : 'This save could not be recovered because the request conflicts with an earlier save.'}
          </p>
          {recovery === 'unknown' && gpxLostAfterReload && (
            <p className="mt-1 text-muted">
              Your GPX file could not be kept across reload. Re-attach it from the spot details
              after recovery.
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            className="mt-1.5 font-medium text-muted underline hover:text-ink"
            onClick={onCancel}
          >
            Discard draft
          </button>
        </div>
      )}

      <button
        type="submit"
        disabled={busy || recovery === 'conflict'}
        className="mt-4 w-full rounded-xl bg-pine px-3 py-2.5 text-sm font-medium text-white transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-pine-dark active:scale-[0.98] disabled:opacity-60"
      >
        {creating ? 'Saving…' : recovery ? 'Retry save' : gpx ? 'Save as new hike' : 'Save spot'}
      </button>
    </form>
  );
}
