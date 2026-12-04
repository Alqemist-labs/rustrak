/**
 * The time windows the project pages (overview, issues' releases, logs,
 * performance) are read through, so a window picked on one means the same on
 * the others. Agents and cron timelines keep their own lists on purpose.
 */
const FIXED_PERIODS = ['24h', '7d', '14d', '30d'] as const;

/**
 * Since the latest release went out, to the second: the server finds the
 * release (in the page's environment) and starts the window there.
 */
export const RELEASE_PERIOD = 'release';
type ReleasePeriod = typeof RELEASE_PERIOD;

const OVERVIEW_PERIODS = [...FIXED_PERIODS, RELEASE_PERIOD] as const;

export type OverviewPeriod = (typeof OVERVIEW_PERIODS)[number];

/** What `?period=` can hold. Absent is the default window, not all time. */
export const PERIOD_CHOICES = [...OVERVIEW_PERIODS, 'all'] as const;
export type PeriodChoice = (typeof PERIOD_CHOICES)[number];

/**
 * The windows a plugin's page offers: a plugin reads the window itself, in
 * hours or days, and knows nothing of releases.
 */
export const PLUGIN_PERIOD_CHOICES = [...FIXED_PERIODS, 'all'] as const;

/** The window a page opens on: two weeks, as Sentry's releases do. */
export const DEFAULT_PERIOD = '14d' satisfies OverviewPeriod;

/**
 * The windows of the performance pages. Their widest is 90 days, not all
 * time: the server reads `transactions` and `spans` over 90 days at most, as
 * Sentry does, so an "all time" there would name something it does not show.
 */
export const PERFORMANCE_PERIODS = [
  ...FIXED_PERIODS,
  '90d',
  RELEASE_PERIOD,
] as const;
export type PerformancePeriod = (typeof PERFORMANCE_PERIODS)[number];

/**
 * `?period=` as a performance page reads it. `all`, from an address or a
 * saved view made when the pages offered it, is the widest window.
 */
export function performancePeriod(
  value: unknown,
): PerformancePeriod | undefined {
  if (value === 'all') return '90d';
  return PERFORMANCE_PERIODS.find((period) => period === value);
}

/**
 * The windows of the metrics page: the performance ones but the release,
 * which the metrics API does not read, and the last hour and six, which the
 * server reads in minutes, so a spike that just happened can be seen.
 */
export const METRICS_PERIODS = ['1h', '6h', ...FIXED_PERIODS, '90d'] as const;
export type MetricsPeriod = (typeof METRICS_PERIODS)[number];

/** `?period=` as the metrics page reads it. */
export function metricsPeriod(value: unknown): MetricsPeriod | undefined {
  if (value === 'all') return '90d';
  return METRICS_PERIODS.find((period) => period === value);
}

/** The `period` the API takes: all time is no period at all. */
export function apiPeriod(choice: PeriodChoice): OverviewPeriod | undefined {
  return choice === 'all' ? undefined : choice;
}

/** `?period=` for a chosen window: the default is left out of the address. */
export function periodParam<P extends string>(choice: P): P | undefined {
  return choice === DEFAULT_PERIOD ? undefined : choice;
}

/** The release a window since the latest release starts at. */
export interface PeriodRelease {
  version: string;
  /** When it went out: its release date, else when it was first seen. */
  startedAt: string;
}

/** The longest window the server reads: older releases cannot start one. */
const MAX_WINDOW_MS = 90 * 24 * 3_600_000;

/**
 * Why the window since the latest release cannot be picked, if it cannot:
 * there is none yet, or it is older than the longest window. `undefined`
 * (not known yet, or not readable) leaves it to pick.
 */
export function releasePeriodBlocked(
  release: PeriodRelease | null | undefined,
  now: number,
): 'none' | 'tooOld' | null {
  if (release === null) return 'none';
  if (release && now - Date.parse(release.startedAt) > MAX_WINDOW_MS)
    return 'tooOld';
  return null;
}

/**
 * A window's length in hours, for rates: fixed windows by their name, the
 * window since a release from its start to `now`. `undefined` for all time,
 * or a release not known yet.
 */
export function windowHoursOf(
  period: string,
  release: PeriodRelease | null | undefined,
  now: number,
): number | undefined {
  if (period === RELEASE_PERIOD) {
    if (!release) return release === null ? 90 * 24 : undefined;
    const ms = Math.min(now - Date.parse(release.startedAt), MAX_WINDOW_MS);
    return Math.max(ms, 1000) / 3_600_000;
  }
  const match = /^(\d+)([hd])$/.exec(period);
  if (!match) return undefined;
  return Number(match[1]) * (match[2] === 'd' ? 24 : 1);
}

/** Whether a window is since the latest release rather than fixed. */
export function isReleasePeriod(
  period: string | undefined,
): period is ReleasePeriod {
  return period === RELEASE_PERIOD;
}

/** A window's length in hours: `24h` is 24, `7d` is 168. */
export function periodHours(period: `${number}${'h' | 'd'}`): number {
  const value = Number.parseInt(period, 10);
  return period.endsWith('d') ? value * 24 : value;
}

/**
 * Bucket width, in hours, for a window's charts.
 *
 * A 30-day window in hourly buckets is 720 bars in a tile a few hundred pixels
 * wide, which renders as noise. Widening the bucket with the window keeps the
 * bar count at 24 to 60 for every fixed period. All time (`undefined`) takes
 * the widest; the charts also cap how many bars they draw. Since a release
 * the server fits the buckets to the window, which can be minutes or weeks
 * long: no interval is sent.
 */
export function overviewInterval(period?: OverviewPeriod): number | undefined {
  switch (period) {
    case RELEASE_PERIOD:
      return undefined;
    case '24h':
      return 1;
    case '7d':
      return 3;
    case '14d':
      return 6;
    case '30d':
      return 12;
    default:
      return 24;
  }
}
