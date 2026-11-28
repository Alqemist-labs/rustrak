import { useQuery } from '@tanstack/react-query';
import { releaseQueries } from '@/features/release/api/queries';
import type { PeriodRelease } from '@/shared/lib/period';

/**
 * The releases that went out in a page's window, for its charts' markers:
 * none while they load, or when they cannot be read (a chart without its
 * markers is still the chart).
 */
export function useReleaseStarts(
  projectId: number,
  scope: { environment?: string; period?: string },
  { enabled = true }: { enabled?: boolean } = {},
): PeriodRelease[] | undefined {
  const { data } = useQuery({
    ...releaseQueries.starts(projectId, scope),
    enabled,
    subscribed: enabled,
  });
  return data?.releases.map((release) => ({
    version: release.version,
    startedAt: release.started_at,
  }));
}
