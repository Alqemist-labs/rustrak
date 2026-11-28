import {
  TIMELINE_PERIODS,
  type TimelinePeriod,
} from '@/features/monitor/lib/timeline';
import type { PeriodRelease } from '@/shared/lib/period';
import { PeriodFilter } from '@/shared/ui/components/period-filter';

/**
 * The window the strips span: a day, a week or a month back to now, or
 * since the latest release went out.
 */
export function TimelinePeriodFilter({
  period,
  onChange,
  release,
}: {
  period: TimelinePeriod;
  onChange: (period: TimelinePeriod) => void;
  /** The release the window since the latest release starts at. */
  release?: PeriodRelease | null;
}) {
  return (
    <PeriodFilter
      choices={TIMELINE_PERIODS}
      period={period}
      onChange={onChange}
      release={release}
    />
  );
}
