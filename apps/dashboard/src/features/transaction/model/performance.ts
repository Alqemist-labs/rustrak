/**
 * The project-wide side of performance: the overview's figures and where
 * the time goes, and the database statements grouped by shape.
 */
import type {
  PerformanceFigures,
  PerformanceOverview,
  TimeBreakdownPoint,
  TimeByCategory,
} from '@rustrak/client';

/** The tabs of the performance page, the overview first. */
export const PERFORMANCE_VIEWS = ['overview', 'endpoints', 'queries'] as const;
export type PerformanceView = (typeof PERFORMANCE_VIEWS)[number];

/** Requests or jobs, by the transaction's op; both when absent. */
export const TRANSACTION_KINDS = ['web', 'background'] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

/** What the time breakdown splits time into, in the order it stacks. */
export const TIME_CATEGORIES = [
  'database_ms',
  'http_ms',
  'cache_ms',
  'view_ms',
  'other_ms',
] as const satisfies readonly (keyof TimeByCategory)[];
export type TimeCategory = (typeof TIME_CATEGORIES)[number];

/** A figure now and in the window of the same length before. */
export interface FigurePair {
  current: number;
  /** None when there is no window before to compare with. */
  previous: number | null;
}

/** A window's failed share of its transactions; 0 for none. */
export function failureRate(figures: PerformanceFigures): number {
  return figures.count > 0 ? figures.failures / figures.count : 0;
}

/** The overview's four headline figures, each with its previous value. */
export function headline(overview: PerformanceOverview): {
  throughput: FigurePair;
  p50: FigurePair;
  p95: FigurePair;
  failureRate: FigurePair;
} {
  const { current, previous } = overview;
  // A previous window with nothing in it has no percentile to compare with.
  const before = (value: (f: PerformanceFigures) => number) =>
    previous && previous.count > 0 ? value(previous) : null;
  return {
    throughput: {
      current: current.per_minute,
      previous: previous ? previous.per_minute : null,
    },
    p50: { current: current.p50_ms, previous: before((f) => f.p50_ms) },
    p95: { current: current.p95_ms, previous: before((f) => f.p95_ms) },
    failureRate: {
      current: failureRate(current),
      previous: before(failureRate),
    },
  };
}

/**
 * The breakdown as the chart draws it: per bucket, the average transaction's
 * time in each category, so the stack's height is the mean response time. A
 * bucket with no transaction is a gap, not a zero.
 */
export function breakdownSeries(
  points: readonly TimeBreakdownPoint[],
): ({ t: number } & Record<TimeCategory, number | null>)[] {
  return points.map((point) => {
    const row = { t: Date.parse(point.bucket) } as { t: number } & Record<
      TimeCategory,
      number | null
    >;
    for (const category of TIME_CATEGORIES) {
      row[category] =
        point.count > 0 ? point.time[category] / point.count : null;
    }
    return row;
  });
}

/** Each category's share, 0 to 1, of the window's time. */
export function categoryShares(
  time: TimeByCategory,
): Record<TimeCategory, number> {
  const total = TIME_CATEGORIES.reduce((sum, c) => sum + time[c], 0);
  const shares = {} as Record<TimeCategory, number>;
  for (const category of TIME_CATEGORIES) {
    shares[category] = total > 0 ? time[category] / total : 0;
  }
  return shares;
}

/** One statement's page, keeping the window and environment it was read in. */
export function queryHref(
  projectId: number,
  queryId: string,
  scope: { period?: string; environment?: string } = {},
): string {
  const params = new URLSearchParams();
  if (scope.period) params.set('period', scope.period);
  if (scope.environment) params.set('environment', scope.environment);
  const search = params.size > 0 ? `?${params}` : '';
  return `/projects/${projectId}/performance/queries/${queryId}${search}`;
}
