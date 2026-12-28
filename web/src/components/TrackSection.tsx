import { useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Download,
  Mountain,
  Pencil,
  Plus,
  Route,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';

import { api, downloadTrackGpxBlob, trackDownloadUrl, uploadTrackGpx } from '../api/client';
import type { SpotTrack, TrackPoint, Visit } from '../api/client';
import { formatDistance, formatElevation, MAX_GPX_UPLOAD_BYTES } from '../lib/gpx';
import { ElevationChart } from './ElevationChart';

interface TrackSectionProps {
  spotId: string;
  tracks: ReadonlyArray<SpotTrack>;
  visits: ReadonlyArray<Visit>;
  activeTrackId: string | null;
  onSelectTrack: (trackId: string) => void;
  onHoverPoint: (point: TrackPoint | null) => void;
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
}

export function TrackSection({
  spotId,
  tracks,
  visits,
  activeTrackId,
  onSelectTrack,
  onHoverPoint,
  onChanged,
  onError,
}: TrackSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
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
    setUploading(true);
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
      setUploading(false);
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

  return (
    <section className="mt-4" aria-label="GPX routes">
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

      {!activeTrack ? (
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#D4D4CE] bg-[#F7F7F5]/70 px-3 py-2 text-xs font-medium text-[#52525B] transition-[transform,border-color,background-color,color] duration-150 ease-[var(--ease-out)] hover:border-[#1F5E3B]/40 hover:bg-[#EBF3EE]/50 hover:text-[#1F5E3B] active:scale-[0.98] disabled:opacity-60"
        >
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          {uploading ? 'Uploading GPX…' : 'Attach GPX route'}
        </button>
      ) : (
        <div className="card-enter-animated rounded-xl border border-[#1F5E3B]/15 bg-[#F4F8F5] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#14532D]">
              <Route className="h-3.5 w-3.5" aria-hidden="true" />
              {tracks.length === 1 ? 'GPX Route' : `GPX Routes (${tracks.length})`}
            </span>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#1F5E3B] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white/80 active:scale-[0.97] disabled:opacity-60"
            >
              <Plus className="h-3 w-3" /> {uploading ? 'Uploading…' : 'Add GPX'}
            </button>
          </div>

          {tracks.length > 1 && (
            <div className="mt-2 flex flex-wrap gap-1.5" role="tablist" aria-label="Track variants">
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
                    className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                      selected
                        ? 'bg-[#1F5E3B] text-white'
                        : 'bg-white text-[#52525B] hover:text-[#18181B]'
                    }`}
                  >
                    {trackVisits > 0 && (
                      <Check
                        className={`h-3 w-3 shrink-0 ${selected ? 'text-white' : 'text-[#1F5E3B]'}`}
                        aria-label={trackVisits === 1 ? 'Hiked' : `Hiked ${trackVisits} times`}
                      />
                    )}
                    <span className="max-w-[170px] truncate">{track.name}</span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-80">
                      {formatDistance(track.distance_m)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {editingId === activeTrack.id ? (
            <form
              onSubmit={(e) => void handleRename(e, activeTrack)}
              className="mt-2 flex items-center gap-1.5"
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
                className="min-w-0 flex-1 rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingName}
                className="rounded-lg bg-[#1F5E3B] px-2.5 py-1 text-xs font-medium text-white transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="rounded-lg bg-white px-2 py-1 text-xs text-[#52525B] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-[#18181B]">{activeTrack.name}</p>
                <p className="truncate text-[10px] text-[#71717A]">
                  {activeTrack.is_loop ? 'Loop' : 'Point-to-point'}
                  {activeTrack.waypoints.length > 0 &&
                    ` · ${activeTrack.waypoints.length} ${activeTrack.waypoints.length === 1 ? 'waypoint' : 'waypoints'}`}
                  {activeTrackVisits > 0 && (
                    <span className="font-medium text-[#1F5E3B]">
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
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#1F5E3B] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.95]"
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
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#52525B] transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-white hover:text-[#18181B] active:scale-[0.95]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={deletingId === activeTrack.id}
                  title="Remove track"
                  aria-label={`Remove ${activeTrack.name}`}
                  onClick={() => void handleDelete(activeTrack)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#B91C1C] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.95] disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="mt-2 grid grid-cols-3 gap-1.5 font-mono tabular-nums">
            <div className="rounded-lg bg-white px-2 py-1.5">
              <span className="block font-sans text-[10px] text-[#71717A]">Distance</span>
              <span className="text-xs font-semibold text-[#18181B]">
                {formatDistance(activeTrack.distance_m)}
              </span>
            </div>
            <div className="rounded-lg bg-white px-2 py-1.5">
              <span className="flex items-center gap-0.5 font-sans text-[10px] text-[#71717A]">
                <ArrowUpRight className="h-2.5 w-2.5 text-[#1F5E3B]" /> Gain
              </span>
              <span className="text-xs font-semibold text-[#18181B]">
                {activeTrack.elevation_gain_m !== null && activeTrack.elevation_gain_m !== undefined
                  ? `+${formatElevation(activeTrack.elevation_gain_m)}`
                  : '—'}
              </span>
            </div>
            <div className="rounded-lg bg-white px-2 py-1.5">
              <span className="flex items-center gap-0.5 font-sans text-[10px] text-[#71717A]">
                {activeTrack.max_ele_m !== null && activeTrack.max_ele_m !== undefined ? (
                  <>
                    <Mountain className="h-2.5 w-2.5 text-[#52525B]" /> Max ele
                  </>
                ) : (
                  <>
                    <ArrowDownRight className="h-2.5 w-2.5 text-[#52525B]" /> Loss
                  </>
                )}
              </span>
              <span className="text-xs font-semibold text-[#18181B]">
                {activeTrack.max_ele_m !== null && activeTrack.max_ele_m !== undefined
                  ? formatElevation(activeTrack.max_ele_m)
                  : activeTrack.elevation_loss_m !== null &&
                      activeTrack.elevation_loss_m !== undefined
                    ? `-${formatElevation(activeTrack.elevation_loss_m)}`
                    : '—'}
              </span>
            </div>
          </div>

          <div className="mt-2">
            <ElevationChart
              key={activeTrack.id}
              points={activeTrack.detail_points}
              onHoverPoint={onHoverPoint}
            />
          </div>
        </div>
      )}
    </section>
  );
}
