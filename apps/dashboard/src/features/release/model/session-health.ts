/** How a crash-free rate reads: healthy from 99%, worrying under 95%. */
export function healthTone(
  rate: number | null | undefined,
): 'good' | 'warning' | 'bad' | null {
  if (rate == null) return null;
  if (rate >= 0.99) return 'good';
  if (rate >= 0.95) return 'warning';
  return 'bad';
}
