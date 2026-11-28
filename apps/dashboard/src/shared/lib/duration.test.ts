import { describe, expect, it } from 'vitest';
import { type Digits, localDuration } from './duration';

const fr = (value: number, options: Digits) =>
  new Intl.NumberFormat('fr', options).format(value);
const en = (value: number, options: Digits) =>
  new Intl.NumberFormat('en', options).format(value);

describe('localDuration', () => {
  it('writes decimals the reader’s way', () => {
    expect(localDuration(277_630, fr)).toBe('277,63 s');
    expect(localDuration(277_630, en)).toBe('277.63 s');
    expect(localDuration(4.25, fr)).toBe('4,3 ms');
  });

  it('keeps formatSpanDuration’s units and places', () => {
    expect(localDuration(0.25, en)).toBe('250 µs');
    expect(localDuration(42.4, en)).toBe('42 ms');
    expect(localDuration(1500, en)).toBe('1.50 s');
  });
});
