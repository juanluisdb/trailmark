import { useMemo } from 'react';

import { projectRouteTrace } from '../lib/routeTrace';

interface RouteTraceProps {
  coords: ReadonlyArray<ReadonlyArray<number>>;
  latitude: number;
  className?: string;
}

const TRACE_W = 58;
const TRACE_H = 44;

export function RouteTrace({ coords, latitude, className }: RouteTraceProps) {
  const trace = useMemo(
    () => projectRouteTrace(coords, latitude, TRACE_W, TRACE_H, 5),
    [coords, latitude],
  );
  if (!trace) {
    return null;
  }

  const pointsAttr = trace.points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  return (
    <svg
      viewBox={`0 0 ${TRACE_W} ${TRACE_H}`}
      aria-hidden="true"
      className={className ?? 'h-11 w-[58px] shrink-0 text-[var(--color-rust)]'}
    >
      <polyline
        points={pointsAttr}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={trace.start[0]}
        cy={trace.start[1]}
        r="2.8"
        fill="currentColor"
        stroke="var(--color-paper)"
        strokeWidth="1.4"
      />
    </svg>
  );
}
