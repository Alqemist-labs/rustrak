import { createElement } from 'react';
// See TimeSeriesChart: recharts is the only thing that pulls this in.
// react-doctor-disable-next-line react-doctor/prefer-dynamic-import
import { ReferenceLine } from 'recharts';
import type { ChartMarker } from './chart-series';

/**
 * The marker lines: 1 px, dashed, in the strong border's ink, so they say
 * "something changed here" without competing with the data. No label on
 * the line -- the tooltip names it -- and `discard` keeps a marker outside
 * the data from stretching the axis. One line per bucket, however many
 * releases it holds.
 */
export function markerLines(markers: ChartMarker[] | undefined) {
  const seen = new Set<string | number>();
  return (markers ?? [])
    .filter((marker) => !seen.has(marker.x) && seen.add(marker.x))
    .map((marker) =>
      createElement(ReferenceLine, {
        key: String(marker.x),
        x: marker.x,
        stroke: 'var(--border-strong)',
        strokeWidth: 1,
        strokeDasharray: '2 3',
        ifOverflow: 'discard',
      }),
    );
}
