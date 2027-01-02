import { describe, expect, it } from 'vitest';
import { HERE_AGENTS, offeredHere } from './offeredHere';

const p = (id: string, o: { of?: string; keys?: string[] } = {}) => ({ id, keysSaved: o.keys ?? [], ...(o.of ? { profile: { of: o.of, name: 'Work', home: '/x' } } : {}) }) as unknown as Parameters<typeof offeredHere>[0];
const none = { used: [], endpoints: false };

describe('the agents of someone who picked this computer', () => {
  it('are the cloud’s, with their profiles', () => {
    expect(['claude-code', 'codex', 'cursor', 'grok', 'copilot', 'opencode', 'goose'].filter((id) => offeredHere(p(id), none))).toEqual(HERE_AGENTS);
    expect(offeredHere(p('codex:work', { of: 'codex' }), none)).toBe(true);
  });
  it('keep one a bot runs on', () => {
    expect(offeredHere(p('cursor'), { ...none, used: ['cursor'] })).toBe(true);
  });
  it('have OpenCode once a key or a model server is saved', () => {
    expect(offeredHere(p('opencode', { keys: ['X'] }), none)).toBe(true);
    expect(offeredHere(p('opencode'), { ...none, endpoints: true })).toBe(true);
  });
});
