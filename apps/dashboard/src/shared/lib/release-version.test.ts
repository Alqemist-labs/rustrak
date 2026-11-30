import { describe, expect, it } from 'vitest';
import { splitVersion } from './release-version';

describe('splitVersion', () => {
  it('splits package and version', () => {
    expect(splitVersion('web@2.14.0')).toEqual({
      package: 'web',
      version: '2.14.0',
    });
    expect(splitVersion('@acme/app@1.0.0+42')).toEqual({
      package: '@acme/app',
      version: '1.0.0+42',
    });
  });

  it('keeps a bare version whole', () => {
    expect(splitVersion('1.2.0')).toEqual({ package: null, version: '1.2.0' });
    expect(splitVersion('abc123def')).toEqual({
      package: null,
      version: 'abc123def',
    });
  });
});
