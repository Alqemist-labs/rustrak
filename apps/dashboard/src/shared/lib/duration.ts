/**
 * A span's duration as `formatSpanDuration` from `@rustrak/ui` reads it --
 * microseconds under a millisecond, milliseconds under a second, seconds to
 * two places past it -- with the numbers written the reader's way: `277,63 s`
 * in French, as every other figure on the page is.
 */
/** The only options a duration's number takes. */
export interface Digits {
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
}

export function localDuration(
  ms: number,
  number: (value: number, options: Digits) => string,
): string {
  if (ms < 1) return `${number(ms * 1000, { maximumFractionDigits: 0 })} µs`;
  if (ms < 1000)
    return `${number(ms, { maximumFractionDigits: ms < 10 ? 1 : 0, minimumFractionDigits: ms < 10 ? 1 : 0 })} ms`;
  return `${number(ms / 1000, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} s`;
}
