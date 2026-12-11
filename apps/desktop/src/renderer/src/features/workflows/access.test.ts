import { describe, expect, it } from 'vitest';
import { lockOf } from './access';

describe('what can be done with a workflow here', () => {
  it('locks one with steps from a later version, whoever is looking', () => {
    expect(lockOf({ newer: true, role: 'owner' })).toBe('newer');
    expect(lockOf({ newer: true, role: 'limited' })).toBe('newer');
  });
  it('locks every workflow on a device that may only look', () => {
    expect(lockOf({ newer: false, role: 'limited' })).toBe('viewOnly');
  });
  it('leaves it open to the owner and full access, and before the hello says', () => {
    expect(lockOf({ newer: false, role: 'owner' })).toBeUndefined();
    expect(lockOf({ newer: false, role: 'full' })).toBeUndefined();
    expect(lockOf({ newer: false, role: null })).toBeUndefined();
  });
});
