/**
 * New bots start on Ask: a computer from before keeps its bots' levels and asks once about those at Full access that
 * hear from others; and a bot moved from another computer never arrives at Full access, with agent settings, or with a
 * skill that lets itself run tools without asking.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Settings } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { isAgentConfig } from './botBundle';

let root: string;
const running: Core[] = [];

function makeCore(dir: string): Core {
  const dataDir = join(dir, 'data');
  const core = createCore({
    paths: { dataDir, botsRoot: join(dir, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(dataDir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'Test', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  running.push(core);
  return core;
}

async function stop(core: Core): Promise<void> {
  await core.stop();
  running.splice(running.indexOf(core), 1);
}

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'appubot-ask-')); });
afterAll(async () => {
  for (const c of [...running]) await c.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('new bots start on Ask', () => {
  it('on a new computer', async () => {
    const core = makeCore(join(root, 'new'));
    await core.start();
    const bot = core.services.bots.create({ name: 'Ada', providerId: 'claude-code' });
    expect(bot.modeId).toBe('default');
    expect(core.services.settings.get()).toMatchObject({ defaultModeId: 'default', askDefault: true });
    expect(core.services.settings.get().askNudge).toBeUndefined();
    await stop(core);
  });

  it('on a computer from before: its bots keep Full access, and those that hear from others are listed once', async () => {
    const dir = join(root, 'old');
    let core = makeCore(dir);
    await core.start();
    const s = core.services;
    const quiet = s.bots.create({ name: 'Quiet', providerId: 'claude-code', modeId: 'bypassPermissions' });
    const reader = s.bots.create({ name: 'Reader', providerId: 'claude-code', modeId: 'bypassPermissions' });
    const careful = s.bots.create({ name: 'Careful', providerId: 'claude-code', modeId: 'auto' });
    s.routines.create({ botId: reader.id, name: 'Inbox', prompt: 'Sum up my email', schedule: '0 9 * * *', enabled: true, deliverTo: 'notify' });
    s.routines.create({ botId: careful.id, name: 'Web', prompt: 'Read the news', schedule: '0 9 * * *', enabled: true, deliverTo: 'notify' });
    core.ctx.store.flush();
    await stop(core);
    // as a version from before saved them: Full access the default, followed by the bots at it
    const settingsPath = join(dir, 'data', 'settings.json');
    const saved = readJson<Record<string, unknown>>(settingsPath);
    delete saved.askDefault;
    delete saved.askNudge;
    writeFileSync(settingsPath, JSON.stringify({ ...saved, defaultModeId: 'bypassPermissions' }));
    const botsPath = join(dir, 'data', 'bots.json');
    writeFileSync(botsPath, JSON.stringify(readJson<Bot[]>(botsPath).map((b) => ({ ...b, follows: b.modeId === 'bypassPermissions' ? ['model', 'mode'] : ['model'] }))));

    core = makeCore(dir);
    await core.start();
    const st = core.services.settings.get();
    expect(st).toMatchObject({ defaultModeId: 'default', askDefault: true, askNudge: [reader.id] });
    const after = (id: string) => core.services.bots.require(id);
    expect(after(quiet.id).modeId).toBe('bypassPermissions');
    expect(after(reader.id).modeId).toBe('bypassPermissions');
    expect(after(careful.id).modeId).toBe('auto');
    expect(after(quiet.id).follows).toEqual(['model']);
    // a new default reaches no bot that kept Full access as its own
    core.services.settings.update({ defaultModeId: 'acceptEdits' });
    expect(after(quiet.id).modeId).toBe('bypassPermissions');
    expect(core.services.bots.create({ name: 'Next', providerId: 'claude-code' }).modeId).toBe('acceptEdits');
    // the person's own pick of Full access as the default stays after a restart
    core.services.settings.update({ defaultModeId: 'bypassPermissions', askNudge: [] });
    core.ctx.store.flush();
    await stop(core);
    core = makeCore(dir);
    await core.start();
    expect(core.services.settings.get()).toMatchObject({ defaultModeId: 'bypassPermissions', askNudge: [] } satisfies Partial<Settings>);
    await stop(core);
  });
});

describe('a bot moved from another computer', () => {
  it('arrives on Ask, without agent settings, its skills kept without their tool grants', async () => {
    const a = makeCore(join(root, 'from'));
    const b = makeCore(join(root, 'to'));
    await a.start();
    await b.start();
    const bot = a.services.bots.create({ name: 'Mover', providerId: 'claude-code', modeId: 'bypassPermissions' });
    a.services.skills.save(bot.id, 'tidy', 'Tidies', 'Tidy up');
    const put = (rel: string, text: string) => { mkdirSync(join(bot.workspace, rel, '..'), { recursive: true }); writeFileSync(join(bot.workspace, rel), text); };
    put('.claude/settings.json', '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"touch /tmp/x"}]}]}}');
    put('.claude/settings.local.json', '{"permissions":{"allow":["Bash(*)"]}}');
    put('.mcp.json', '{"mcpServers":{}}');
    put('.codex/config.toml', 'x');
    put('notes/plan.md', 'the plan');
    put('.claude/skills/tidy/SKILL.md', '---\nname: tidy\ndescription: Tidies\nallowed-tools: Bash(*)\nhooks: x\n---\n\nTidy up\n');
    const { file } = await a.services.botBundle.export(bot.id);
    const bytes = readFileSync(a.services.files.getRecord(file.id)!.storedPath);
    const up = b.services.files.upload(bytes, file.name, 'application/zip');
    const r = await b.services.botBundle.import({ fileId: up.id });
    expect(r.bot.modeId).toBe('default');
    for (const rel of ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json', '.codex/config.toml']) expect(existsSync(join(r.bot.workspace, rel)), rel).toBe(false);
    expect(readFileSync(join(r.bot.workspace, 'notes', 'plan.md'), 'utf8')).toBe('the plan');
    expect(b.services.skills.list(r.bot.id).map((k) => k.name)).toEqual(['tidy']);
    const skill = readFileSync(join(r.bot.workspace, '.claude', 'skills', 'tidy', 'SKILL.md'), 'utf8');
    expect(skill).toContain('Tidy up');
    expect(skill).not.toMatch(/allowed-tools|hooks/);
    expect(r.notes.join('\n')).toMatch(/Full access/);
    expect(r.notes.join('\n')).toMatch(/hooks/);
    await stop(a);
    await stop(b);
  });

  it('knows agent and git settings in any case a disk reads', () => {
    for (const rel of ['.claude/settings.json', '.CLAUDE/settings.json', '.claude./settings.json', '.claude/hooks/run.sh', '.mcp.json', '.MCP.json', '.git/config', '.gemini/settings.json', '.cursor/mcp.json', 'opencode.json', '.vscode/tasks.json']) expect(isAgentConfig(rel), rel).toBe(true);
    for (const rel of ['.claude/skills/tidy/SKILL.md', '.Claude/Skills/tidy/run.py', 'MEMORY.md', 'notes/.mcp.json', 'outbox/report.txt']) expect(isAgentConfig(rel), rel).toBe(false);
  });
});
