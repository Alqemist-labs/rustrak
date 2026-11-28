import type { EventDetailResponse, IssueResponse } from '@rustrak/client';
import { AgentsIcon, type MenuAction } from '@rustrak/ui';
import { useTranslations } from 'use-intl';
import { formatIssueMarkdown } from '@/features/event/lib/format-issue-markdown';
import { useCopy } from '@/shared/ui/hooks/use-copy';

/**
 * The ⋯ row that puts the issue and the event on screen on the clipboard as
 * one Markdown document, to paste into a coding agent. The text is built on
 * select, from what the page already read: nothing is fetched or kept.
 */
export function useCopyForAgent({
  issue,
  event,
  projectId,
}: {
  issue: IssueResponse;
  event: EventDetailResponse;
  projectId: number;
}): MenuAction {
  const t = useTranslations('projectPages');
  const { copy } = useCopy();

  return {
    id: 'copy-for-agent',
    label: t('event.copyForAgent'),
    icon: AgentsIcon,
    onSelect: () =>
      copy(
        formatIssueMarkdown({
          issue,
          event,
          issueUrl: `${window.location.origin}/projects/${projectId}/issues/${issue.id}`,
        }),
        t('event.copyForAgentDone'),
      ),
  };
}
