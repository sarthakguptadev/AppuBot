import { describe, expect, it } from 'vitest';
import type { Bot, Provider, Thread } from '@appubot/protocol';
import { startProblem } from './startProblemState';

const agent = (more: Partial<Provider> = {}): Provider => ({
  id: 'claude-code', name: 'Claude Code', icon: 'sparkles', builtin: true, enabled: true, installed: true, authStatus: 'authenticated', authMethods: [],
  auth: { state: 'logged_in', checkedAt: 0 }, ...more,
} as Provider);
const bot = { id: 'b1', name: 'Helper', providerId: 'claude-code' } as Bot;
const thread = (more: Partial<Thread> = {}): Thread => ({ id: 't1', botId: 'b1', providerId: 'claude-code', ...more } as Thread);

describe('a new chat that can’t start', () => {
  it('says nothing while its agent can run and nothing failed: the bot is about to say hello', () => {
    expect(startProblem(thread(), bot, [agent()])).toBeNull();
    // a sign-in nobody could check (a custom agent) is no reason to stop it
    expect(startProblem(thread(), bot, [agent({ auth: { state: 'unknown', checkedAt: 0 }, authStatus: 'unknown' })])).toBeNull();
    // the agents not read yet
    expect(startProblem(thread(), bot, [])).toBeNull();
  });

  it('on a signed-out agent offers its sign-in and another model', () => {
    const f = startProblem(thread(), bot, [agent({ authStatus: 'needs_auth', auth: { state: 'logged_out', checkedAt: 0 } })])!;
    expect(f).toMatchObject({ kind: 'sign-in', title: 'Claude Code needs you to sign in', fixes: ['agents', 'model'], agentsLabel: 'Sign in' });
  });

  it('on a missing or switched-off agent says so, with Agents and another model', () => {
    expect(startProblem(thread(), bot, [agent({ installed: false, authStatus: 'not_installed' })])).toMatchObject({ kind: 'not-installed', fixes: ['agents', 'model'] });
    expect(startProblem(thread(), bot, [agent({ enabled: false })])).toMatchObject({ title: 'Claude Code is off', fixes: ['agents', 'model'] });
  });

  it('turns a start that failed into the agent’s words with Try again', () => {
    const spawn = startProblem(thread({ startError: { message: 'spawn claude ENOENT', providerId: 'claude-code', at: 1 } }), bot, [agent()])!;
    expect(spawn).toMatchObject({ kind: 'not-installed', fixes: ['agents', 'model', 'retry'] });
    const crash = startProblem(thread({ startError: { message: 'Agent process exited with code 1', providerId: 'claude-code', at: 1 } }), bot, [agent()])!;
    expect(crash).toMatchObject({ kind: 'stopped', title: 'Claude Code couldn’t start', fixes: ['retry', 'model', 'agents'], detail: 'Agent process exited with code 1' });
    const expired = startProblem(thread({ startError: { message: 'Authentication required: token has expired', providerId: 'claude-code', at: 1 } }), bot, [agent()])!;
    expect(expired).toMatchObject({ kind: 'sign-in', fixes: ['agents', 'model', 'retry'] });
  });

  it('forgets a failure of the agent the chat has left', () => {
    const moved = thread({ providerId: 'codex', startError: { message: 'spawn claude ENOENT', providerId: 'claude-code', at: 1 } });
    expect(startProblem(moved, bot, [agent(), agent({ id: 'codex', name: 'Codex' })])).toBeNull();
  });

  it('after a sign-in the card goes', () => {
    const out = [agent({ authStatus: 'needs_auth', auth: { state: 'logged_out', checkedAt: 0 } })];
    expect(startProblem(thread(), bot, out)).not.toBeNull();
    expect(startProblem(thread(), bot, [agent()])).toBeNull();
  });
});
