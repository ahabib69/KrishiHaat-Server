import { describe, expect, it } from 'vitest';
import { getDevelopmentSeedPassword } from '../scripts/seedPolicy';

const localUri = 'mongodb://127.0.0.1:27017/krishihaat?replicaSet=rs0';
const remoteUri = 'mongodb+srv://cluster.example.mongodb.net/krishihaat';

describe('development seed safety policy', () => {
  it('refuses production regardless of seed password or remote opt-in', () => {
    expect(() => getDevelopmentSeedPassword('production', localUri, undefined, undefined, 'local-only')).toThrow(
      'The development seed is disabled in production.',
    );
    expect(() =>
      getDevelopmentSeedPassword('production', remoteUri, 'true', 'operator-supplied', 'local-only'),
    ).toThrow('The development seed is disabled in production.');
  });

  it('refuses a non-local URI unless a separate non-production opt-in is present', () => {
    expect(() => getDevelopmentSeedPassword('development', remoteUri, undefined, undefined, 'local-only')).toThrow(
      'The development seed refuses a non-local database without explicit non-production opt-in.',
    );
    expect(getDevelopmentSeedPassword('development', remoteUri, 'true', 'staging-override', 'local-only')).toBe(
      'staging-override',
    );
  });

  it('allows local development and optional local password overrides', () => {
    expect(getDevelopmentSeedPassword('development', localUri, undefined, undefined, 'local-only')).toBe('local-only');
    expect(getDevelopmentSeedPassword('development', localUri, undefined, 'local-override', 'local-only')).toBe(
      'local-override',
    );
    expect(getDevelopmentSeedPassword('development', 'mongodb://localhost:27017/krishihaat', undefined, undefined, 'local-only')).toBe('local-only');
  });
});
