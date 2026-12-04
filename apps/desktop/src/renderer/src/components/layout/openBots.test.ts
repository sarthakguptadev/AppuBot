import { describe, expect, it } from 'vitest';
import { loadOpenBots, saveOpenBots } from './openBots';

function memory(initial?: string) {
  const m = new Map<string, string>(initial === undefined ? [] : [['appubot:sidebar-open-bots', initial]]);
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('the bots open in the sidebar', () => {
  it('come back as they were saved', () => {
    const s = memory();
    saveOpenBots(new Set(['bot_a', 'bot_b']), s);
    expect([...loadOpenBots(s)]).toEqual(['bot_a', 'bot_b']);
  });

  it('start empty with nothing saved or junk', () => {
    expect(loadOpenBots(memory()).size).toBe(0);
    expect(loadOpenBots(memory('{not json')).size).toBe(0);
    expect(loadOpenBots(memory('{"bot_a":true}')).size).toBe(0);
    expect([...loadOpenBots(memory('["bot_a", 3, null]'))]).toEqual(['bot_a']);
  });

  it('survive storage that refuses to save', () => {
    expect(() => saveOpenBots(new Set(['bot_a']), { getItem: () => null, setItem: () => { throw new Error('full'); } })).not.toThrow();
  });
});
