import { describe, expect, it } from 'vitest';
import { draftAfter } from './PlanningCreate';

describe('a new routine closed before it was saved', () => {
  it('keeps what was typed when the card was clicked away from or Esc closed it', () => {
    expect(draftAfter('dismissed', 'Morning brief', '')).toEqual({ name: 'Morning brief', prompt: '' });
    expect(draftAfter('dismissed', '', 'Summarise my inbox')).toEqual({ name: '', prompt: 'Summarise my inbox' });
  });

  it('keeps nothing once saved, cancelled, or when nothing was typed', () => {
    expect(draftAfter('saved', 'Morning brief', 'Go')).toBeNull();
    expect(draftAfter('cancelled', 'Morning brief', 'Go')).toBeNull();
    expect(draftAfter('dismissed', '  ', '\n')).toBeNull();
  });
});
