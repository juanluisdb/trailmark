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
const CHART_HEIGHT = 104;
const PAD_LEFT = 36;
const PAD_RIGHT = 8;
const PAD_TOP = 10;
const PAD_BOTTOM = 20;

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
    return (
      <p className="rounded-lg bg-[#F7F7F5] px-2.5 py-2 text-[11px] text-[#71717A]">
        No elevation profile in this GPX file.
      </p>
    );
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
    <div className="select-none rounded-xl border border-[#E5E5E0] bg-white px-2 pt-2 pb-1">
      <div className="mb-1 flex h-4 items-center justify-between px-1 font-mono text-[10px] tabular-nums text-[#52525B]">
        {hovered ? (
          <>
            <span className="font-medium text-[#18181B]">
              {formatDistance(hovered.dist)} · {formatElevation(hovered.ele)}
            </span>
            <span className={gradePct !== null && gradePct >= 10 ? 'text-amber-700' : ''}>
              {gradePct !== null ? `${gradePct > 0 ? '+' : ''}${gradePct}% grade` : ''}
            </span>
          </>
        ) : (
          <>
            <span>Elevation profile</span>
            <span className="text-[#71717A]">Hover or drag to scrub</span>
          </>
        )}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="h-24 w-full cursor-crosshair touch-none rounded-md focus-visible:outline-2 focus-visible:outline-[#1F5E3B]"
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
            <stop offset="0%" stopColor="#1F5E3B" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#1F5E3B" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        <line
          x1={PAD_LEFT}
          x2={CHART_WIDTH - PAD_RIGHT}
          y1={PAD_TOP}
          y2={PAD_TOP}
          stroke="#ECECE7"
          strokeWidth="1"
        />
        <line
          x1={PAD_LEFT}
          x2={CHART_WIDTH - PAD_RIGHT}
          y1={PAD_TOP + geometry.plotH}
          y2={PAD_TOP + geometry.plotH}
          stroke="#E5E5E0"
          strokeWidth="1"
        />

        <text
          x={PAD_LEFT - 4}
          y={PAD_TOP + 3}
          textAnchor="end"
          fontSize="9"
          fill="#71717A"
          fontFamily="ui-monospace, monospace"
        >
          {Math.round(geometry.maxEle)}m
        </text>
        <text
          x={PAD_LEFT - 4}
          y={PAD_TOP + geometry.plotH + 3}
          textAnchor="end"
          fontSize="9"
          fill="#71717A"
          fontFamily="ui-monospace, monospace"
        >
          {Math.round(geometry.minEle)}m
        </text>

        <text
          x={PAD_LEFT}
          y={CHART_HEIGHT - 4}
          textAnchor="start"
          fontSize="9"
          fill="#71717A"
          fontFamily="ui-monospace, monospace"
        >
          0
        </text>
        <text
          x={CHART_WIDTH - PAD_RIGHT}
          y={CHART_HEIGHT - 4}
          textAnchor="end"
          fontSize="9"
          fill="#71717A"
          fontFamily="ui-monospace, monospace"
        >
          {formatDistance(geometry.maxDist)}
        </text>

        <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
        <path
          d={geometry.linePath}
          fill="none"
          stroke="#1F5E3B"
          strokeWidth="1.8"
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
              stroke="#1F5E3B"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <circle
              cx={hoveredCoord.x}
              cy={hoveredCoord.y}
              r="4"
              fill="#1F5E3B"
              stroke="#FFFFFF"
              strokeWidth="2"
            />
          </>
        )}
      </svg>
    </div>
  );
}
