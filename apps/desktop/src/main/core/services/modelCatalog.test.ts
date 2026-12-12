/**
 * Each agent's model catalog: a read opens one session, takes the model list and switches through the models to read
 * each one's own levels; running chats teach it too; what was read is kept on disk, its levels for that agent version.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentCatalog, Provider, SessionModel } from '@appubot/protocol';
import type { SessionInfo } from '@appubot/agent-runtime';
import type { CoreCtx } from '../context';
import { ModelCatalog } from './modelCatalog';

const lv = (...ids: string[]): SessionModel[] => ids.map((id) => ({ id, name: id }));
const LEVELS: Record<string, SessionModel[]> = { big: lv('low', 'medium', 'high', 'max'), small: [], mid: lv('low', 'high') };
const MODELS = [{ id: 'big', name: 'Big' }, { id: 'small', name: 'Small' }, { id: 'mid', name: 'Mid' }];

function setup(opts: { version?: string; failStart?: boolean; profiles?: string[]; failing?: string[]; threads?: unknown[]; noModels?: boolean; silent?: boolean; listed?: boolean; agentId?: string; hang?: boolean; switchMs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'appubot-catalog-'));
  const provider = { id: opts.agentId ?? 'agent', name: 'Agent', installed: true, enabled: true, version: opts.version ?? '1.0.0', authStatus: 'authenticated' } as Provider;
  const providers = [provider, ...(opts.profiles ?? []).map((id) => ({ ...provider, id }))];
  const sessions = new Map<string, SessionInfo>();
  const calls = { starts: 0, switches: [] as string[], closed: 0 };
  const info = (id: string, modelId: string): SessionInfo => ({
    id, providerId: 'agent', cwd: dir, modes: [], models: opts.noModels ? [] : MODELS, currentModelId: modelId, efforts: LEVELS[modelId]!, effortsModelId: modelId,
    ...(modelId === 'big' ? { currentEffortId: 'medium' } : {}),
    ...(opts.listed ? { modelsListed: true } : {}),
  } as unknown as SessionInfo);
  const runtime = {
    async createSession({ providerId }: { providerId: string }) {
      calls.starts++;
      // `hang`: an agent that never answers (only that a read began is looked at)
      if (opts.hang) return new Promise<SessionInfo>(() => undefined);
      if (opts.failStart || opts.failing?.includes(providerId)) throw new Error('Agent: Authentication required');
      // `silent`: a session that starts before its agent has sent any options
      const s = opts.silent ? { ...info('s' + calls.starts, 'big'), efforts: [], effortsModelId: undefined, currentEffortId: undefined } as unknown as SessionInfo : info('s' + calls.starts, 'big');
      sessions.set(s.id, s);
      return s;
    },
    // `switchMs`: how long a switch takes, on a clock the test holds (`vi.useFakeTimers`)
    async setModel(sid: string, modelId: string) { calls.switches.push(modelId); if (opts.switchMs) vi.advanceTimersByTime(opts.switchMs); const s = info(sid, modelId); sessions.set(sid, s); return s; },
    getSession: (sid: string) => sessions.get(sid),
    async closeSession() { calls.closed++; },
  };
  const events: [string, unknown][] = [];
  const ctx = {
    s: { providers: { list: () => providers }, threads: { list: () => opts.threads ?? [] } },
    runtime, paths: { dataDir: dir }, log: { warn() {}, info() {}, error() {} },
    bus: { emit: (name: string, v: unknown) => events.push([name, v]) },
  } as unknown as CoreCtx;
  return { dir, provider, ctx, calls, events, catalog: new ModelCatalog(ctx) };
}

const dirs: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

describe('model catalog', () => {
  it("reads every model's own levels in one session, and keeps them for the next launch", async () => {
    const t = setup();
    dirs.push(t.dir);
    await t.catalog.read('agent');
    const [c] = t.catalog.get(['agent']);
    // every other model is opened once, then the session goes back to the one it started on
    expect(t.calls).toMatchObject({ starts: 1, switches: ['small', 'mid', 'big'], closed: 1 });
    expect(c).toMatchObject({ providerId: 'agent', defaultModelId: 'big', refreshing: false });
    expect(c!.models.map((m) => [m.id, m.efforts?.map((e) => e.id), m.defaultEffort])).toEqual([
      ['big', ['low', 'medium', 'high', 'max'], 'medium'],
      ['small', [], undefined],
      ['mid', ['low', 'high'], undefined],
    ]);
    expect(t.events.some(([name]) => name === 'providers.catalog')).toBe(true);
    const again = new ModelCatalog(t.ctx).get(['agent'])[0]!;
    expect(again.models.find((m) => m.id === 'mid')?.efforts?.map((e) => e.id)).toEqual(['low', 'high']);
  });

  it('learns from a running chat: the levels its session reports replace those kept for that model', async () => {
    const t = setup();
    dirs.push(t.dir);
    await t.catalog.read('agent');
    t.catalog.learn({ providerId: 'agent', effortsModelId: 'mid', efforts: lv('low', 'medium', 'high') });
    expect(t.catalog.get(['agent'])[0]!.models.find((m) => m.id === 'mid')?.efforts?.map((e) => e.id)).toEqual(['low', 'medium', 'high']);
  });

  it('reads every level again on a refresh that was asked for, so one kept wrong does not stay', async () => {
    const t = setup();
    dirs.push(t.dir);
    await t.catalog.read('agent');
    t.catalog.learn({ providerId: 'agent', effortsModelId: 'mid', efforts: [] });
    expect(t.catalog.get(['agent'])[0]!.models.find((m) => m.id === 'mid')?.efforts).toEqual([]);
    // a stale read keeps what it has: only models with nothing known are opened
    await t.catalog.read('agent');
    expect(t.calls.switches).toEqual(['small', 'mid', 'big']);
    t.catalog.get(['agent'], 'force');
    await t.catalog.read('agent');
    expect(t.calls.switches).toEqual(['small', 'mid', 'big', 'small', 'mid', 'big']);
    expect(t.catalog.get(['agent'])[0]!.models.find((m) => m.id === 'mid')?.efforts?.map((e) => e.id)).toEqual(['low', 'high']);
  });

  it('a session that has not sent its options yet says nothing about its model: its levels stay unknown, not none', async () => {
    const t = setup({ silent: true });
    dirs.push(t.dir);
    await t.catalog.read('agent');
    const models = t.catalog.get(['agent'])[0]!.models;
    expect(models.find((m) => m.id === 'big')?.efforts).toBeUndefined();
    expect(models.find((m) => m.id === 'mid')?.efforts?.map((e) => e.id)).toEqual(['low', 'high']);
    // and a chat in that state teaches nothing
    t.catalog.learn({ providerId: 'agent', efforts: [] });
    expect(t.catalog.get(['agent'])[0]!.models.find((m) => m.id === 'mid')?.efforts?.map((e) => e.id)).toEqual(['low', 'high']);
  });

  it("does not switch through the models of an agent that lists them in its session: only the model it starts on is known", async () => {
    const t = setup({ listed: true });
    dirs.push(t.dir);
    await t.catalog.read('agent');
    expect(t.calls.switches).toEqual([]);
    const models = t.catalog.get(['agent'])[0]!.models;
    expect(models.map((m) => [m.id, m.efforts?.map((e) => e.id)])).toEqual([['big', ['low', 'medium', 'high', 'max']], ['small', undefined], ['mid', undefined]]);
    // a chat that runs another model teaches its levels
    t.catalog.learn({ providerId: 'agent', effortsModelId: 'mid', efforts: lv('low', 'high') });
    expect(t.catalog.get(['agent'])[0]!.models.find((m) => m.id === 'mid')?.efforts?.map((e) => e.id)).toEqual(['low', 'high']);
  });

  it("drops the levels read from another version of the agent, keeping its models until it's read again", async () => {
    const t = setup();
    dirs.push(t.dir);
    await t.catalog.read('agent');
    t.provider.version = '2.0.0';
    const c = t.catalog.get(['agent'])[0]!;
    expect(c.models.map((m) => m.id)).toEqual(['big', 'small', 'mid']);
    expect(c.models.every((m) => m.efforts === undefined)).toBe(true);
  });

  it('before any read (a fresh install) or after a failed one, levels are not taken as none: the known ones stand in', async () => {
    const chat = { providerId: 'agent', models: MODELS, efforts: [], modes: [], updatedAt: 1 };
    const fresh = setup({ threads: [chat] });
    dirs.push(fresh.dir);
    expect(fresh.catalog.get(['agent'])[0]!.models.map((m) => [m.id, m.efforts])).toEqual([['big', undefined], ['small', undefined], ['mid', undefined]]);
    const failing = setup({ failStart: true, threads: [chat] });
    dirs.push(failing.dir);
    await failing.catalog.read('agent');
    const c = failing.catalog.get(['agent'])[0]!;
    expect(c.error).toBe('Agent: Authentication required');
    expect(c.models.every((m) => m.efforts === undefined)).toBe(true);
  });

  it("a profile that can't be read (a used-up account) or isn't read yet shows the levels another profile of the agent read", async () => {
    const chat = { providerId: 'agent@used', models: MODELS, efforts: [], modes: [], updatedAt: 1 };
    const t = setup({ profiles: ['agent@used', 'agent@new'], failing: ['agent@used'], threads: [chat] });
    dirs.push(t.dir);
    await t.catalog.read('agent');
    await t.catalog.read('agent@used');
    const levels = (id: string) => t.catalog.get([id])[0]!.models.map((m) => [m.id, m.efforts?.map((e) => e.id)]);
    expect(levels('agent@used')).toEqual([['big', ['low', 'medium', 'high', 'max']], ['small', []], ['mid', ['low', 'high']]]);
    expect(t.catalog.get(['agent@new'])[0]!.models).toEqual([]);
    // only levels read from the same version of the agent are borrowed
    for (const p of t.ctx.s.providers.list()) p.version = '2.0.0';
    expect(levels('agent@used').every(([, e]) => e === undefined)).toBe(true);
  });

  it('never keeps an empty list: what was kept stays, and the next picker reads the agent again', async () => {
    const t = setup({ noModels: true, profiles: ['grok'] });
    dirs.push(t.dir);
    await t.catalog.read('agent');
    expect(t.catalog.get(['agent'])[0]).toMatchObject({ models: [], checkedAt: 0 });
    expect(t.calls.starts).toBe(1);
    t.catalog.get(['agent'], 'stale');
    expect(t.calls.starts).toBe(2);
    // an agent known to offer models shows those, with the known levels, until it lists its own
    await t.catalog.read('grok');
    const grok = t.catalog.get(['grok'])[0]!;
    expect(grok.models.map((m) => [m.id, m.name, m.efforts])).toEqual([['grok-4.6', 'Grok 4.6', undefined], ['grok-4.5', 'Grok 4.5', undefined]]);
  }, 30_000);

  it('reads again a catalog kept empty (by an earlier version), however fresh', async () => {
    const t = setup();
    dirs.push(t.dir);
    writeFileSync(join(t.dir, 'model-catalog.json'), JSON.stringify({ v: 1, agents: { agent: { version: '1.0.0', checkedAt: Date.now(), models: [], modes: [], levels: {} } } }));
    t.catalog.get(['agent'], 'stale');
    expect(t.calls.starts).toBe(1);
  });

  it('says why a read failed, and reads only a stale catalog again unless forced', async () => {
    const failing = setup({ failStart: true });
    dirs.push(failing.dir);
    await failing.catalog.read('agent');
    expect(failing.catalog.get(['agent'])[0]).toMatchObject({ models: [], error: 'Agent: Authentication required' });

    const t = setup();
    dirs.push(t.dir);
    await t.catalog.read('agent');
    t.catalog.get(['agent'], 'stale');
    expect(t.calls.starts).toBe(1);
    t.catalog.get(['agent'], 'force');
    expect(t.calls.starts).toBe(2);
  });

  it("keeps what a chat's session states for its model beside the levels, as that model's options", async () => {
    const t = setup();
    dirs.push(t.dir);
    await t.catalog.read('agent');
    const style = { id: 'style', label: 'Style', type: 'select' as const, options: [{ id: 'brief', label: 'Brief' }, { id: 'full', label: 'Full' }], currentValue: 'brief' };
    const mode = { id: '_appubot/session-mode', label: 'Mode', type: 'select' as const, role: 'mode' as const, options: [{ id: 'ask', label: 'Ask' }], currentValue: 'ask' };
    const thought = { id: 'thought_level', label: 'Thinking', type: 'select' as const, role: 'reasoning' as const, options: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }], currentValue: 'low' };
    const options = (c: ModelCatalog, id: string) => c.get(['agent'])[0]!.models.find((m) => m.id === id)?.capabilities?.optionDescriptors?.map((d) => d.id);
    t.catalog.learn({ providerId: 'agent', currentModelId: 'mid', effortsModelId: 'mid', efforts: lv('low', 'high'), optionDescriptors: [mode, thought, style], modelOptionIds: ['thought_level', 'style'] });
    // its levels stay the one reasoning option, and the agent's own mode is the permission picker's
    expect(options(t.catalog, 'mid')).toEqual(['effort', 'style']);
    expect(options(t.catalog, 'big')).toEqual(['effort']);
    expect(t.events.filter(([name]) => name === 'providers.catalog').length).toBeGreaterThan(1);
    // kept through the next read, and for the next launch
    await t.catalog.read('agent');
    expect(options(t.catalog, 'mid')).toEqual(['effort', 'style']);
    expect(options(new ModelCatalog(t.ctx), 'mid')).toEqual(['effort', 'style']);
    // options read from another version of the agent are not this one's
    t.provider.version = '2.0.0';
    expect(options(new ModelCatalog(t.ctx), 'mid') ?? []).not.toContain('style');
  });

  it('tells the pickers each model\'s levels as they are read, not all at the end', async () => {
    vi.useFakeTimers();
    const t = setup({ switchMs: 500 });
    dirs.push(t.dir);
    await t.catalog.read('agent');
    const told = t.events.filter(([name]) => name === 'providers.catalog').map(([, v]) => (v as AgentCatalog[])[0]!);
    const known = (c: AgentCatalog) => c.models.filter((m) => m.efforts !== undefined).map((m) => m.id);
    // as the read begins, after each model opened, and when it is done
    expect(told.map((c) => c.refreshing)).toEqual([true, true, true, false]);
    expect(known(told[1]!)).toEqual(['big', 'small']);
    expect(known(told[2]!)).toEqual(['big', 'small', 'mid']);
    expect(known(told[3]!)).toEqual(['big', 'small', 'mid']);
  });

  it("reads OpenCode again within the five minutes when its last read didn't get to every model's levels", () => {
    vi.useFakeTimers();
    const kept = (agentId: string, agoMs: number, levels: Record<string, unknown>) => {
      const t = setup({ agentId, hang: true });
      dirs.push(t.dir);
      writeFileSync(join(t.dir, 'model-catalog.json'), JSON.stringify({ v: 1, agents: { [agentId]: { version: '1.0.0', checkedAt: Date.now() - agoMs, models: MODELS, modes: [], levels } } }));
      t.catalog.get([agentId], 'stale');
      return t.calls.starts;
    };
    const all = { big: { efforts: LEVELS.big }, small: { efforts: [] }, mid: { efforts: LEVELS.mid } };
    const some = { big: { efforts: LEVELS.big } };
    expect(kept('opencode', 90_000, some)).toBe(1);
    // not at once, not when every model was read, and not an agent whose models say nothing when opened
    expect(kept('opencode', 30_000, some)).toBe(0);
    expect(kept('opencode', 90_000, all)).toBe(0);
    expect(kept('agent', 90_000, some)).toBe(0);
  });
});
