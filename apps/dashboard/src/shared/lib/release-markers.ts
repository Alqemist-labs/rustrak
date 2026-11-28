import type { PeriodRelease } from '@/shared/lib/period';

/** A release on a chart: the bucket it went out in. */
export interface ReleaseOnChart {
  /** The start of its bucket, in epoch milliseconds: the chart's `x`. */
  bucket: number;
  release: PeriodRelease;
}

/**
 * Where each release falls on a chart of `buckets` (their starts, in epoch
 * milliseconds, oldest first): the last bucket that starts at or before it
 * went out. A release before the first bucket or after the end of the last
 * is not on the chart. The last bucket ends where the next would start, or
 * at `now` when there is only one.
 */
export function releasesOnChart(
  buckets: readonly number[],
  releases: readonly PeriodRelease[],
  now: number,
): ReleaseOnChart[] {
  if (buckets.length === 0) return [];
  const first = buckets[0];
  const last = buckets[buckets.length - 1];
  const end =
    buckets.length > 1 ? last + (buckets[1] - buckets[0]) : Math.max(now, last);
  const out: ReleaseOnChart[] = [];
  for (const release of releases) {
    const at = Date.parse(release.startedAt);
    if (Number.isNaN(at) || at < first || at >= end) continue;
    const bucket = buckets.findLast((start) => start <= at) ?? first;
    out.push({ bucket, release });
  }
  return out.sort((a, b) => a.bucket - b.bucket);
}
