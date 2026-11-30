/**
 * The N+1 query a performance issue's event describes: the evidence the
 * server stored with it (`occurrence.evidence`, from
 * `apps/server/src/digest/performance.rs`).
 */
export interface NPlusOne {
  /** The repeated query, its values replaced with `%s`. */
  query: string;
  /** Every query of the loop, in order: one for a plain N+1. */
  pattern: string[];
  /** The repeated query's op, `db.sql.active_record` say. */
  op: string;
  /** How many times the query, or the loop, ran. */
  repeats: number;
  /** Time the repeated queries took. */
  durationMs: number;
  /** The whole transaction's duration, when it had one. */
  transactionDurationMs: number | null;
  /** The span the queries ran under, `op - description`. */
  parentSpan: string;
  /** The endpoint or job it ran in. */
  transaction: string;
  /** The stored transaction, which the trace view opens. */
  transactionId: string | null;
}

const record = (value: unknown): Record<string, unknown> =>
  value != null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const number = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** The N+1 an event carries, or `null` for any other event. */
export function readNPlusOne(
  eventData: Record<string, unknown>,
): NPlusOne | null {
  const occurrence = record(eventData.occurrence);
  if (occurrence.type !== 'n_plus_one_db') return null;
  const evidence = record(occurrence.evidence);
  const query = text(evidence.query) || text(occurrence.subtitle);
  const pattern = Array.isArray(evidence.pattern)
    ? evidence.pattern.filter((q): q is string => typeof q === 'string')
    : [];
  return {
    query,
    pattern: pattern.length > 0 ? pattern : [query],
    op: text(evidence.op),
    repeats: number(evidence.repeats) ?? 0,
    durationMs: number(evidence.duration_ms) ?? 0,
    transactionDurationMs: number(evidence.transaction_duration_ms),
    parentSpan: text(evidence.parent_span),
    transaction: text(eventData.transaction),
    transactionId: text(evidence.transaction_id) || null,
  };
}

/**
 * The share of the transaction the repeats took, as a fraction, or `null`
 * without a transaction duration to compare with.
 */
export function shareOfTransaction(nPlusOne: NPlusOne): number | null {
  const total = nPlusOne.transactionDurationMs;
  if (total == null || total <= 0) return null;
  return Math.min(nPlusOne.durationMs / total, 1);
}
