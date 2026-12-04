import { EnvironmentIcon, TimeIcon } from '@rustrak/ui';
import { useFormatter, useTranslations } from 'use-intl';
import {
  type MetricsPeriod,
  PERIOD_CHOICES,
  type PerformancePeriod,
  type PeriodChoice,
  type PeriodRelease,
  RELEASE_PERIOD,
  releasePeriodBlocked,
} from '@/shared/lib/period';
import { splitVersion } from '@/shared/lib/release-version';
import { scopeActions } from '@/shared/lib/scope-actions';
import { ScopeBar, ScopeSegment } from '@/shared/ui/components/scope-bar';

type AnyPeriod = PeriodChoice | PerformancePeriod | MetricsPeriod;

interface PeriodProps<P extends AnyPeriod> {
  period: P;
  onChange: (period: P) => void;
  /** The windows on offer; the project pages' own by default. */
  choices?: readonly P[];
  /**
   * The release the window since the latest release starts at: `null` when
   * there is none, `undefined` while unknown. It names the choice, and turns
   * it off when there is no release to start from.
   */
  release?: PeriodRelease | null;
}

/** The window alone, beside the list's query bar. */
export function PeriodFilter<P extends AnyPeriod = PeriodChoice>(
  props: PeriodProps<P>,
) {
  return (
    <ScopeBar>
      <PeriodSegment {...props} />
    </ScopeBar>
  );
}

export function PeriodSegment<P extends AnyPeriod = PeriodChoice>({
  period,
  onChange,
  choices = PERIOD_CHOICES as readonly AnyPeriod[] as readonly P[],
  release,
}: PeriodProps<P>) {
  const t = useTranslations('projectPages.overview');
  const format = useFormatter();
  // Read at render: a release crosses 90 days while the page is open only
  // in theory, and the next render says so.
  const blocked = releasePeriodBlocked(release, Date.now());
  const deployed = release
    ? t('periods.releaseDeployed', {
        day: format.dateTime(new Date(release.startedAt), 'axisDay'),
        time: format.dateTime(new Date(release.startedAt), 'clock'),
      })
    : undefined;
  const sinceRelease = release
    ? t('periods.releaseOf', { version: release.version })
    : t('periods.release');

  // The short form: the menu spells it out. Since a release, the button
  // names the version without its package (`web@2.14.0` reads `2.14.0`),
  // the part that changes from one deploy to the next. With none to start
  // from, the server reads the widest window, and the label says so.
  const label =
    period === 'all'
      ? t('periods.allShort')
      : period === RELEASE_PERIOD
        ? blocked === 'none'
          ? t('periods.releaseFallback')
          : release
            ? t('periods.releaseOf', {
                version: splitVersion(release.version).version,
              })
            : sinceRelease
        : period;

  return (
    <ScopeSegment
      icon={TimeIcon}
      // A long version can still be cut short in the button: the whole
      // name, and when it went out, on hover.
      label={
        <span title={deployed ? `${sinceRelease} · ${deployed}` : undefined}>
          {label}
        </span>
      }
      mono={period === RELEASE_PERIOD && !!release}
      actions={choices.map((value) =>
        value === RELEASE_PERIOD
          ? {
              id: value,
              label: sinceRelease,
              selected: value === period,
              // Apart from the windows of so many days: it moves with each
              // deploy.
              separated: true,
              disabled: blocked !== null,
              disabledReason: blocked
                ? t(
                    blocked === 'none'
                      ? 'periods.releaseNone'
                      : 'periods.releaseTooOld',
                  )
                : undefined,
              hint: deployed,
              onSelect: () => onChange(value),
            }
          : {
              id: value,
              label: t(`periods.${value as Exclude<AnyPeriod, 'release'>}`),
              selected: value === period,
              // All time stands apart: it is the one with nothing to compare to.
              separated: value === 'all',
              onSelect: () => onChange(value),
            },
      )}
    />
  );
}

/** One environment or all; no choices while they load or when they fail. */
export function EnvironmentSegment({
  environments,
  environment,
  onChange,
}: {
  environments: string[];
  environment?: string;
  onChange: (environment: string | undefined) => void;
}) {
  const t = useTranslations('projectPages.overview');
  return (
    <ScopeSegment
      icon={EnvironmentIcon}
      label={environment ?? t('environment')}
      active={environment !== undefined}
      actions={scopeActions(
        environments,
        environment,
        t('allEnvironments'),
        t('noEnvironments'),
        onChange,
      )}
    />
  );
}
