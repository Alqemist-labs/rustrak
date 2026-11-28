/**
 * Relative change from `previous` to `current`.
 *
 * Returns `null` when there is nothing to compare against: no previous window
 * at all (an all-time request), or a previous window of zero, where any
 * increase is an undefined percentage rather than "+100%".
 */
export function percentChange(
  current: number,
  previous: number | null,
): number | null {
  if (previous === null || previous === 0) {
    return null;
  }
  return (current - previous) / previous;
}

/** Whether a series' buckets are a day or wider, read from its first two. */
export function isDaily(buckets: readonly { bucket: string }[]): boolean {
  const [first, second] = buckets;
  return first && second
    ? Date.parse(second.bucket) - Date.parse(first.bucket) >= 86_400_000
    : false;
}

/** Writes a number to at most so many places, in the reader's language. */
export type PlacesFormat = (
  value: number,
  maximumFractionDigits: number,
) => string;

/** English digits, for a caller with no reader: Storybook, a test. */
const plainPlaces: PlacesFormat = (value, places) =>
  String(Number(value.toFixed(places)));

/**
 * A duration on a chart axis: whole milliseconds, or seconds to one place,
 * its number written by `number` (`1,3 s` in French).
 */
export function axisDuration(
  ms: number,
  number: PlacesFormat = plainPlaces,
): string {
  if (ms < 1000) return `${number(Math.round(ms), 0)} ms`;
  return `${number(ms / 1000, 1)} s`;
}

/** Where a series' buckets start, in epoch milliseconds: its x values. */
export function bucketStarts(buckets: readonly { bucket: string }[]): number[] {
  return buckets.map((point) => Date.parse(point.bucket));
}
