/**
 * Settings › Global (`Bot.follows`): a bot from before it follows only what is Settings' already, a change to
 * Settings reaches the bots that follow it and no other, a value picked on a bot becomes its own, a reset takes
 * Settings' back, and the language picked there is the one the bots are told.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsSchema, type Bot } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { followsOf, globalPatch, ownAfter, resetKeys } from './globalDefaults';

const settings = SettingsSchema.parse({ defaultProviderId: 'claude-code', defaultModelId: 'sonnet', defaultEffort: 'medium', defaultFast: false, defaultModeId: 'auto' });
const bot = (over: Partial<Bot>): Bot => ({
  id: 'bot_x', slug: 'x', name: 'X', emoji: '🤖', color: '#ee7944', shape: 'circle', job: '', instructions: '', providerId: 'claude-code', modelId: 'sonnet', modeId: 'auto',
  effort: 'medium', fast: false, workspace: '/tmp/x', computerUse: true, autoApprove: 'safe', appsOff: [], pinned: false, chief: false, createdAt: 1, updatedAt: 1, ...over,
});

describe('what a bot takes from Settings › Global', () => {
  it('follows only the values that are Settings’ already', () => {
    expect(followsOf(bot({}), settings)).toEqual(['model', 'mode']);
    expect(followsOf(bot({ modelId: 'opus' }), settings)).toEqual(['mode']);
    expect(followsOf(bot({ effort: 'high' }), settings)).toEqual(['mode']);
    expect(followsOf(bot({ fast: true }), settings)).toEqual(['mode']);
    expect(followsOf(bot({ modelOptions: [{ id: 'thinking', value: 'off' }] }), settings)).toEqual(['mode']);
    expect(followsOf(bot({ modeId: 'bypassPermissions' }), settings)).toEqual(['model']);
    // the same level as another agent's own id: Codex's Auto
    expect(followsOf(bot({ providerId: 'codex', modelId: undefined, modeId: globalPatch(['mode'], settings, 'codex').modeId }), settings)).toEqual(['mode']);
  });

  it('gives Settings’ model, and the permissions on the agent the bot ends up on', () => {
    expect(globalPatch(['model'], settings, 'codex')).toEqual({ providerId: 'claude-code', modelId: 'sonnet', effort: 'medium', fast: false, modelOptions: [] });
    expect(globalPatch(['mode'], settings, 'claude-code')).toEqual({ modeId: 'auto' });
    expect(globalPatch([], settings, 'claude-code')).toEqual({});
  });

  it('makes a value set by hand the bot’s own, unless it is Settings’ value', () => {
    expect(ownAfter(['model', 'mode'], { modelId: 'opus' }, bot({ modelId: 'opus' }), settings)).toEqual(['mode']);
    expect(ownAfter(['model', 'mode'], { modelId: 'sonnet' }, bot({}), settings)).toEqual(['model', 'mode']);
    expect(ownAfter(['model', 'mode'], { modeId: 'bypassPermissions' }, bot({ modeId: 'bypassPermissions' }), settings)).toEqual(['model']);
    expect(ownAfter(['model', 'mode'], { name: 'Y' } as never, bot({}), settings)).toEqual(['model', 'mode']);
    // a key a newer version knows stays as it came
    expect(ownAfter(['model', 'voice'], { modelId: 'opus' }, bot({ modelId: 'opus' }), settings)).toEqual(['voice']);
    expect(resetKeys(['mode'], ['mode', 'model'])).toEqual(['model']);
    expect(resetKeys(['mode'], undefined)).toEqual([]);
  });
});

describe('Settings › Global on a computer', () => {
  let core: Core; let root: string;
  const s = () => core.services;
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'appubot-global-'));
    const data = join(root, 'data');
    mkdirSync(data, { recursive: true });
    // what an older version left: two bots without `follows`, one on Settings' model and one on its own
    writeFileSync(join(data, 'settings.json'), JSON.stringify({ onboarded: true, defaultProviderId: 'claude-code', defaultModelId: 'sonnet', defaultEffort: 'medium', defaultModeId: 'auto' }));
    writeFileSync(join(data, 'bots.json'), JSON.stringify([
      bot({ id: 'bot_same', slug: 'same', name: 'Same', workspace: join(root, 'bots', 'same') }),
      bot({ id: 'bot_own', slug: 'own', name: 'Own', modelId: 'opus', effort: 'high', workspace: join(root, 'bots', 'own') }),
    ]));
    core = createCore({
      paths: { dataDir: data, botsRoot: join(root, 'bots'), filesDir: join(data, 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
      runtime: (hooks) => new FakeRuntime(hooks),
      openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: false, error: 'test' }),
      version: '2026.12.05', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
      computerBackends: () => [], helperTransport: () => null, systemLanguage: () => 'en-GB',
    });
    await core.start();
  });
  afterAll(async () => { await core.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const get = (id: string) => s().bots.get(id)!;

  it('migrates bots from before it without changing a value', () => {
    expect(get('bot_same')).toMatchObject({ modelId: 'sonnet', effort: 'medium', modeId: 'auto', follows: ['model', 'mode'] });
    expect(get('bot_own')).toMatchObject({ modelId: 'opus', effort: 'high', modeId: 'auto', follows: ['mode'] });
    expect(s().system.info().globalDefaults).toBe(true);
  });

  it('moves the bots that follow Settings when it changes, and only those', () => {
    s().settings.update({ defaultModelId: 'haiku', defaultEffort: 'low' });
    expect(get('bot_same')).toMatchObject({ modelId: 'haiku', effort: 'low', follows: ['model', 'mode'] });
    expect(get('bot_own')).toMatchObject({ modelId: 'opus', effort: 'high' });
    s().settings.update({ defaultModeId: 'bypassPermissions' });
    expect(get('bot_same').modeId).toBe('bypassPermissions');
    expect(get('bot_own').modeId).toBe('bypassPermissions');
  });

  it('keeps a value picked on a bot as its own from then on, until it is reset', () => {
    s().bots.update('bot_same', { modelId: 'opus' });
    expect(get('bot_same')).toMatchObject({ modelId: 'opus', follows: ['mode'] });
    s().settings.update({ defaultModelId: 'sonnet' });
    expect(get('bot_same').modelId).toBe('opus');
    // the same value as Settings' is still the bot's own
    s().settings.update({ defaultModelId: 'opus' });
    s().settings.update({ defaultModelId: 'sonnet' });
    expect(get('bot_same').modelId).toBe('opus');
    // reset: Settings' model at once, and its changes again after
    s().bots.update('bot_same', { follows: ['mode', 'model'] });
    expect(get('bot_same')).toMatchObject({ modelId: 'sonnet', effort: 'low', follows: ['mode', 'model'] });
    s().settings.update({ defaultModelId: 'haiku' });
    expect(get('bot_same').modelId).toBe('haiku');
  });

  it('resets permissions to Settings’ level', () => {
    s().bots.update('bot_own', { modeId: 'acceptEdits' });
    expect(get('bot_own')).toMatchObject({ modeId: 'acceptEdits', follows: [] });
    s().bots.update('bot_own', { follows: ['mode'] });
    expect(get('bot_own')).toMatchObject({ modeId: 'bypassPermissions', follows: ['mode'] });
  });

  it('starts a new bot on Settings’ values following them, and one made with its own keeping that', () => {
    expect(s().bots.create({ name: 'Fresh' } as never).follows).toEqual(['model', 'mode']);
    const own = s().bots.create({ name: 'Picky', modelId: 'opus' } as never);
    expect(own.follows).toEqual(['mode']);
  });

  it('tells the bots the language picked in Settings, else the device’s', () => {
    const file = () => readFileSync(join(get('bot_same').workspace, 'CLAUDE.md'), 'utf8');
    expect(file()).toContain('The user\'s device is set to English');
    s().settings.update({ replyLanguage: 'hi' });
    expect(file()).toContain('The user wants you to write to them in Hindi');
    expect(file()).not.toContain('device is set to');
    s().settings.update({ replyLanguage: '' });
    expect(file()).toContain('The user\'s device is set to English');
  });
});
