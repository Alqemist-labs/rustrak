import type { ChartMarker } from '@rustrak/ui';
import { useFormatter, useTranslations } from 'use-intl';
import type { PeriodRelease } from '@/shared/lib/period';
import { releasesOnChart } from '@/shared/lib/release-markers';

/**
 * The releases that went out over a chart's buckets (epoch milliseconds,
 * oldest first), as markers its tooltip names: "agenda-perche@8419fe06 ·
 * deployed Nov 28 at 3:31 PM". None while the releases are not known.
 */
export function useReleaseMarkers(
  buckets: readonly number[],
  releases: readonly PeriodRelease[] | undefined,
): ChartMarker[] | undefined {
  const t = useTranslations('projectPages');
  const format = useFormatter();
  if (!releases?.length) return undefined;
  return releasesOnChart(buckets, releases, Date.now()).map(
    ({ bucket, release }) => {
      const at = new Date(release.startedAt);
      return {
        x: bucket,
        label: t('releaseMarker', {
          version: release.version,
          day: format.dateTime(at, 'axisDay'),
          time: format.dateTime(at, 'clock'),
        }),
      };
    },
  );
}
