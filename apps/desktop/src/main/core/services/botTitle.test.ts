/** A bot's title on the team (`Bot.title`): kept cleaned up, told to the bot and the other bots, and set by bots. */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotSchema } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { renderAgentInstructions, renderIntroPrompt } from './bots';

const root = mkdtempSync(join(tmpdir(), 'appubot-bot-title-'));
const make = (): Core => createCore({
  paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
  runtime: (hooks) => new FakeRuntime(hooks),
  openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
  version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
});

afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const base = { id: 'b', slug: 'ada', providerId: 'claude-code', workspace: '/w', createdAt: 1, updatedAt: 1 };

describe('a bot\'s title', () => {
  it('is kept on one line, cut to its length, taken off with "", and read back after a restart', async () => {
    let core = make();
    await core.start();
    await core.services.providers.refresh();
    const create = (p: { name: string; title?: string }) => core.services.bots.create({ providerId: 'claude-code', ...p } as Parameters<typeof core.services.bots.create>[0]);
    const lead = create({ name: 'Ada', title: '  Team \n lead ' });
    expect(lead.title).toBe('Team lead');
    const plain = create({ name: 'Bo', title: '   ' });
    expect('title' in plain).toBe(false);
    const told: unknown[] = [];
    core.ctx.bus.on((e) => { if (e.event === 'bot.updated') told.push(e.payload); });
    expect(core.services.bots.update(plain.id, { title: 'x'.repeat(60) }).title).toBe('x'.repeat(40));
    expect(told.at(-1)).toMatchObject({ id: plain.id, title: 'x'.repeat(40) });
    // another change leaves it as it is
    expect(core.services.bots.update(lead.id, { job: 'Runs the team' }).title).toBe('Team lead');
    expect('title' in core.services.bots.update(plain.id, { title: '' })).toBe(false);
    expect(core.services.system.info().botTitles).toBe(true);
    await core.stop();

    core = make();
    await core.start();
    expect(core.services.bots.list().filter((b) => b.name !== 'Appu').map((b) => [b.name, b.title])).toEqual([['Ada', 'Team lead'], ['Bo', undefined]]);
    await core.stop();
  });

  it('is in the bot\'s own instructions only when it has one', () => {
    expect(renderAgentInstructions(BotSchema.parse({ ...base, name: 'Ada', title: 'Team lead' }))).toContain('Your title on the team: **Team lead**');
    expect(renderAgentInstructions(BotSchema.parse({ ...base, name: 'Ada' }))).not.toContain('Your title on the team');
  });

  it('shapes a new bot\'s first-chat questions', () => {
    const titled = renderIntroPrompt(BotSchema.parse({ ...base, name: 'Ada', title: 'Team lead' }));
    expect(titled).toContain('fit your title on the team (Team lead) to them');
    expect(titled).toContain('mentioning your title on the team (Team lead)');
    expect(titled).not.toContain("What they'd like you for");
    // it has no job yet: it saves one from what it heard
    expect(titled).toContain('your job (one short line)');
    const both = renderIntroPrompt(BotSchema.parse({ ...base, name: 'Ada', job: 'Bookkeeping', title: 'Finance' }));
    expect(both).toContain('fit your job (Bookkeeping) and your title on the team (Finance) to them');
  });

  it('shows in list_bots; a bot sets its own at once, another bot\'s waits for the user', async () => {
    const core = make();
    await core.start();
    await core.services.providers.refresh();
    const bots = core.services.bots;
    const me = bots.create({ name: 'Cy', providerId: 'claude-code' } as Parameters<typeof bots.create>[0]);
    const other = bots.create({ name: 'Di', providerId: 'claude-code', title: 'Research' } as Parameters<typeof bots.create>[0]);
    const thread = core.services.threads.mainFor(me.id);
    const ctx = { botId: me.id, threadId: thread.id };
    const bridge = core.services.agentBridge;
    expect((await bridge.updateBot(ctx, undefined, { title: ' Team  lead ' })).bot.title).toBe('Team lead');
    const listed = bridge.listBots(ctx);
    expect(listed.find((b) => b.id === me.id)).toMatchObject({ title: 'Team lead', isYou: true });
    expect(listed.find((b) => b.id === other.id)).toMatchObject({ title: 'Research', isYou: false });
    let done = false;
    void bridge.updateBot(ctx, other.id, { title: 'Lead' }).then(() => { done = true; }, () => { done = true; });
    await new Promise((r) => setTimeout(r, 50));
    expect(done).toBe(false);
    expect(bots.require(other.id).title).toBe('Research');
    await core.stop();
  });
});
