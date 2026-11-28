import { useFormatter } from 'use-intl';
import { localDuration } from '@/shared/lib/duration';

/** {@link localDuration} in the reader's language. */
export function useDuration(): (ms: number) => string {
  const format = useFormatter();
  return (ms) =>
    localDuration(ms, (value, options) => format.number(value, options));
}
