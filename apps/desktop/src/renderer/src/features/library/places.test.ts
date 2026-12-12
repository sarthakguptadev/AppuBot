import { describe, expect, it } from 'vitest';
import { placeBotGone, sideBots, sideWorkflows } from './places';

const bots = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => ({ id }));
const ids = (l: { id: string }[]) => l.map((b) => b.id);

describe("the Library's bots", () => {
  it('puts bots with files first, newest file first, then the rest as they come', () => {
    const r = sideBots(bots.slice(0, 4), [{ botId: 'c', count: 1, latest: 10 }, { botId: 'd', count: 5, latest: 30 }], new Set());
    expect(ids(r.ordered)).toEqual(['d', 'c', 'a', 'b']);
    expect(ids(r.shown)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('lists six of many, plus the open and picked ones', () => {
    const r = sideBots(bots, [{ botId: 'h', count: 1, latest: 5 }], new Set(['g']));
    expect(ids(r.shown)).toEqual(['h', 'a', 'b', 'c', 'd', 'e', 'g']);
    expect(r.ordered).toHaveLength(8);
  });
});

describe("the Library's workflows", () => {
  it('go by name, one with none first, then by id', () => {
    const w = (workflowId: string, name: string) => ({ workflowId, name, count: 1 });
    expect(sideWorkflows([w('wf_2', 'Weekly report'), w('wf_9', 'Daily brief'), w('wf_5', ''), w('wf_1', 'Daily brief')]).map((x) => x.workflowId)).toEqual(['wf_5', 'wf_1', 'wf_9', 'wf_2']);
  });
});

describe("a deleted bot's place", () => {
  it('sends the Library back to All', () => {
    expect(placeBotGone({ kind: 'bot', botId: 'x' }, bots)).toBe(true);
    expect(placeBotGone({ kind: 'folder', botId: 'x' }, bots)).toBe(true);
  });
  it('leaves a living bot and the other places alone', () => {
    expect(placeBotGone({ kind: 'bot', botId: 'a' }, bots)).toBe(false);
    expect(placeBotGone({ kind: 'all' }, [])).toBe(false);
    expect(placeBotGone({ kind: 'recent' }, bots)).toBe(false);
  });
});
