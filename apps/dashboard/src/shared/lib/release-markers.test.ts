import { describe, expect, it } from 'vitest';
import { releasesOnChart } from './release-markers';

const HOUR = 3_600_000;
const start = Date.parse('2026-11-28T10:00:00Z');
const buckets = [0, 1, 2, 3].map((i) => start + i * HOUR);
const now = start + 3.5 * HOUR;

function release(version: string, at: string) {
  return { version, startedAt: at };
}

describe('releasesOnChart', () => {
  it('puts a release on the bucket it went out in', () => {
    const on = releasesOnChart(
      buckets,
      [
        release('agenda-perche@8419fe06', '2026-11-28T12:31:00Z'),
        release('agenda-perche@2b7c1d90', '2026-11-28T10:00:00Z'),
      ],
      now,
    );
    expect(on.map((r) => [r.bucket, r.release.version])).toEqual([
      [start, 'agenda-perche@2b7c1d90'],
      [start + 2 * HOUR, 'agenda-perche@8419fe06'],
    ]);
  });

  it('leaves out a release outside the chart', () => {
    const on = releasesOnChart(
      buckets,
      [
        release('before', '2026-11-28T09:59:59Z'),
        release('in the last bucket', '2026-11-28T13:59:00Z'),
        release('after', '2026-11-28T14:00:00Z'),
      ],
      now,
    );
    expect(on.map((r) => r.release.version)).toEqual(['in the last bucket']);
  });

  it('keeps two releases of one bucket, and copes with one bucket or none', () => {
    const two = releasesOnChart(
      buckets,
      [
        release('a', '2026-11-28T11:05:00Z'),
        release('b', '2026-11-28T11:45:00Z'),
      ],
      now,
    );
    expect(two.map((r) => r.bucket)).toEqual([start + HOUR, start + HOUR]);
    expect(
      releasesOnChart([start], [release('a', '2026-11-28T10:20:00Z')], now),
    ).toHaveLength(1);
    expect(
      releasesOnChart([], [release('a', '2026-11-28T10:20:00Z')], now),
    ).toEqual([]);
  });
});
