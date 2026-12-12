import { describe, expect, it } from 'vitest';
import type { Provider } from '@appubot/protocol';
import { newBotForm } from './botForm';

const agent = (id: string, more: Partial<Provider> = {}): Provider => ({
  id, name: id, icon: 'bot', builtin: true, enabled: true, installed: true, authStatus: 'authenticated', authMethods: [],
  auth: { state: 'logged_in', checkedAt: 0 }, ...more,
} as Provider);
const signedOut = (id: string) => agent(id, { authStatus: 'needs_auth', auth: { state: 'logged_out', checkedAt: 0 } });
const defaults = { providerId: 'claude-code', modelId: 'opus', effort: '', fast: false, modeId: 'auto' };

describe('a new bot’s agent', () => {
  it('is Settings’ default while that one can run', () => {
    expect(newBotForm(defaults, [agent('claude-code'), agent('codex')])).toMatchObject({ providerId: 'claude-code', modelId: 'opus' });
  });

  it('is never a signed-out agent while another can run: the first that can, on its own default model', () => {
    const form = newBotForm(defaults, [signedOut('claude-code'), agent('codex')]);
    expect(form).toMatchObject({ providerId: 'codex', modelId: '' });
  });

  it('passes over agents that are off, missing or signed out', () => {
    const form = newBotForm(defaults, [signedOut('claude-code'), agent('cursor', { enabled: false }), agent('grok', { installed: false, authStatus: 'not_installed' }), signedOut('codex'), agent('opencode', { auth: { state: 'unknown', checkedAt: 0 }, authStatus: 'unknown' })]);
    expect(form.providerId).toBe('opencode');
  });

  it('stays on Settings’ default when no agent can run, so the bot’s chat offers its sign-in', () => {
    expect(newBotForm(defaults, [signedOut('claude-code'), signedOut('codex')])).toMatchObject({ providerId: 'claude-code', modelId: 'opus' });
  });
});
