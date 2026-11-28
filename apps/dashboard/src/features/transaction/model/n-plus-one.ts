import type { TransactionPerformanceIssue } from '@rustrak/client';
import type { WaterfallRow } from '@/shared/lib/waterfall';

/** A waterfall row, with the finding drawn on it when there is one. */
export type MarkedRow = WaterfallRow & { mark?: string };

/**
 * The rows with the spans an N+1 repeats marked `label`. Only the repeats:
 * the query that loaded the records and the parent stay as they were, so
 * the marks are the loop and nothing else.
 */
export function markNPlusOnes(
  rows: WaterfallRow[],
  issues: TransactionPerformanceIssue[],
  label: string,
): MarkedRow[] {
  const repeated = new Set(issues.flatMap((issue) => issue.offender_span_ids));
  if (repeated.size === 0) return rows;
  return rows.map((row) =>
    repeated.has(row.id) ? { ...row, mark: label } : row,
  );
}
