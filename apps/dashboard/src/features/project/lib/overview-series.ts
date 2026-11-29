/**
 * The current window's series, each bucket paired with the total of the
 * bucket exactly one window before it, read from a series that starts one
 * window earlier: fetched over twice the window, or, since a release, the
 * window before the deploy on its own.
 *
 * The current values come from their own request, not from the doubled
 * one: the window starts mid-bucket, and the doubled series' bucket of that
 * hour holds the whole hour, events the current window leaves out. The
 * earlier series is zero-filled from `now - 2P`, so the bucket a period
 * before the current window's `i`-th is its `i`-th. A window that is not a
 * whole number of buckets can leave it one bucket short: that bucket has
 * nothing to compare with, rather than a zero.
 */
export function withPreviousPeriod<T extends { total: number }>(
  current: T[],
  earlier: { total: number }[],
): (T & { previous: number | undefined })[] {
  return current.map((point, index) => ({
    ...point,
    previous: earlier[index]?.total,
  }));
}
