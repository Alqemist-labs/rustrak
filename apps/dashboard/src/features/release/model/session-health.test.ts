import { describe, expect, it } from 'vitest';
import { healthTone } from './session-health';

describe('healthTone', () => {
  it('tiers at 99% and 95%', () => {
    expect(healthTone(0.995)).toBe('good');
    expect(healthTone(0.97)).toBe('warning');
    expect(healthTone(0.9)).toBe('bad');
    expect(healthTone(null)).toBeNull();
  });
});
