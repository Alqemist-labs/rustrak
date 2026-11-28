import type { EventDetailResponse, IssueResponse } from '@rustrak/client';
import { Button, CopyIcon, ResolveIcon, Tooltip } from '@rustrak/ui';
import { useTranslations } from 'use-intl';
import { formatIssueMarkdown } from '@/features/event/lib/format-issue-markdown';
import { useCopy } from '@/shared/ui/hooks/use-copy';

/**
 * Puts the issue and the event on screen on the clipboard as one Markdown
 * document, to paste into a coding agent. The text is built on click, from
 * what the page already read: nothing is fetched and nothing is kept.
 */
export function CopyForAgentButton({
  issue,
  event,
  projectId,
}: {
  issue: IssueResponse;
  event: EventDetailResponse;
  projectId: number;
}) {
  const t = useTranslations('projectPages');
  const { copied, copy } = useCopy();

  const onClick = () =>
    copy(
      formatIssueMarkdown({
        issue,
        event,
        issueUrl: `${window.location.origin}/projects/${projectId}/issues/${issue.id}`,
      }),
      t('event.copyForAgentDone'),
    );

  return (
    <Tooltip content={t('event.copyForAgentHint')}>
      <Button
        variant="secondary"
        size="sm"
        icon={copied ? ResolveIcon : CopyIcon}
        aria-label={t('event.copyForAgent')}
        onClick={onClick}
      >
        <span className="hidden @md:inline">{t('event.copyForAgent')}</span>
      </Button>
    </Tooltip>
  );
}
