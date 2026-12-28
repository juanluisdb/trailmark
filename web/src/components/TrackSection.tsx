import { useState } from 'react';
import { Check, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { api, downloadTrackGpxBlob, trackDownloadUrl, uploadTrackGpx } from '../api/client';
import type { SpotTrack, TrackPoint, Visit } from '../api/client';
import { formatDistance, formatElevation, MAX_GPX_UPLOAD_BYTES } from '../lib/gpx';
import { ElevationChart } from './ElevationChart';

interface TrackSectionProps {
  spotId: string;
  spotTitle: string;
  tracks: ReadonlyArray<SpotTrack>;
  visits: ReadonlyArray<Visit>;
  activeTrackId: string | null;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  uploading: boolean;
  onUploadingChange: (busy: boolean) => void;
  onSelectTrack: (trackId: string) => void;
  onHoverPoint: (point: TrackPoint | null) => void;
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
}

export function TrackSection({
  spotId,
  spotTitle,
  tracks,
  visits,
  activeTrackId,
  fileInputRef,
  uploading,
  onUploadingChange,
  onSelectTrack,
  onHoverPoint,
  onChanged,
  onError,
}: TrackSectionProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const activeTrack = tracks.find((t) => t.id === activeTrackId) ?? tracks[0] ?? null;
  const visitCountByTrack = new Map<string, number>();
  for (const visit of visits) {
    if (visit.track_id) {
      visitCountByTrack.set(visit.track_id, (visitCountByTrack.get(visit.track_id) ?? 0) + 1);
    }
  }
  const activeTrackVisits = activeTrack ? (visitCountByTrack.get(activeTrack.id) ?? 0) : 0;

  const handleUploadFile = async (file: File) => {
    if (uploading) {
      return;
    }
    if (file.size > MAX_GPX_UPLOAD_BYTES) {
      onError('GPX file exceeds the 10 MB limit.');
      return;
    }
    onUploadingChange(true);
    try {
      const { data, response } = await uploadTrackGpx(spotId, file, { filename: file.name });
      if (response.status === 409) {
        onError('This exact GPX track is already attached to this spot.');
        return;
      }
      if (!response.ok || !data) {
        onError('Could not attach GPX file. Check that it is valid GPX XML.');
        return;
      }
      await onChanged();
      onSelectTrack(data.id);
      toast.success(`Attached "${data.name}"`);
    } catch {
      onError('Network error while uploading GPX.');
    } finally {
      onUploadingChange(false);
    }
  };

  const handleRename = async (e: React.FormEvent, track: SpotTrack) => {
    e.preventDefault();
    if (!editName.trim() || savingName) {
      return;
    }
    setSavingName(true);
    try {
      const { error } = await api.PATCH('/api/v1/tracks/{track_id}', {
        params: { path: { track_id: track.id } },
        body: { name: editName.trim() },
      });
      if (error) {
        onError('Could not rename track.');
        return;
      }
      setEditingId(null);
      await onChanged();
    } catch {
      onError('Network error while renaming track.');
    } finally {
      setSavingName(false);
    }
  };

  const handleDelete = async (track: SpotTrack) => {
    if (deletingId) {
      return;
    }
    setDeletingId(track.id);
    try {
      let backupBlob: Blob | null = null;
      try {
        backupBlob = await downloadTrackGpxBlob(track.id);
      } catch {
        // Best-effort undo buffer.
      }
      const linkedVisitIds = visits.filter((v) => v.track_id === track.id).map((v) => v.id);

      const { error } = await api.DELETE('/api/v1/tracks/{track_id}', {
        params: { path: { track_id: track.id } },
      });
      if (error) {
        onError('Could not delete GPX track.');
        return;
      }
      onHoverPoint(null);
      await onChanged();

      if (backupBlob) {
        const blobToRestore = backupBlob;
        toast(`Removed "${track.name}"`, {
          action: {
            label: 'Undo',
            onClick: () => {
              void (async () => {
                try {
                  const { data, response } = await uploadTrackGpx(spotId, blobToRestore, {
                    name: track.name,
                    filename: track.filename,
                  });
                  if (!response.ok && response.status !== 409) {
                    onError('Could not restore GPX track.');
                    return;
                  }
                  if (data && linkedVisitIds.length > 0) {
                    const relinkResults = await Promise.all(
                      linkedVisitIds.map((visitId) =>
                        api.PATCH('/api/v1/visits/{visit_id}', {
                          params: { path: { visit_id: visitId } },
                          body: { track_id: data.id },
                        }),
                      ),
                    );
                    if (relinkResults.some((res) => Boolean(res.error))) {
                      onError('Restored GPX track, but some visit links could not be restored.');
                    }
                  }
                  await onChanged();
                  if (data) {
                    onSelectTrack(data.id);
                  }
                } catch {
                  onError('Network error while restoring GPX track.');
                }
              })();
            },
          },
        });
      } else {
        toast(`Removed "${track.name}"`);
      }
    } catch {
      onError('Network error while deleting GPX track.');
    } finally {
      setDeletingId(null);
    }
  };

  const showVisibleTrackName =
    activeTrack !== null &&
    (tracks.length > 1 || activeTrack.name.trim().toLowerCase() !== spotTitle.trim().toLowerCase());

  return (
    <section aria-label="GPX routes">
      <input
        ref={fileInputRef}
        type="file"
        accept=".gpx,application/gpx+xml,text/xml,application/xml"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            void handleUploadFile(file);
          }
        }}
      />

      {activeTrack && (
        <div className="mt-4 border-t border-rule pt-4">
          {tracks.length > 1 && (
            <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Track variants">
              {tracks.map((track) => {
                const selected = track.id === activeTrack.id;
                const trackVisits = visitCountByTrack.get(track.id) ?? 0;
                return (
                  <button
                    key={track.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setEditingId(null);
                      onHoverPoint(null);
                      onSelectTrack(track.id);
                    }}
                    className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                      selected ? 'bg-pine text-white' : 'bg-fog text-muted hover:text-ink'
                    }`}
                  >
                    {trackVisits > 0 && (
                      <Check
                        className={`h-3 w-3 shrink-0 ${selected ? 'text-white' : 'text-pine'}`}
                        aria-label={trackVisits === 1 ? 'Hiked' : `Hiked ${trackVisits} times`}
                      />
                    )}
                    <span className="max-w-[170px] truncate">{track.name}</span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums opacity-80">
                      {formatDistance(track.distance_m)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-3 divide-x divide-rule pb-3 tabular-nums">
            <div className="pr-3">
              <span className="block text-[11px] font-medium text-subtle">Distance</span>
              <span className="mt-0.5 block text-lg font-semibold tracking-tight text-ink">
                {formatDistance(activeTrack.distance_m)}
              </span>
            </div>
            <div className="px-3">
              <span className="block text-[11px] font-medium text-subtle">Ascent</span>
              <span className="mt-0.5 block text-lg font-semibold tracking-tight text-ink">
                {activeTrack.elevation_gain_m !== null && activeTrack.elevation_gain_m !== undefined
                  ? `+${formatElevation(activeTrack.elevation_gain_m)}`
                  : '—'}
              </span>
            </div>
            <div className="pl-3">
              <span className="block text-[11px] font-medium text-subtle">
                {activeTrack.max_ele_m !== null && activeTrack.max_ele_m !== undefined
                  ? 'High point'
                  : 'Loss'}
              </span>
              <span className="mt-0.5 block text-lg font-semibold tracking-tight text-ink">
                {activeTrack.max_ele_m !== null && activeTrack.max_ele_m !== undefined
                  ? formatElevation(activeTrack.max_ele_m)
                  : activeTrack.elevation_loss_m !== null &&
                      activeTrack.elevation_loss_m !== undefined
                    ? `-${formatElevation(activeTrack.elevation_loss_m)}`
                    : '—'}
              </span>
            </div>
          </div>

          <ElevationChart
            key={activeTrack.id}
            points={activeTrack.detail_points}
            onHoverPoint={onHoverPoint}
          />

          {editingId === activeTrack.id ? (
            <form
              onSubmit={(e) => void handleRename(e, activeTrack)}
              className="mt-2.5 flex items-center gap-1.5"
            >
              <label htmlFor="rename-track" className="sr-only">
                Track name
              </label>
              <input
                id="rename-track"
                autoFocus
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink focus:border-pine focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingName}
                className="rounded-lg bg-pine px-2.5 py-1.5 text-xs font-medium text-white transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="rounded-lg bg-fog px-2.5 py-1.5 text-xs text-muted transition-colors hover:text-ink"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                {showVisibleTrackName ? (
                  <p className="truncate text-xs font-medium text-ink">{activeTrack.name}</p>
                ) : (
                  <span className="sr-only">{activeTrack.name}</span>
                )}
                <p className="truncate text-xs text-subtle">
                  {activeTrack.is_loop ? 'Loop' : 'Point-to-point'}
                  {activeTrack.waypoints.length > 0 &&
                    ` · ${activeTrack.waypoints.length} ${activeTrack.waypoints.length === 1 ? 'waypoint' : 'waypoints'}`}
                  {activeTrackVisits > 0 && (
                    <span className="font-medium text-pine">
                      {activeTrackVisits === 1 ? ' · Hiked' : ` · Hiked ${activeTrackVisits}×`}
                    </span>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <a
                  href={trackDownloadUrl(activeTrack.id)}
                  download={activeTrack.filename}
                  title="Download original .gpx"
                  aria-label={`Download ${activeTrack.filename}`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-fog hover:text-pine active:scale-[0.95]"
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
                <button
                  type="button"
                  title="Rename track"
                  aria-label={`Rename ${activeTrack.name}`}
                  onClick={() => {
                    setEditName(activeTrack.name);
                    setEditingId(activeTrack.id);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-fog hover:text-ink active:scale-[0.95]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={deletingId === activeTrack.id}
                  title="Remove track"
                  aria-label={`Remove ${activeTrack.name}`}
                  onClick={() => void handleDelete(activeTrack)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-red-50 hover:text-danger active:scale-[0.95] disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="ml-0.5 inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-pine transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-fog active:scale-[0.97] disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" /> {uploading ? 'Uploading…' : 'Add GPX'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
