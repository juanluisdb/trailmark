import { useId, useMemo, useRef, useState } from 'react';

import type { TrackPoint } from '../api/client';
import { formatDistance, formatElevation } from '../lib/gpx';

interface ElevationChartProps {
  points: ReadonlyArray<TrackPoint>;
  onHoverPoint?: (point: TrackPoint | null) => void;
}

interface ElePoint {
  point: TrackPoint;
  ele: number;
  dist: number;
}

const CHART_WIDTH = 320;
const CHART_HEIGHT = 100;
const PAD_LEFT = 36;
const PAD_RIGHT = 8;
const PAD_TOP = 10;
const PAD_BOTTOM = 18;

function formatElevationRange(minEle: number, maxEle: number): string {
  const lo = Math.round(minEle);
  const hi = Math.round(maxEle);
  if (lo === hi) {
    return `${lo} m`;
  }
  return lo < 0 ? `${lo} to ${hi} m` : `${lo}–${hi} m`;
}

export function ElevationChart({ points, onHoverPoint }: ElevationChartProps) {
  const gradientId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const series = useMemo<Array<ElePoint>>(() => {
    const out: Array<ElePoint> = [];
    for (const point of points) {
      if (point.ele_m !== null && point.ele_m !== undefined && Number.isFinite(point.ele_m)) {
        out.push({ point, ele: point.ele_m, dist: point.dist_m });
      }
    }
    return out;
  }, [points]);

  const geometry = useMemo(() => {
    const firstSeries = series[0];
    const lastSeries = series.at(-1);
    if (series.length < 2 || !firstSeries || !lastSeries) {
      return null;
    }
    const maxDist = Math.max(lastSeries.dist, 1);
    let minEle = Number.POSITIVE_INFINITY;
    let maxEle = Number.NEGATIVE_INFINITY;
    for (const item of series) {
      minEle = Math.min(minEle, item.ele);
      maxEle = Math.max(maxEle, item.ele);
    }
    const eleSpan = Math.max(maxEle - minEle, 20);
    const plotW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
    const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

    const coords = series.map((item) => ({
      x: PAD_LEFT + (item.dist / maxDist) * plotW,
      y: PAD_TOP + (1 - (item.ele - minEle) / eleSpan) * plotH,
    }));
    const firstCoord = coords[0];
    const lastCoord = coords.at(-1);
    if (!firstCoord || !lastCoord) {
      return null;
    }

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const baseY = (PAD_TOP + plotH).toFixed(1);
    const areaPath = `${linePath} L${lastCoord.x.toFixed(1)},${baseY} L${firstCoord.x.toFixed(1)},${baseY} Z`;

    return { maxDist, minEle, maxEle, plotW, plotH, coords, linePath, areaPath };
  }, [series]);

  if (!geometry) {
    return null;
  }

  const selectIndex = (idx: number) => {
    const clamped = Math.max(0, Math.min(series.length - 1, idx));
    const chosen = series[clamped];
    setHoverIdx(clamped);
    onHoverPoint?.(chosen ? chosen.point : null);
  };

  const updateHover = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) {
      return;
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const relX = ((clientX - rect.left) / rect.width) * CHART_WIDTH;
    const frac = Math.max(0, Math.min(1, (relX - PAD_LEFT) / geometry.plotW));
    const targetDist = frac * geometry.maxDist;

    let bestIdx = 0;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let i = 0; i < series.length; i += 1) {
      const item = series[i];
      if (!item) {
        continue;
      }
      const diff = Math.abs(item.dist - targetDist);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    selectIndex(bestIdx);
  };

  const clearHover = () => {
    activePointerIdRef.current = null;
    setHoverIdx(null);
    onHoverPoint?.(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    const step = Math.max(1, Math.round(series.length / 25));
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectIndex(hoverIdx === null ? 0 : hoverIdx + step);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectIndex(hoverIdx === null ? series.length - 1 : hoverIdx - step);
    } else if (e.key === 'Home') {
      e.preventDefault();
      selectIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      selectIndex(series.length - 1);
    } else if (e.key === 'Escape') {
      if (hoverIdx !== null) {
        e.preventDefault();
        clearHover();
      }
    }
  };

  const hovered = hoverIdx !== null ? series[hoverIdx] : null;
  const hoveredCoord = hoverIdx !== null ? geometry.coords[hoverIdx] : null;

  let gradePct: number | null = null;
  if (hoverIdx !== null && series.length >= 2) {
    const lo = series[Math.max(0, hoverIdx - 2)];
    const hi = series[Math.min(series.length - 1, hoverIdx + 2)];
    if (lo && hi) {
      const dd = hi.dist - lo.dist;
      if (dd >= 10) {
        gradePct = Math.round(((hi.ele - lo.ele) / dd) * 100);
      }
    }
  }

  return (
    <div className="select-none">
      <div className="mb-1 flex h-4 items-center justify-between font-mono text-[11px] tabular-nums text-muted">
        {hovered ? (
          <>
            <span className="font-medium text-ink">
              {formatDistance(hovered.dist)} · {formatElevation(hovered.ele)}
            </span>
            <span className={gradePct !== null && gradePct >= 10 ? 'text-rust font-medium' : ''}>
              {gradePct !== null ? `${gradePct > 0 ? '+' : ''}${gradePct}%` : ''}
            </span>
          </>
        ) : (
          <>
            <span className="font-sans text-[11px] font-medium text-subtle">Elevation</span>
            <span className="text-subtle">
              {formatElevationRange(geometry.minEle, geometry.maxEle)}
            </span>
          </>
        )}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="h-24 w-full cursor-crosshair touch-none rounded-md focus-visible:outline-2 focus-visible:outline-rust"
        role="img"
        tabIndex={0}
        aria-label="Route elevation profile"
        onKeyDown={handleKeyDown}
        onBlur={clearHover}
        onPointerDown={(e) => {
          if (activePointerIdRef.current !== null) {
            return;
          }
          activePointerIdRef.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateHover(e.clientX);
        }}
        onPointerMove={(e) => {
          if (activePointerIdRef.current !== null) {
            if (e.pointerId !== activePointerIdRef.current) {
              return;
            }
            updateHover(e.clientX);
          } else if (e.pointerType === 'mouse') {
            updateHover(e.clientX);
          }
        }}
        onPointerUp={(e) => {
          if (activePointerIdRef.current === e.pointerId) {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            activePointerIdRef.current = null;
            if (e.pointerType !== 'mouse') {
              clearHover();
            }
          }
        }}
        onPointerLeave={(e) => {
          if (activePointerIdRef.current === null && e.pointerType === 'mouse') {
            clearHover();
          }
        }}
        onPointerCancel={(e) => {
          if (activePointerIdRef.current === e.pointerId) {
            clearHover();
          }
        }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#C24B28" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#C24B28" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        <line
          x1={PAD_LEFT}
          x2={CHART_WIDTH - PAD_RIGHT}
          y1={PAD_TOP}
          y2={PAD_TOP}
          stroke="#ECEEE6"
          strokeWidth="1"
        />
        <line
          x1={PAD_LEFT}
          x2={CHART_WIDTH - PAD_RIGHT}
          y1={PAD_TOP + geometry.plotH}
          y2={PAD_TOP + geometry.plotH}
          stroke="#E3E5DB"
          strokeWidth="1"
        />

        <text
          x={PAD_LEFT - 4}
          y={PAD_TOP + 3}
          textAnchor="end"
          fontSize="9.5"
          fill="#78847D"
          fontFamily="ui-monospace, monospace"
        >
          {Math.round(geometry.maxEle)}m
        </text>
        <text
          x={PAD_LEFT - 4}
          y={PAD_TOP + geometry.plotH + 3}
          textAnchor="end"
          fontSize="9.5"
          fill="#78847D"
          fontFamily="ui-monospace, monospace"
        >
          {Math.round(geometry.minEle)}m
        </text>

        <text
          x={PAD_LEFT}
          y={CHART_HEIGHT - 3}
          textAnchor="start"
          fontSize="9.5"
          fill="#78847D"
          fontFamily="ui-monospace, monospace"
        >
          0
        </text>
        <text
          x={CHART_WIDTH - PAD_RIGHT}
          y={CHART_HEIGHT - 3}
          textAnchor="end"
          fontSize="9.5"
          fill="#78847D"
          fontFamily="ui-monospace, monospace"
        >
          {formatDistance(geometry.maxDist)}
        </text>

        <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
        <path
          d={geometry.linePath}
          fill="none"
          stroke="#C24B28"
          strokeWidth="1.9"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {hoveredCoord && (
          <>
            <line
              x1={hoveredCoord.x}
              x2={hoveredCoord.x}
              y1={PAD_TOP}
              y2={PAD_TOP + geometry.plotH}
              stroke="#C24B28"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <circle
              cx={hoveredCoord.x}
              cy={hoveredCoord.y}
              r="4"
              fill="#C24B28"
              stroke="#FFFEF9"
              strokeWidth="2"
            />
          </>
        )}
      </svg>
    </div>
  );
}
