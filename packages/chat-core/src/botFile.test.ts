import { describe, expect, it } from 'vitest';
import { BotFileError, BotSchema, RoutineSchema, parseBotFile, type MethodName } from '@appubot/protocol';
import { addBotFile, botFileAgent, botFileApps, botFileLinkSlug, botFileProblem, botFileUsesSuggested, filterDirectory, type BotFileRpc } from './botFile';

const file = parseBotFile(JSON.stringify({
  format: 'appubot.bot/v1', name: 'News Brief', look: { color: '#1FBFAE', shape: 'hex', character: { name: 'Fox', body: 'M10 10 L90 10 L50 90 Z', face: { x: 50, y: 40, s: 1 } } },
  description: 'A morning brief', instructions: 'Write the brief.', skills: [{ name: 'Style', body: 'Short.' }],
  routines: [{ name: 'Morning', prompt: 'Brief me', schedule: '0 8 * * *' }], suggested: { agent: 'codex', model: 'gpt-5' },
  apps: [{ id: 'gmail' }], computerUse: true, approval: 'full',
}));

const ctx = (over: Partial<Parameters<typeof botFileAgent>[1]> = {}) => ({
  providers: [{ id: 'claude-code', installed: true, enabled: true }, { id: 'codex', installed: true, enabled: true }],
  catalogs: { codex: { models: [{ id: 'gpt-5' }] } } as never,
  defaultProviderId: 'claude-code', defaultModelId: 'claude-opus',
  ...over,
});

describe('botFileAgent', () => {
  it('uses the suggested agent and model when they are here', () => {
    const pick = botFileAgent(file, ctx());
    expect(pick).toEqual({ providerId: 'codex', modelId: 'gpt-5' });
    expect(botFileUsesSuggested(file, pick)).toBe(true);
  });
  it('keeps the suggested agent but not a model it doesn\'t list', () => {
    expect(botFileAgent(file, ctx({ catalogs: { codex: { models: [{ id: 'gpt-4' }] } } as never }))).toEqual({ providerId: 'codex', modelId: '' });
  });
  it('falls back to the person\'s own agent and model when the suggested one isn\'t installed or is off', () => {
    expect(botFileAgent(file, ctx({ providers: [{ id: 'claude-code', installed: true, enabled: true }, { id: 'codex', installed: false, enabled: true }] }))).toEqual({ providerId: 'claude-code', modelId: 'claude-opus' });
    expect(botFileAgent(file, ctx({ providers: [{ id: 'claude-code', installed: true, enabled: true }, { id: 'codex', installed: true, enabled: false }] }))).toEqual({ providerId: 'claude-code', modelId: 'claude-opus' });
  });
  it('takes the first agent that runs when the default doesn\'t', () => {
    expect(botFileAgent({ suggested: {} }, ctx({ providers: [{ id: 'claude-code', installed: false, enabled: true }, { id: 'grok', installed: true, enabled: true }] }))).toEqual({ providerId: 'grok', modelId: '' });
  });
});

describe('addBotFile', () => {
  it('adds the bot at Ask, its routines paused, its skills and its look, on the picked agent', async () => {
    const calls: [MethodName, unknown][] = [];
    const rpc = (async (m: MethodName, p: unknown) => {
      calls.push([m, p]);
      if (m === 'characters.save') return { id: 'char_1' };
      if (m === 'bots.create') return BotSchema.parse({ id: 'bot_1', slug: 'news-brief', name: (p as { name: string }).name, providerId: 'claude-code', workspace: '/w', createdAt: 1, updatedAt: 1 });
      if (m === 'routines.create') throw new Error('refused');
      return {};
    }) as unknown as BotFileRpc;
    const { bot, skipped } = await addBotFile(rpc, file, { agent: { providerId: 'claude-code', modelId: '' }, taken: ['News Brief'], characters: true });
    expect(bot.id).toBe('bot_1');
    const create = calls.find(([m]) => m === 'bots.create')![1];
    expect(create).toMatchObject({ name: 'News Brief (imported)', job: 'A morning brief', instructions: 'Write the brief.', color: '#1FBFAE', shape: 'hex', characterId: 'char_1', providerId: 'claude-code', modelId: '', modeId: 'default', computerUse: true });
    expect(calls.find(([m]) => m === 'routines.create')![1]).toMatchObject({ botId: 'bot_1', enabled: false, schedule: '0 8 * * *' });
    expect(calls.find(([m]) => m === 'skills.save')![1]).toMatchObject({ botId: 'bot_1', name: 'Style', body: 'Short.' });
    expect(skipped).toEqual(['Morning']);
  });
  it('wears the shape where the computer keeps no characters or lacks the shape', async () => {
    const calls: [MethodName, unknown][] = [];
    const rpc = (async (m: MethodName, p: unknown) => { calls.push([m, p]); return m === 'bots.create' ? { id: 'b' } : {}; }) as unknown as BotFileRpc;
    await addBotFile(rpc, file, { agent: { providerId: 'claude-code', modelId: '' }, taken: [], characters: false, shapes: ['circle'] });
    expect(calls.some(([m]) => m === 'characters.save')).toBe(false);
    expect(calls.find(([m]) => m === 'bots.create')![1]).toMatchObject({ shape: 'circle' });
    expect(calls.find(([m]) => m === 'bots.create')![1]).not.toHaveProperty('characterId');
    expect(calls.find(([m]) => m === 'bots.create')![1]).not.toHaveProperty('marketplace');
  });
  it('keeps the Marketplace bot it came from on the bot', async () => {
    const calls: [MethodName, unknown][] = [];
    const rpc = (async (m: MethodName, p: unknown) => { calls.push([m, p]); return m === 'bots.create' ? { id: 'b' } : {}; }) as unknown as BotFileRpc;
    await addBotFile(rpc, file, { agent: { providerId: 'claude-code', modelId: '' }, taken: [], marketplace: 'news-brief' });
    expect(calls.find(([m]) => m === 'bots.create')![1]).toMatchObject({ marketplace: 'news-brief' });
  });
});

describe('botFileLinkSlug', () => {
  it('reads a directory link, a page, its file and a bare slug', () => {
    expect(botFileLinkSlug('appubot://directory/add?slug=news-brief')).toBe('news-brief');
    expect(botFileLinkSlug('appubot://marketplace/add?bot=job-scout')).toBe('job-scout');
    expect(botFileLinkSlug('https://appu.bot/directory/news-brief')).toBe('news-brief');
    expect(botFileLinkSlug(' https://appu.bot/directory/news-brief.appubot ')).toBe('news-brief');
    expect(botFileLinkSlug('news-brief')).toBe('news-brief');
  });
  it('refuses another host, path or slug', () => {
    for (const bad of ['https://evil.example/directory/news-brief', 'http://appu.bot/directory/news-brief', 'https://appu.bot.evil.example/directory/x1', 'https://appu.bot/bots/news-brief', 'https://appu.bot:8443/directory/news-brief', 'appubot://cloud/invite', 'appubot://directory/add?slug=../x', 'appubot://marketplace/add?skill=pdf', 'Not a link at all']) {
      expect(botFileLinkSlug(bad), bad).toBeNull();
    }
  });
});

describe('filterDirectory', () => {
  const bot = (slug: string, category: string, extra: object = {}) => ({ slug, name: slug, description: '', category, tags: [], look: { color: '#000000', shape: 'circle' as const }, author: { name: 'AppuBot' }, version: '1.0.0', routines: [], apps: [], approval: 'ask' as const, adds: 0, publishedAt: '', updatedAt: '', ...extra });
  const index = { bots: [bot('news-brief', 'research', { tags: ['news'] }), bot('inbox-cleaner', 'email', { apps: ['gmail'] }), bot('deal-watcher', 'shopping')] };
  it('filters by category and by every word of a search', () => {
    expect(filterDirectory(index, '', 'email').map((b) => b.slug)).toEqual(['inbox-cleaner']);
    expect(filterDirectory(index, 'gmail', '').map((b) => b.slug)).toEqual(['inbox-cleaner']);
    expect(filterDirectory(index, 'news brief', '').map((b) => b.slug)).toEqual(['news-brief']);
    expect(filterDirectory(index, '', '').length).toBe(3);
  });
});

describe('botFileApps', () => {
  const bot = BotSchema.parse({ id: 'b1', slug: 'b', name: 'B', providerId: 'claude-code', workspace: '/w', createdAt: 1, updatedAt: 1, instructions: 'Check Gmail and post a summary.', appsOff: ['notion'] });
  it('keeps the apps on for the bot that its text names', () => {
    const routines = [RoutineSchema.parse({ id: 'r', botId: 'b1', name: 'Plan', prompt: 'Add it to Google Calendar', schedule: '0 8 * * *', createdAt: 1, updatedAt: 1 })];
    const apps = botFileApps({ bot: { ...bot, instructions: bot.instructions + ' Notion too.' }, routines }, [
      { slug: 'gmail', name: 'Gmail' }, { slug: 'googlecalendar', name: 'Google Calendar' }, { slug: 'notion', name: 'Notion' }, { slug: 'slack', name: 'Slack' },
    ]);
    expect(apps).toEqual(['gmail', 'googlecalendar']);
  });
});

describe('botFileProblem', () => {
  it('says why in plain words', () => {
    expect(botFileProblem(new BotFileError('newer'))).toMatch(/newer/);
    expect(botFileProblem(new BotFileError('not-json'))).toMatch(/isn’t a bot file/);
  });
});
