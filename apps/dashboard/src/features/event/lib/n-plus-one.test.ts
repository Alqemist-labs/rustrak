import { describe, expect, it } from 'vitest';
import { readNPlusOne, shareOfTransaction } from './n-plus-one';

const occurrence = (evidence: Record<string, unknown>) => ({
  type: 'transaction',
  transaction: 'PostsController#index',
  occurrence: {
    type: 'n_plus_one_db',
    title: 'N+1 Query',
    subtitle: 'SELECT * FROM authors WHERE id = %s',
    evidence,
  },
});

describe('readNPlusOne', () => {
  it('is null for an event that is not an N+1', () => {
    expect(readNPlusOne({ type: 'error' })).toBeNull();
    expect(readNPlusOne({ occurrence: { type: 'something_else' } })).toBeNull();
    expect(readNPlusOne({ occurrence: 'n_plus_one_db' })).toBeNull();
  });

  it('reads the evidence the server stored', () => {
    expect(
      readNPlusOne(
        occurrence({
          transaction_id: '0f4c1b3e-0000-4000-8000-000000000001',
          transaction_duration_ms: 400,
          op: 'db.sql.active_record',
          query: 'SELECT * FROM authors WHERE id = %s',
          pattern: [
            'SELECT * FROM authors WHERE id = %s',
            'SELECT COUNT(*) FROM posts WHERE author_id = %s',
          ],
          parent_span: 'view.process_action - PostsController#index',
          repeats: 12,
          duration_ms: 100,
        }),
      ),
    ).toEqual({
      query: 'SELECT * FROM authors WHERE id = %s',
      pattern: [
        'SELECT * FROM authors WHERE id = %s',
        'SELECT COUNT(*) FROM posts WHERE author_id = %s',
      ],
      op: 'db.sql.active_record',
      repeats: 12,
      durationMs: 100,
      transactionDurationMs: 400,
      parentSpan: 'view.process_action - PostsController#index',
      transaction: 'PostsController#index',
      transactionId: '0f4c1b3e-0000-4000-8000-000000000001',
    });
  });

  it('falls back to the subtitle and a one-query pattern', () => {
    const read = readNPlusOne(occurrence({ repeats: 'many' }));
    expect(read?.query).toBe('SELECT * FROM authors WHERE id = %s');
    expect(read?.pattern).toEqual(['SELECT * FROM authors WHERE id = %s']);
    expect(read?.repeats).toBe(0);
    expect(read?.transactionId).toBeNull();
    expect(read?.transactionDurationMs).toBeNull();
  });
});

describe('shareOfTransaction', () => {
  it('is the fraction of the transaction the repeats took', () => {
    const read = readNPlusOne(
      occurrence({ duration_ms: 100, transaction_duration_ms: 400 }),
    );
    expect(read && shareOfTransaction(read)).toBe(0.25);
  });

  it('is null without a transaction duration, and never above one', () => {
    const none = readNPlusOne(occurrence({ duration_ms: 100 }));
    expect(none && shareOfTransaction(none)).toBeNull();
    const over = readNPlusOne(
      occurrence({ duration_ms: 500, transaction_duration_ms: 400 }),
    );
    expect(over && shareOfTransaction(over)).toBe(1);
  });
});
