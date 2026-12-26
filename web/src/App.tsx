import { useCallback, useEffect, useState } from 'react';
import { Check, Layers, MapPin, Plus, Trash2, X } from 'lucide-react';

import { api, type SpotDetail, type SpotStatus, type SpotSummary } from './api/client';
import { BASEMAP_PRESETS, type BasemapId } from './map/basemaps';
import { MapCanvas } from './map/MapCanvas';

export function App() {
  const [spots, setSpots] = useState<SpotSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState<SpotStatus | 'all'>('all');
  const [basemap, setBasemap] = useState<BasemapId>('openfreemap');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSpot, setSelectedSpot] = useState<SpotDetail | null>(null);
  const [draftPoint, setDraftPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSummary, setDraftSummary] = useState('');
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; zoom?: number; seq: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadSpots = useCallback(async () => {
    setError(null);
    const { data, error: err } = await api.GET('/api/v1/spots', {
      params: {
        query: {
          status: statusFilter === 'all' ? undefined : statusFilter,
        },
      },
    });
    setLoading(false);
    if (err || !data) {
      setError('Could not load spots from the server.');
      return;
    }
    setSpots(data.items);
  }, [statusFilter]);

  useEffect(() => {
    void loadSpots();
  }, [loadSpots]);

  useEffect(() => {
    if (!selectedId) {
      setSelectedSpot(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data } = await api.GET('/api/v1/spots/{id}', {
        params: { path: { id: selectedId } },
      });
      if (!cancelled && data) {
        setSelectedSpot(data);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const handleCreateSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftPoint || !draftTitle.trim()) return;
    const { data, error: err } = await api.POST('/api/v1/spots', {
      body: {
        title: draftTitle.trim(),
        lat: draftPoint.lat,
        lng: draftPoint.lng,
        status: 'want_to_go',
        summary: draftSummary.trim() || null,
      },
    });
    if (err || !data) {
      setError('Could not save spot. Check title and coordinates.');
      return;
    }
    setDraftPoint(null);
    setDraftTitle('');
    setDraftSummary('');
    setSelectedId(data.id);
    setSelectedSpot(data);
    await loadSpots();
  };

  const handleDeleteSpot = async (id: string) => {
    const { error: err } = await api.DELETE('/api/v1/spots/{id}', {
      params: { path: { id } },
    });
    if (err) {
      setError('Could not delete spot.');
      return;
    }
    setSelectedId(null);
    setSelectedSpot(null);
    await loadSpots();
  };

  const handleToggleStatus = async (spot: SpotDetail, next: SpotStatus) => {
    const { data, error: err } = await api.PATCH('/api/v1/spots/{id}', {
      params: { path: { id: spot.id } },
      body: { status: next },
    });
    if (err || !data) {
      setError('Could not update spot status.');
      return;
    }
    setSelectedSpot(data);
    await loadSpots();
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#F7F7F5]">
      <MapCanvas
        spots={spots}
        selectedSpotId={selectedId}
        draftPoint={draftPoint}
        basemap={basemap}
        flyTo={flyTo}
        onSelectSpot={(id) => {
          setDraftPoint(null);
          setSelectedId(id);
        }}
        onPickPoint={(coords) => {
          setSelectedId(null);
          setDraftPoint(coords);
        }}
      />

      {/* Basemap switcher */}
      <div
        className="absolute right-4 top-4 z-10 flex items-center gap-1 rounded-xl bg-white/95 p-1 backdrop-blur"
        style={{ boxShadow: 'var(--shadow-border)' }}
        role="group"
        aria-label="Map layer"
      >
        <Layers className="ml-2 mr-1 h-4 w-4 text-[#52525B]" aria-hidden="true" />
        {BASEMAP_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => setBasemap(preset.id)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              basemap === preset.id
                ? 'bg-[#1F5E3B] text-white'
                : 'text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]'
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Left panel */}
      <aside
        className="absolute bottom-4 left-4 top-4 z-10 flex w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white/95 backdrop-blur"
        style={{ boxShadow: 'var(--shadow-panel)' }}
        aria-label="Saved hiking spots"
      >
        <header className="border-b border-[#E5E5E0] px-4 py-3">
          <div className="flex items-center justify-between">
            <h1 className="text-sm font-semibold tracking-tight text-[#18181B]">Trailmark</h1>
            <span className="text-xs tabular-nums text-[#52525B]">{spots.length} spots</span>
          </div>

          <div className="mt-2.5 flex gap-1" role="tablist" aria-label="Filter by status">
            {(
              [
                ['all', 'All'],
                ['want_to_go', 'Want'],
                ['done', 'Done'],
                ['archived', 'Archived'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={statusFilter === value}
                onClick={() => setStatusFilter(value)}
                className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                  statusFilter === value
                    ? 'bg-[#1F5E3B] text-white'
                    : 'bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </header>

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-[#B91C1C]"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="p-1"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {draftPoint && (
          <form
            onSubmit={handleCreateSpot}
            className="border-b border-[#E5E5E0] bg-[#F7F7F5] p-4"
            aria-label="Save new spot"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
                <Plus className="h-3.5 w-3.5 text-[#1F5E3B]" /> Save spot here
              </span>
              <button
                type="button"
                onClick={() => setDraftPoint(null)}
                aria-label="Cancel new spot"
                className="rounded p-1 text-[#52525B] hover:bg-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mb-2 font-mono text-[11px] tabular-nums text-[#52525B]">
              {draftPoint.lat.toFixed(5)}, {draftPoint.lng.toFixed(5)}
            </p>
            <label className="sr-only" htmlFor="draft-title">
              Spot title
            </label>
            <input
              id="draft-title"
              autoFocus
              required
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="Peak, trail, or place name…"
              className="mb-2 w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <label className="sr-only" htmlFor="draft-summary">
              Note
            </label>
            <textarea
              id="draft-summary"
              rows={2}
              value={draftSummary}
              onChange={(e) => setDraftSummary(e.target.value)}
              placeholder="Why you saved it (optional)…"
              className="mb-3 w-full resize-none rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-[#1F5E3B] px-3 py-2 text-xs font-medium text-white transition-transform active:scale-[0.98]"
            >
              Save spot
            </button>
          </form>
        )}

        {selectedSpot ? (
          <div className="flex-1 overflow-y-auto p-4">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-base font-semibold text-[#18181B] [text-wrap:balance]">
                {selectedSpot.title}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close spot details"
                className="rounded-lg p-1.5 text-[#52525B] hover:bg-[#F7F7F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums text-[#52525B]">
              {selectedSpot.lat.toFixed(5)}, {selectedSpot.lng.toFixed(5)}
            </p>
            <div className="mt-3 flex gap-1.5">
              {(['want_to_go', 'done', 'archived'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => void handleToggleStatus(selectedSpot, st)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                    selectedSpot.status === st
                      ? st === 'done'
                        ? 'bg-[#334155] text-white'
                        : 'bg-[#1F5E3B] text-white'
                      : 'bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  {st === 'want_to_go' ? 'Want to go' : st === 'done' ? 'Done' : 'Archived'}
                </button>
              ))}
            </div>
            {selectedSpot.summary && (
              <p className="mt-3 text-sm leading-relaxed text-[#52525B]">{selectedSpot.summary}</p>
            )}
            <div className="mt-6 border-t border-[#E5E5E0] pt-3">
              <button
                type="button"
                onClick={() => void handleDeleteSpot(selectedSpot.id)}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete spot
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-2">
            {loading ? (
              <p className="p-3 text-xs text-[#52525B]">Loading spots…</p>
            ) : spots.length === 0 ? (
              <div className="p-4 text-center">
                <MapPin className="mx-auto mb-2 h-5 w-5 text-[#1F5E3B]" />
                <p className="text-sm font-medium text-[#18181B]">No spots yet</p>
                <p className="mt-1 text-xs text-[#52525B]">
                  Click anywhere on the map to save your first hike or place.
                </p>
              </div>
            ) : (
              <ul className="space-y-1">
                {spots.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftPoint(null);
                        setSelectedId(s.id);
                        setFlyTo({ lat: s.lat, lng: s.lng, seq: Date.now() });
                      }}
                      className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[#F7F7F5]"
                    >
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white ${
                          s.status === 'done'
                            ? 'bg-[#334155]'
                            : s.status === 'archived'
                              ? 'bg-[#A1A1AA]'
                              : 'bg-[#1F5E3B]'
                        }`}
                        aria-hidden="true"
                      >
                        {s.status === 'done' ? (
                          <Check className="h-3 w-3" />
                        ) : (
                          <MapPin className="h-3 w-3" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-[#18181B]">
                          {s.title}
                        </span>
                        {s.summary && (
                          <span className="block truncate text-xs text-[#52525B]">{s.summary}</span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
