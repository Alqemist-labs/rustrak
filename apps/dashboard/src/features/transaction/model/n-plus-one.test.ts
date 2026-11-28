import type { TransactionPerformanceIssue } from '@rustrak/client';
import { describe, expect, it } from 'vitest';
import type { WaterfallRow } from '@/shared/lib/waterfall';
import { markNPlusOnes } from './n-plus-one';

const row = (id: string): WaterfallRow => ({
  id,
  parentId: 'root',
  op: 'db.sql.active_record',
  description: 'SELECT 1',
  startMs: 0,
  endMs: 1,
  unfinished: false,
  selfMs: 1,
});

const issue = (
  offenders: string[],
  causes: string[] = [],
): TransactionPerformanceIssue => ({
  issue_id: null,
  issue_type: 'n_plus_one_db',
  title: 'N+1 Query',
  query: 'SELECT * FROM venues WHERE id = ?',
  op: 'db.sql.active_record',
  pattern: ['SELECT * FROM venues WHERE id = ?'],
  parent_span_id: 'root',
  parent_span: 'http.server - GET /events',
  cause_span_ids: causes,
  offender_span_ids: offenders,
  repeats: offenders.length,
  duration_ms: 60,
});

describe('markNPlusOnes', () => {
  it('marks the repeated spans and nothing else', () => {
    const rows = ['source', 'a', 'b', 'c', 'other'].map(row);
    const marked = markNPlusOnes(
      rows,
      [issue(['a', 'b', 'c'], ['source'])],
      'N+1',
    );
    expect(marked.map((r) => r.mark)).toEqual([
      undefined,
      'N+1',
      'N+1',
      'N+1',
      undefined,
    ]);
  });

  it('marks every N+1 of the transaction', () => {
    const rows = ['a', 'b', 'c', 'd'].map(row);
    const marked = markNPlusOnes(rows, [issue(['a']), issue(['d'])], 'N+1');
    expect(marked.filter((r) => r.mark).map((r) => r.id)).toEqual(['a', 'd']);
  });

  it('hands the rows back untouched without an N+1', () => {
    const rows = ['a', 'b'].map(row);
    expect(markNPlusOnes(rows, [], 'N+1')).toBe(rows);
  });
});
