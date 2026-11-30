import type { TransactionPerformanceIssue } from '@rustrak/client';
import { Tag } from '@rustrak/ui';
import { useTranslations } from 'use-intl';
import { Link } from '@/shared/ui/components/link';
import { useDuration } from '@/shared/ui/hooks/use-duration';

/**
 * The N+1 queries found in a transaction, above its trace: what repeats,
 * how often, for how long, and the issue that tracks it. The spans
 * themselves carry the mark in the waterfall below.
 */
export function NPlusOnePanel({
  projectId,
  issues,
}: {
  projectId: number;
  issues: TransactionPerformanceIssue[];
}) {
  const t = useTranslations('performance.transaction.nPlusOne');
  const duration = useDuration();
  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border-subtle bg-surface px-5 pt-4 pb-5">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-card-title text-fg">
          {t('title', { count: issues.length })}
        </h2>
        <span className="text-fg-subtle text-meta">{t('hint')}</span>
      </header>
      <ul className="flex flex-col gap-4">
        {issues.map((issue) => (
          // One query can repeat under two parents: its spans tell them apart.
          <li
            key={issue.offender_span_ids[0]}
            className="flex min-w-0 flex-col gap-2"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta">
              <Tag tone="warning" variant="soft">
                {t('mark')}
              </Tag>
              <span className="font-mono text-fg-secondary">
                {t('repeats', { count: issue.repeats })}
              </span>
              <span className="font-mono text-fg-secondary">
                {duration(issue.duration_ms)}
              </span>
              <span className="break-all text-fg-subtle">
                {t('under', { parent: issue.parent_span })}
              </span>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border-subtle bg-surface-hover p-3 font-mono text-fg text-mono-sm">
              {issue.pattern.join('\n')}
            </pre>
            {issue.issue_id ? (
              <Link
                href={`/projects/${projectId}/issues/${issue.issue_id}`}
                className="inline-flex self-start font-medium text-fg-brand text-sm hover:underline"
              >
                {t('openIssue')}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
