import { useQuery } from '@tanstack/react-query';
import { releaseQueries } from '@/features/release/api/queries';
import type { PeriodRelease } from '@/shared/lib/period';

/**
 * The release a window since the latest release starts at, in `environment`
 * when one is set: `null` when there is none, `undefined` while it loads or
 * when it cannot be read (the window still works; only its label is
 * generic).
 */
export function useLatestRelease(
  projectId: number,
  environment: string | undefined,
  { enabled = true }: { enabled?: boolean } = {},
): PeriodRelease | null | undefined {
  const { data } = useQuery({
    ...releaseQueries.starts(projectId, { environment, period: '24h' }),
    enabled,
    subscribed: enabled,
  });
  if (!data) return undefined;
  return data.latest
    ? { version: data.latest.version, startedAt: data.latest.started_at }
    : null;
}
