import type { PerformanceOverview } from '@rustrak/client';
import {
  Button,
  Panel,
  PanelPlaceholder,
  SegmentedControl,
  SegmentedItem,
} from '@rustrak/ui';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { projectQueries } from '@/features/project/api/queries';
import { useLatestRelease } from '@/features/release/ui/hooks/use-latest-release';
import { useReleaseStarts } from '@/features/release/ui/hooks/use-release-starts';
import {
  TRANSACTION_KINDS,
  type TransactionKind,
} from '@/features/transaction/model/performance';
import {
  CallsChart,
  LatencyChart,
} from '@/features/transaction/ui/components/endpoint-detail';
import {
  OverviewFigures,
  TimeBreakdownChart,
  TopEndpoints,
  TopQueries,
} from '@/features/transaction/ui/components/performance-overview';
import {
  DEFAULT_PERIOD,
  isReleasePeriod,
  PERFORMANCE_PERIODS,
} from '@/shared/lib/period';
import {
  EnvironmentSegment,
  PeriodSegment,
} from '@/shared/ui/components/period-filter';
import { QueryState } from '@/shared/ui/components/query-state';
import { ScopeBar } from '@/shared/ui/components/scope-bar';
import type { PerformanceSearch, performanceReads } from './reads';

type Reads = ReturnType<typeof performanceReads>;

/**
 * Requests, jobs or both, as AppSignal splits its namespaces: a toggle in
 * sight, since a job's minutes and a page's milliseconds make one p95 that
 * describes neither.
 */
export function KindToggle({
  kind,
  onChange,
}: {
  kind?: TransactionKind;
  onChange: (kind: TransactionKind | undefined) => void;
}) {
  const t = useTranslations('performance.overview.kinds');
  return (
    <SegmentedControl
      aria-label={t('label')}
      value={kind ?? 'all'}
      onValueChange={(value) =>
        onChange(value === 'all' ? undefined : (value as TransactionKind))
      }
    >
      <SegmentedItem value="all">{t('all')}</SegmentedItem>
      {TRANSACTION_KINDS.map((value) => (
        <SegmentedItem key={value} value={value}>
          {t(value)}
        </SegmentedItem>
      ))}
    </SegmentedControl>
  );
}

/**
 * The overview's scope: requests or jobs, the environment and the window,
 * which every panel below reads.
 */
export function OverviewScopeBar({
  projectId,
  search,
  environment,
  held = false,
  onChange,
}: {
  projectId: number;
  search: PerformanceSearch;
  environment?: string;
  /** In the skeleton: its choices are not asked for. */
  held?: boolean;
  onChange: (change: {
    kind?: TransactionKind;
    environment?: string;
    period?: PerformanceSearch['period'];
    which: 'kind' | 'environment' | 'period';
  }) => void;
}) {
  const environments =
    useQuery({
      ...projectQueries.environments(projectId),
      enabled: !held,
      subscribed: !held,
    }).data ?? [];
  const latest = useLatestRelease(projectId, environment, { enabled: !held });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <KindToggle
        kind={search.kind}
        onChange={(kind) => onChange({ kind, which: 'kind' })}
      />
      <ScopeBar>
        <EnvironmentSegment
          environments={environments}
          environment={environment}
          onChange={(value) =>
            onChange({ environment: value, which: 'environment' })
          }
        />
        <PeriodSegment
          choices={PERFORMANCE_PERIODS}
          period={search.period ?? DEFAULT_PERIOD}
          release={latest}
          onChange={(value) => onChange({ period: value, which: 'period' })}
        />
      </ScopeBar>
    </div>
  );
}

/**
 * The overview's panels below its figures, each landing with its own read:
 * the span reads behind the breakdown and the queries are the slow ones, and
 * hold up nothing.
 */
export function OverviewTab({
  projectId,
  reads,
  overview,
  scopeBar,
  onAllQueries,
  loading = false,
}: {
  projectId: number;
  reads: Reads;
  /** Absent while it loads: the figures and the trend are placeholders. */
  overview?: PerformanceOverview;
  scopeBar: ReactNode;
  /** Opens the queries tab, keeping the scope. */
  onAllQueries: () => void;
  /** Another scope is on its way: the panels stay, dimmed. */
  loading?: boolean;
}) {
  const t = useTranslations('performance.overview');
  const tDetail = useTranslations('performance.detail');
  const held = !overview;
  const breakdown = useQuery({
    ...reads.breakdown,
    enabled: !held,
    subscribed: !held,
  });
  const topWeb = useQuery({
    ...reads.topWeb,
    enabled: !held,
    subscribed: !held,
  });
  const topJobs = useQuery({
    ...reads.topJobs,
    enabled: !held,
    subscribed: !held,
  });
  const topQueries = useQuery({
    ...reads.topQueries,
    enabled: !held,
    subscribed: !held,
  });
  const scope = {
    period: reads.scope.period,
    environment: reads.scope.environment,
  };
  // The releases of the window, a thin line each on the charts.
  const releases = useReleaseStarts(projectId, scope, { enabled: !held });

  return (
    <div
      className={`grid gap-4 transition-opacity ${loading ? 'opacity-60' : ''}`}
    >
      {scopeBar}
      {overview ? (
        <OverviewFigures
          overview={overview}
          sinceRelease={isReleasePeriod(reads.scope.period)}
        />
      ) : (
        <PanelPlaceholder height={92} />
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={t('responseTime')} hint={tDetail('latencyHint')}>
          {overview ? (
            <LatencyChart points={overview.points} releases={releases} />
          ) : (
            <PanelPlaceholder height={220} />
          )}
        </Panel>
        <Panel title={t('throughputChart')} hint={tDetail('callsHint')}>
          {overview ? (
            <CallsChart points={overview.points} releases={releases} />
          ) : (
            <PanelPlaceholder height={220} />
          )}
        </Panel>
      </div>
      <Panel
        title={t('breakdown')}
        hint={
          breakdown.data && breakdown.data.sampled < breakdown.data.count
            ? t('breakdownSampled', {
                sampled: breakdown.data.sampled,
                count: breakdown.data.count,
              })
            : t('breakdownHint')
        }
      >
        <QueryState
          query={breakdown}
          placeholder={<PanelPlaceholder height={272} />}
          title={t('breakdown')}
        >
          {(data) => (
            <TimeBreakdownChart breakdown={data} releases={releases} />
          )}
        </QueryState>
      </Panel>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel flush title={t('topWeb')} hint={t('topHint')}>
          <QueryState
            query={topWeb}
            placeholder={<PanelPlaceholder height={200} />}
            title={t('topWeb')}
          >
            {(page) => (
              <TopEndpoints
                projectId={projectId}
                rows={page.items}
                scope={scope}
                empty={t('noWeb')}
              />
            )}
          </QueryState>
        </Panel>
        <Panel flush title={t('topJobs')} hint={t('topHint')}>
          <QueryState
            query={topJobs}
            placeholder={<PanelPlaceholder height={200} />}
            title={t('topJobs')}
          >
            {(page) => (
              <TopEndpoints
                projectId={projectId}
                rows={page.items}
                scope={scope}
                empty={t('noJobs')}
              />
            )}
          </QueryState>
        </Panel>
      </div>
      <Panel
        flush
        title={t('topQueries')}
        hint={t('topQueriesHint')}
        actions={
          <Button variant="ghost" size="sm" onClick={onAllQueries}>
            {t('allQueries')}
          </Button>
        }
      >
        <QueryState
          query={topQueries}
          placeholder={<PanelPlaceholder height={200} />}
          title={t('topQueries')}
        >
          {(page) => (
            <TopQueries projectId={projectId} rows={page.items} scope={scope} />
          )}
        </QueryState>
      </Panel>
    </div>
  );
}
