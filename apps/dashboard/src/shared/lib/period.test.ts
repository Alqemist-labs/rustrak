import { describe, expect, it } from 'vitest';
import {
  apiPeriod,
  metricsPeriod,
  overviewInterval,
  performancePeriod,
  periodHours,
  periodParam,
  releasePeriodBlocked,
  windowHoursOf,
} from './period';

describe('period', () => {
  it('reads hours and days', () => {
    expect(periodHours('24h')).toBe(24);
    expect(periodHours('7d')).toBe(168);
  });

  it('sends all time as no period and leaves the default out of the URL', () => {
    expect(apiPeriod('all')).toBeUndefined();
    expect(apiPeriod('7d')).toBe('7d');
    expect(periodParam('14d')).toBeUndefined();
    expect(periodParam('all')).toBe('all');
  });
});

describe('performancePeriod', () => {
  it('reads the windows the performance pages offer', () => {
    expect(performancePeriod('24h')).toBe('24h');
    expect(performancePeriod('90d')).toBe('90d');
  });

  it('reads the window since the latest release', () => {
    expect(performancePeriod('release')).toBe('release');
  });

  it('reads all time, from an older address or saved view, as the widest', () => {
    expect(performancePeriod('all')).toBe('90d');
  });

  it('leaves anything else to the default', () => {
    expect(performancePeriod(undefined)).toBeUndefined();
    expect(performancePeriod('365d')).toBeUndefined();
  });
});

describe('the window since the latest release', () => {
  const now = Date.parse('2026-11-28T15:41:00Z');
  const release = {
    version: 'backend@2.4.1',
    startedAt: '2026-11-28T15:31:00Z',
  };

  it('goes to the API as it is and lets the server fit the buckets', () => {
    expect(apiPeriod('release')).toBe('release');
    expect(overviewInterval('release')).toBeUndefined();
    expect(overviewInterval('7d')).toBe(3);
  });

  it('lasts from the release to now', () => {
    expect(windowHoursOf('release', release, now)).toBeCloseTo(10 / 60);
    expect(windowHoursOf('7d', undefined, now)).toBe(168);
    expect(windowHoursOf('all', undefined, now)).toBeUndefined();
    // With no release the server reads 90 days.
    expect(windowHoursOf('release', null, now)).toBe(90 * 24);
    expect(windowHoursOf('release', undefined, now)).toBeUndefined();
  });

  it('cannot start with no release, or one older than 90 days', () => {
    expect(releasePeriodBlocked(release, now)).toBeNull();
    expect(releasePeriodBlocked(undefined, now)).toBeNull();
    expect(releasePeriodBlocked(null, now)).toBe('none');
    expect(
      releasePeriodBlocked(
        { ...release, startedAt: '2026-08-01T00:00:00Z' },
        now,
      ),
    ).toBe('tooOld');
  });
});

describe('metricsPeriod', () => {
  it('adds the last hour and the last six to the performance windows', () => {
    expect(metricsPeriod('1h')).toBe('1h');
    expect(metricsPeriod('6h')).toBe('6h');
    expect(metricsPeriod('90d')).toBe('90d');
    expect(metricsPeriod('all')).toBe('90d');
    expect(metricsPeriod('2h')).toBeUndefined();
    expect(metricsPeriod('release')).toBeUndefined();
  });
});
