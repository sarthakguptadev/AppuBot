import { describe, expect, it } from 'vitest';
import type { Workflow } from '@appubot/protocol';
import type { AppState } from '../../lib/store';
import { ASKED_HERE_MS, MADE_FRESH_MS, askedHere, madeToTell, takeWanted } from './madeToast';

const NOW = 1_000_000_000;
const w = (o: Partial<Workflow> = {}) => ({ id: 'wfl_1', name: 'Digest', enabled: true, nodes: [], edges: [], groups: [], madeBy: 'b1', createdAt: NOW - 5000, updatedAt: NOW, ...o }) as Workflow;
const said = (botId: string, at: number, via = 'desktop', role = 'user') => ({
  threads: [{ id: 't1', botId }],
  convo: { t1: { ids: ['m1'], byId: { m1: { id: 'm1', role, via, createdAt: at } } } },
}) as unknown as Pick<AppState, 'threads' | 'convo'>;

describe('telling the person a bot made a workflow', () => {
  it('tells about a just-made workflow of a bot talked to here, off the Workflows page', () => {
    expect(madeToTell(w(), { ...said('b1', NOW - 60_000), mainPage: null }, NOW)).toBe(true);
  });
  it('stays quiet on the Workflows page, for one the person made, or an old one seen late', () => {
    expect(madeToTell(w(), { ...said('b1', NOW - 60_000), mainPage: 'workflows' }, NOW)).toBe(false);
    expect(madeToTell(w({ madeBy: undefined }), { ...said('b1', NOW - 60_000), mainPage: null }, NOW)).toBe(false);
    expect(madeToTell(w({ createdAt: NOW - MADE_FRESH_MS - 1 }), { ...said('b1', NOW - 60_000), mainPage: null }, NOW)).toBe(false);
  });
  it('counts only the person\'s own messages from this window, lately, to that bot', () => {
    expect(askedHere(said('b1', NOW - 60_000), 'b1', NOW)).toBe(true);
    expect(askedHere(said('b2', NOW - 60_000), 'b1', NOW)).toBe(false);
    expect(askedHere(said('b1', NOW - ASKED_HERE_MS - 1), 'b1', NOW)).toBe(false);
    expect(askedHere(said('b1', NOW - 60_000, 'mobile'), 'b1', NOW)).toBe(false);
    expect(askedHere(said('b1', NOW - 60_000, 'desktop', 'agent'), 'b1', NOW)).toBe(false);
  });
  it('has nothing to open until asked', () => {
    expect(takeWanted(() => true)).toBeNull();
  });
});
