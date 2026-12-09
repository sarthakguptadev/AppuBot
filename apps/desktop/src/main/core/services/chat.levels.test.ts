import { describe, expect, it } from 'vitest';
import { levelAllows } from './chat';

describe('levelAllows', () => {
  it('auto lets its own tools through, but never a deletion', () => {
    expect(levelAllows('auto', 'execute', 'computer_open_app', true)).toBe(true);
    expect(levelAllows('auto', 'delete', 'computer_batch', true)).toBe(false);
    expect(levelAllows('auto', 'delete', undefined, true)).toBe(false);
  });

  it('auto still asks before running connected-app tools', () => {
    expect(levelAllows('auto', 'execute', 'apps_execute', true)).toBe(false);
  });

  it('ask lets only looking through; edits file changes; full everything', () => {
    expect(levelAllows('ask', 'read', undefined, true)).toBe(true);
    expect(levelAllows('ask', 'edit', 'computer_type', true)).toBe(false);
    expect(levelAllows('edits', 'edit', undefined, true)).toBe(true);
    expect(levelAllows('edits', 'delete', undefined, true)).toBe(false);
    expect(levelAllows('full', 'delete', 'apps_execute', true)).toBe(true);
  });
});
