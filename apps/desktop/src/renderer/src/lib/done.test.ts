import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const build = vi.hoisted(() => ({ web: true }));
vi.mock('./platform', async (orig) => {
  const real = await orig<typeof import('./platform')>();
  return Object.defineProperty({ ...real }, 'IS_WEB', { get: () => build.web, enumerable: true });
});

import { canUndoHere, pushDone, undoHere } from './done';
import { useSaid } from './said';
import { setState } from './store';

const said = () => useSaid.getState().list.map((x) => x.title);

beforeEach(() => {
  build.web = true;
  setState({ mainPage: 'dashboard', selectedBotId: 'b1', selectedGroupId: null, settingsSection: null });
  while (canUndoHere()) undoHere();
});

afterEach(() => { vi.useRealTimers(); });

describe('saying the person’s own action worked', () => {
  it('shows nothing, on the web or on the desktop, and keeps its undo', () => {
    pushDone({ title: 'Copied', level: 'success' });
    expect(said()).toEqual([]);
    expect(canUndoHere()).toBe(false);
    build.web = false;
    pushDone({ title: 'Copied', level: 'success' }, () => undefined);
    expect(said()).toEqual([]);
    expect(canUndoHere()).toBe(true);
  });

  it('undoes the last thing first, each once', () => {
    const undone: string[] = [];
    pushDone({ title: 'One removed', level: 'info' }, () => undone.push('one'));
    pushDone({ title: 'Two removed', level: 'info' }, () => undone.push('two'));
    undoHere();
    expect(undone).toEqual(['two']);
    undoHere();
    undoHere();
    expect(undone).toEqual(['two', 'one']);
    expect(said()).toEqual([]);
  });

  it('leaves alone what was done on another page', () => {
    const undone = vi.fn();
    pushDone({ title: 'Removed', level: 'info' }, undone);
    setState({ mainPage: 'library' });
    expect(canUndoHere()).toBe(false);
    undoHere();
    expect(undone).not.toHaveBeenCalled();
  });

  it('does nothing once the time an undo has is over, and goes on to the one before it', () => {
    vi.useFakeTimers();
    const undone: string[] = [];
    pushDone({ title: 'Folder deleted', level: 'info' }, () => undone.push('folder'));
    pushDone({ title: 'Card removed', level: 'info' }, () => undone.push('card'), 55_000);
    vi.advanceTimersByTime(54_999);
    expect(canUndoHere()).toBe(true);
    vi.advanceTimersByTime(1);
    undoHere();
    expect(undone).toEqual(['folder']);
    expect(canUndoHere()).toBe(false);
    pushDone({ title: 'Card removed', level: 'info' }, () => undone.push('card'), 55_000);
    undoHere();
    expect(undone).toEqual(['folder', 'card']);
  });
});
