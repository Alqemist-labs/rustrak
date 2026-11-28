import { FactList } from '@rustrak/ui';
import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'use-intl';
import {
  type NPlusOne,
  shareOfTransaction,
} from '@/features/event/lib/n-plus-one';
import { Link } from '@/shared/ui/components/link';
import { useDuration } from '@/shared/ui/hooks/use-duration';

/**
 * The query an N+1 repeats, how often and for how long, and the trace it
 * was found in: the body of a performance issue's event.
 */
export function NPlusOneSection({
  nPlusOne,
  traceHref,
}: {
  nPlusOne: NPlusOne;
  /** The transaction's trace, when it is still stored. */
  traceHref: string | null;
}) {
  const t = useTranslations('projectPages.event.nPlusOne');
  const format = useFormatter();
  const duration = useDuration();
  const share = shareOfTransaction(nPlusOne);
  const loop = nPlusOne.pattern.length > 1;

  const facts: [string, ReactNode][] = [
    [loop ? t('loopRuns') : t('runs'), t('times', { count: nPlusOne.repeats })],
    [
      t('time'),
      share == null
        ? duration(nPlusOne.durationMs)
        : t('timeShare', {
            duration: duration(nPlusOne.durationMs),
            share: format.number(share, { style: 'percent' }),
          }),
    ],
    [t('transaction'), nPlusOne.transaction],
    [t('parent'), nPlusOne.parentSpan],
    [t('op'), nPlusOne.op],
  ];

  return (
    <div className="space-y-4">
      <p className="text-fg-secondary text-sm">
        {loop ? t('loopSummary') : t('summary')}
      </p>
      <div className="space-y-2">
        {nPlusOne.pattern.map((query, index) => (
          <pre
            // A loop may repeat one query at two places of its pattern.
            key={`${index}:${query}`}
            className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border-subtle bg-surface-hover p-3 font-mono text-fg text-mono-sm"
          >
            {query}
          </pre>
        ))}
      </div>
      <FactList
        facts={facts.filter(([, value]) => value)}
        className="gap-y-1.5"
        valueClassName="break-all font-mono text-fg-secondary text-mono-sm"
      />
      {traceHref && (
        <Link
          href={traceHref}
          className="inline-flex font-medium text-fg-brand text-sm hover:underline"
        >
          {t('viewTrace')}
        </Link>
      )}
    </div>
  );
}
