import { describe, expect, it } from 'vitest';
import type { Provider } from '@appubot/protocol';
import { asksFirst, backupsOf, canBackUp, suggestBackups } from './backups';

const agent = (id: string, o: Partial<Provider> = {}): Provider => ({
  id, name: id, description: '', command: id, args: [], env: {}, icon: 'bot', builtin: true, enabled: true, installed: true, authStatus: 'authenticated',
  auth: { state: 'logged_in', checkedAt: 0 }, ...o,
} as Provider);

describe('a bot\u2019s backup models', () => {
  it('are its own list when it has one, else the default in Settings', () => {
    const own = [{ providerId: 'codex' }];
    const defaults = [{ providerId: 'grok' }];
    expect(backupsOf({ backups: own }, { defaultBackups: defaults })).toBe(own);
    expect(backupsOf({ backups: [] }, { defaultBackups: defaults })).toBe(defaults);
    expect(backupsOf({}, { defaultBackups: defaults })).toBe(defaults);
    expect(backupsOf({}, {})).toEqual([]);
    expect(backupsOf({}, null)).toEqual([]);
  });
});

describe('suggested backup models', () => {
  it('offers the same model on another account first, then other signed-in agents, the free one last', () => {
    const providers = [
      agent('opencode'),
      agent('grok'),
      agent('codex'),
      agent('claude-code'),
      agent('claude-code@work'),
    ];
    expect(suggestBackups({ providerId: 'claude-code', modelId: 'opus' }, providers, [], 8)).toEqual([
      { providerId: 'claude-code@work', modelId: 'opus' },
      { providerId: 'codex' },
      { providerId: 'grok' },
      { providerId: 'opencode' },
    ]);
  });

  it('leaves out agents that can’t run now, ones already listed, and stops at three', () => {
    const providers = [
      agent('claude-code'),
      agent('codex', { auth: { state: 'logged_out', checkedAt: 0 } }),
      agent('cursor', { installed: false }),
      agent('grok', { enabled: false }),
      agent('kimi'),
      agent('copilot'),
      agent('opencode'),
      agent('gemini', { auth: undefined, authStatus: 'needs_auth' }),
    ];
    expect(suggestBackups({ providerId: 'claude-code' }, providers, [{ providerId: 'kimi' }])).toEqual([{ providerId: 'copilot' }, { providerId: 'opencode' }]);
    expect(canBackUp(providers[1]!)).toBe(false);
    expect(canBackUp(providers[7]!)).toBe(false);
  });

  it('asks first by default only without backups', () => {
    expect(asksFirst({}, [])).toBe(true);
    expect(asksFirst({}, [{ providerId: 'codex' }])).toBe(false);
    expect(asksFirst({ backupAsk: true }, [{ providerId: 'codex' }])).toBe(true);
    expect(asksFirst({ backupAsk: false }, [])).toBe(false);
  });

  it('never offers more than the list has room for', () => {
    const have = Array.from({ length: 7 }, (_, i) => ({ providerId: `x${i}` }));
    expect(suggestBackups({ providerId: 'claude-code' }, [agent('codex'), agent('grok')], have)).toHaveLength(1);
  });
});
