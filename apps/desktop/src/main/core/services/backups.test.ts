/**
 * Backup models: a turn whose model can't answer (its usage limit, a sign-in gone, the agent down) goes to the bot's
 * next backup that can, says so in a quiet line, keeps going there while the model is out, and comes back after.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Message, Part } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { backupReason } from './backups';

let core: Core | undefined;
let runtime: FakeRuntime;
let root: string | undefined;

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

async function start(): Promise<Core> {
  root = mkdtempSync(join(tmpdir(), 'appubot-backups-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    homeDir: join(root, 'home'), version: '0.0.0-test', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  return core;
}

afterEach(async () => {
  vi.useRealTimers();
  await core?.stop();
  core = undefined;
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  root = undefined;
});

const LIMIT = "You've hit your limit · resets 3pm";

/** a bot on Claude Code with Codex as its backup, and which agent each prompt went to */
async function setUp(answer: (provider: string, text: string) => string) {
  const c = await start();
  const bot = c.services.bots.list()[0]!;
  c.services.bots.update(bot.id, { providerId: 'claude-code', backups: [{ providerId: 'codex', modelId: 'm1' }] });
  const thread = c.services.threads.chatFor(bot.id);
  const asked: string[] = [];
  runtime.reply = (text, sid) => {
    const provider = runtime.sessions.get(sid)!.providerId;
    asked.push(provider);
    return answer(provider, text);
  };
  const replies = () => c.services.threads.messages(thread.id).filter((m) => m.role === 'agent' && m.via === 'desktop');
  // the reply this message got: the one agent message that wasn't there before (not the last by time, which a clock
  // standing still can tie with an earlier one)
  const send = async (text: string): Promise<Message> => {
    const before = new Set(replies().map((m) => m.id));
    const mine = () => replies().find((m) => !before.has(m.id));
    c.services.chat.send({ threadId: thread.id, text, attachments: [], images: [] }, 'desktop');
    await until(() => !!mine() && mine()!.status !== 'streaming' && c.services.threads.get(thread.id)!.status !== 'running');
    return mine()!;
  };
  return { c, bot, thread, asked, send };
}

const notes = (m: Message) => m.parts.filter((p): p is Extract<Part, { type: 'system' }> => p.type === 'system' && !!p.model);
const said = (m: Message) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');

describe('backup models', () => {
  it('reads which failures a backup answers for', () => {
    expect(backupReason(LIMIT)).toBe('limit');
    expect(backupReason('Provider "codex" requires authentication')).toBe('sign-in');
    expect(backupReason('529 Overloaded')).toBe('down');
    expect(backupReason('prompt is too long')).toBeUndefined();
  });

  it('answers on the backup when the model hits its limit, and says so once', async () => {
    const { c, thread, asked, send } = await setUp((provider) => {
      if (provider === 'claude-code') throw new Error(LIMIT);
      return 'Done on the backup.';
    });
    const reply = await send('hello');
    expect(reply.status).toBe('complete');
    expect(said(reply)).toBe('Done on the backup.');
    expect(asked).toEqual(['claude-code', 'codex']);
    const [note, ...more] = notes(reply);
    expect(more).toHaveLength(0);
    expect(note!.level).toBe('info');
    expect(note!.model).toEqual({ providerId: 'codex', modelId: 'm1', reason: 'limit' });
    expect(note!.text).toMatch(/^Answered by /);
    const now = c.services.threads.get(thread.id)!;
    expect(now.providerId).toBe('codex');
    expect(now.fallback).toMatchObject({ providerId: 'claude-code', reason: 'limit' });
  });

  it('stays on the backup while the model is out, then goes back to it', async () => {
    let limited = true;
    const { c, thread, asked, send } = await setUp((provider) => {
      if (provider === 'claude-code' && limited) throw new Error(LIMIT);
      return `Answered on ${provider}.`;
    });
    await send('one');
    const second = await send('two');
    expect([second.status, second.error]).toEqual(['complete', undefined]);
    // not sent to the model known to be out again
    expect(asked).toEqual(['claude-code', 'codex', 'codex']);
    // already on the backup: no second line (what was there, and the chat's state, if there is one)
    expect(notes(second)).toHaveLength(0);
    limited = false;
    // past the 15 minutes a limit's model is passed over for
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 16 * 60_000 });
    const third = await send('three');
    expect(asked.at(-1)).toBe('claude-code');
    expect(said(third)).toBe('Answered on claude-code.');
    expect(notes(third)[0]!.model!.reason).toBe('back');
    const now = c.services.threads.get(thread.id)!;
    expect(now.providerId).toBe('claude-code');
    expect(now.fallback).toBeUndefined();
  });

  it('shows a model out on a limit its meters don’t know as used up until the reset it names, until it answers', async () => {
    let limited = true;
    const { c, send } = await setUp((provider) => {
      if (provider === 'claude-code' && limited) throw new Error(LIMIT);
      return `Answered on ${provider}.`;
    });
    await send('one');
    const held = c.services.limits.list().find((l) => l.providerId === 'claude-code');
    expect(held?.windows).toEqual([expect.objectContaining({ id: 'held:m1', label: 'Limit · Model 1', usedPercent: 100, resetsAt: expect.any(Number) })]);
    const resetsAt = new Date(held!.windows[0]!.resetsAt!);
    expect([resetsAt.getHours(), resetsAt.getMinutes()]).toEqual([15, 0]);
    expect(c.services.limits.list('', false).find((l) => l.providerId === 'claude-code')).toBeUndefined();
    limited = false;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 16 * 60_000 });
    await send('two');
    expect(c.services.limits.list().find((l) => l.providerId === 'claude-code')).toBeUndefined();
  });

  it('uses the default backups in Settings for a bot without its own', async () => {
    const { c, bot, asked, send } = await setUp((provider) => {
      if (provider === 'claude-code') throw new Error(LIMIT);
      return 'Done on the default backup.';
    });
    c.services.bots.update(bot.id, { backups: [] });
    c.services.settings.update({ defaultBackups: [{ providerId: 'codex', modelId: 'm1' }] });
    const reply = await send('hello');
    expect(said(reply)).toBe('Done on the default backup.');
    expect(asked).toEqual(['claude-code', 'codex']);
  });

  it('carries on from where the model stopped partway', async () => {
    const { send } = await setUp((provider) => {
      if (provider === 'claude-code') throw new Error(LIMIT);
      return 'Finished.';
    });
    // the scripted 'fail' turn throws before any step; a step done first is what the backup is told about
    const orig = runtime.prompt.bind(runtime);
    runtime.prompt = async (sid, blocks) => {
      if (runtime.sessions.get(sid)!.providerId === 'claude-code') {
        runtime.hooks.onTurnOp(sid, { op: 'part', partIndex: 0, part: { type: 'tool_call', toolCallId: 't1', title: 'Read notes.md', kind: 'read', status: 'completed', content: [], locations: [] } });
        throw new Error(LIMIT);
      }
      return orig(sid, blocks);
    };
    const reply = await send('summarise my notes');
    expect(reply.status).toBe('complete');
    const last = runtime.prompts.at(-1)!;
    const text = last.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
    expect(text).toContain('stopped partway');
    expect(text).toContain('summarise my notes');
    expect(reply.parts.some((p) => p.type === 'tool_call')).toBe(true);
  });

  it('says once that no model could answer when every one fails', async () => {
    const { asked, send } = await setUp((provider) => {
      throw new Error(provider === 'claude-code' ? LIMIT : 'Provider "codex" requires authentication');
    });
    const reply = await send('hello');
    expect(reply.status).toBe('error');
    expect(asked).toEqual(['claude-code', 'codex']);
    expect(reply.error).toContain('usage limit');
    expect(reply.error).toContain('signed out');
    // the line naming the answering model went with the failure (a failed turn shows its card)
    expect(notes(reply).every((n) => n.level === 'error')).toBe(true);
  });

  it('leaves a failure a backup can’t help with as it is', async () => {
    const { c, thread, asked, send } = await setUp(() => { throw new Error('prompt is too long'); });
    const reply = await send('hello');
    expect(reply.status).toBe('error');
    expect(asked).toEqual(['claude-code']);
    expect(c.services.threads.get(thread.id)!.fallback).toBeUndefined();
  });

  it('goes straight to the backup while the model is signed out', async () => {
    const { c, asked, send } = await setUp((provider) => `Answered on ${provider}.`);
    runtime.logins.set('claude-code', 'logged_out');
    await c.services.providers.refreshSignIn(['claude-code']);
    const reply = await send('hello');
    expect(asked).toEqual(['codex']);
    expect(notes(reply)[0]!.model).toEqual({ providerId: 'codex', modelId: 'm1', reason: 'sign-in' });
  });

  it('a bot without backups fails as before', async () => {
    const c = await start();
    const bot = c.services.bots.list()[0]!;
    const thread = c.services.threads.chatFor(bot.id);
    runtime.reply = () => { throw new Error(LIMIT); };
    c.services.chat.send({ threadId: thread.id, text: 'hello', attachments: [], images: [] }, 'desktop');
    await until(() => c.services.threads.messages(thread.id).some((m) => m.role === 'agent' && m.status !== 'streaming'));
    const reply = c.services.threads.messages(thread.id).find((m) => m.role === 'agent')!;
    expect(reply.error).toBe(LIMIT);
    expect(runtime.prompts).toHaveLength(1);
  });
});
