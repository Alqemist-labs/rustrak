import { Panel, PanelPlaceholder } from '@rustrak/ui';
import { noop, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { useLatestRelease } from '@/features/release/ui/hooks/use-latest-release';
import { useReleaseStarts } from '@/features/release/ui/hooks/use-release-starts';
import { transactionQueries } from '@/features/transaction/api/queries';
import {
  CallsChart,
  LatencyChart,
} from '@/features/transaction/ui/components/endpoint-detail';
import {
  QueryEndpoints,
  QueryFigures,
  QuerySlowest,
} from '@/features/transaction/ui/components/query-detail';
import {
  DEFAULT_PERIOD,
  PERFORMANCE_PERIODS,
  type PerformancePeriod,
  performancePeriod,
  periodParam,
  windowHoursOf,
} from '@/shared/lib/period';
import { searchString } from '@/shared/lib/search-params';
import {
  DetailBody,
  DetailHeader,
  DetailMain,
} from '@/shared/ui/components/detail-layout';
import { PeriodFilter } from '@/shared/ui/components/period-filter';
import { QueryState } from '@/shared/ui/components/query-state';
import { usePageTrail } from '@/shared/ui/hooks/use-page-trail';

interface QuerySearch {
  period?: PerformancePeriod;
  environment?: string;
}

function queryRead(projectId: number, group: string, search: QuerySearch) {
  return transactionQueries.query(projectId, group, {
    period: search.period ?? DEFAULT_PERIOD,
    environment: search.environment,
  });
}

/**
 * One query shape, as an endpoint's page: how often it runs and what it
 * costs, how it moved, where it runs and its slowest calls. A row of the
 * Queries tab opens it, keeping the window and environment it was read in.
 */
export const Route = createFileRoute(
  '/_authenticated/projects/$id/performance/queries/$group',
)({
  validateSearch: (search: Record<string, unknown>): QuerySearch => ({
    period: performancePeriod(search.period),
    environment: searchString(search.environment),
  }),
  loaderDeps: ({ search }) => search,
  // One read, landing in every panel. Nothing suspends: each panel draws
  // its own placeholder, so the page needs no skeleton of its own.
  loader: ({ context: { queryClient }, params, deps }) => {
    void queryClient
      .query(queryRead(params.id, params.group, deps))
      .catch(noop);
  },
  component: QueryPage,
});

function QueryPage() {
  const t = useTranslations('performance.queries');
  const tDetail = useTranslations('performance.detail');
  const { id: projectId, group } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const period = search.period ?? DEFAULT_PERIOD;
  usePageTrail([{ label: t('title') }]);
  const query = useQuery(queryRead(projectId, group, search));
  const latest = useLatestRelease(projectId, search.environment);
  const releases = useReleaseStarts(projectId, {
    period,
    environment: search.environment,
  });

  return (
    <div className="flex h-full flex-col">
      <title>{t('title')}</title>
      <DetailHeader>
        <h1 className="min-w-0 break-all font-mono text-fg text-section">
          {query.data?.shape ?? '…'}
        </h1>
        <PeriodFilter
          choices={PERFORMANCE_PERIODS}
          period={period}
          release={latest}
          onChange={(next) =>
            navigate({
              search: (prev) => ({ ...prev, period: periodParam(next) }),
              replace: true,
            })
          }
        />
      </DetailHeader>
      <DetailBody>
        <DetailMain>
          <QueryState
            query={query}
            placeholder={<PanelPlaceholder height={104} />}
            title={tDetail('figures')}
          >
            {(data) => (
              <QueryFigures
                query={data}
                windowHours={
                  windowHoursOf(period, latest, Date.now()) ?? 90 * 24
                }
              />
            )}
          </QueryState>
          <Panel title={tDetail('latency')} hint={t('latencyHint')}>
            <QueryState
              query={query}
              placeholder={<PanelPlaceholder height={220} />}
              title={tDetail('latency')}
            >
              {(data) => (
                <LatencyChart points={data.series} releases={releases} />
              )}
            </QueryState>
          </Panel>
          <Panel title={t('runsTitle')} hint={t('runsHint')}>
            <QueryState
              query={query}
              placeholder={<PanelPlaceholder height={220} />}
              title={t('runsTitle')}
            >
              {(data) => (
                <CallsChart points={data.series} releases={releases} />
              )}
            </QueryState>
          </Panel>
          <Panel flush title={t('endpointsTitle')} hint={t('endpointsHint')}>
            <QueryState
              query={query}
              placeholder={<PanelPlaceholder height={160} />}
              title={t('endpointsTitle')}
            >
              {(data) => (
                <QueryEndpoints
                  projectId={projectId}
                  query={data}
                  scope={{
                    period: search.period,
                    environment: search.environment,
                  }}
                />
              )}
            </QueryState>
          </Panel>
          <Panel flush title={tDetail('slowest')} hint={t('slowestHint')}>
            <QueryState
              query={query}
              placeholder={<PanelPlaceholder height={240} />}
              title={tDetail('slowest')}
            >
              {(data) => <QuerySlowest projectId={projectId} query={data} />}
            </QueryState>
          </Panel>
        </DetailMain>
      </DetailBody>
    </div>
  );
}
