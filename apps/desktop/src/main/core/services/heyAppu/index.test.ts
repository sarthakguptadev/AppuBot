import { afterEach, describe, expect, it, vi } from 'vitest';
import { HeyAppuSettingsSchema, type HeyAppuAnswer, type HeyAppuSettings, type HeyAppuState } from '@appubot/protocol';
import type { CoreCtx } from '../../context';
import { silentLogger } from '../../util';
import { ActorLeaseHolder } from '../actorLease';
import type { HelperTransport } from '../nativeHelper';
import type { Decider } from './contracts';
import { ScriptedPlanner } from './fakes';
import { MacHeyAppuHelper } from './helper';
import { createHeyAppu, runHeyAppu } from './index';
import { DemoPlanner } from './models/demo';

type Call = { cmd: string; params: Record<string, unknown> };

/** The Swift helper's side of the pipe: a screen with a search field, and an app that answers each step. */
function fakePipe() {
  const calls: Call[] = [];
  const listeners = new Set<(ev: Record<string, unknown>) => void>();
  let seq = 0;
  const frame = (changed: boolean) => {
    seq++;
    for (const l of listeners) l({
      event: 'heyappu', kind: 'frame',
      meta: { seq, width: 1280, height: 800, captured_at: Date.now(), display_id: 1, origin: { x: 0, y: 0 }, scale: 1, windows: 1, ...(changed ? { changed_rect: { x: 0, y: 0, w: 400, h: 300 } } : {}) },
      jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64'),
    });
  };
  /* the helper keeps the highest stop generation it was told for as long as it runs, across sessions */
  let floor = 0;
  const answers: Record<string, (p: Record<string, unknown>) => unknown> = {
    ha_release: (p) => { floor = Math.max(floor, Number(p.gen)); return {}; },
    ha_stream_start: () => { setTimeout(() => frame(false), 1); return {}; },
    frontmost_app: () => ({ pid: 42, name: 'Safari', bundle_id: 'com.apple.Safari' }),
    ha_elements: (p) => ({
      id: `t${String(p.frame_seq)}`, app: { pid: 42, name: 'Safari' },
      rows: [
        { n: 1, role: 'button', title: 'Back', enabled: true, layer: 'window', x: 12, y: 40, w: 28, h: 28 },
        { n: 3, role: 'searchfield', label: 'Search', enabled: true, layer: 'window', x: 400, y: 40, w: 480, h: 30 },
      ],
    }),
    ha_send: (p) => {
      if (Number(p.gen) < floor) throw Object.assign(new Error('a stop came after this line was made'), { code: 'stopped' });
      setTimeout(() => frame(true), 1);
      return { ok: true, route: 'ax', at: Date.now() };
    },
  };
  const transport: HelperTransport = {
    async request<T>(cmd: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push({ cmd, params });
      return (answers[cmd]?.(params) ?? {}) as T;
    },
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    close() {},
  };
  return { transport, calls, sent: () => calls.filter((c) => c.cmd === 'ha_send').map((c) => c.params.line as Record<string, unknown>) };
}

async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ready(); i++) await new Promise((done) => setTimeout(done, 5));
  if (!ready()) throw new Error('timed out waiting');
}

const decider: Decider = {
  name: 'test',
  async decide(questions): Promise<HeyAppuAnswer[]> {
    return questions.map((q) => (q.name === 'risk' ? { name: 'risk', score: 0, levels: 5 } : { name: q.name, probability: 0.9 }));
  },
};

function core(heyAppu: Partial<HeyAppuSettings> = {}) {
  let settings = { heyAppu: HeyAppuSettingsSchema.parse({ enabled: true, consent: [{ company: 'Anthropic', at: 1 }], ...heyAppu }) };
  const events: Array<{ event: string; payload: unknown; leased: boolean }> = [];
  const actors = new ActorLeaseHolder(90_000);
  const ctx = {
    s: {
      settings: { get: () => settings, update: (patch: object) => { settings = { ...settings, ...patch }; return settings; } },
      computer: { actors },
    },
    bus: { emit: (event: string, payload: unknown) => events.push({ event, payload, leased: !!actors.holder() }) },
    deps: {},
  } as unknown as CoreCtx;
  return { ctx, events, settings: () => settings.heyAppu, states: () => events.filter((e) => e.event === 'heyAppu.state').map((e) => e.payload as HeyAppuState) };
}

describe('Hey Appu put together', () => {
  it('runs an instant command through the real matcher, gate and helper', async () => {
    const pipe = fakePipe();
    const c = core();
    const session = createHeyAppu(c.ctx, { helper: new MacHeyAppuHelper(pipe.transport), platform: 'mac', models: { resolve: async () => ({ planners: [], decider }) } });
    session.start('scroll down', 'voice', { x: 640, y: 400 });
    await session.settled();
    expect(pipe.sent()).toEqual([{ verb: 'scroll', at: { x: 640, y: 400 }, dx: 0, dy: expect.any(Number) }]);
    expect(c.states().at(-1)).toMatchObject({ status: 'done', instant: expect.any(String) });
    expect(pipe.calls.map((x) => x.cmd)).toEqual(expect.arrayContaining(['ha_tap_start', 'ha_stream_start', 'ha_send', 'ha_stream_stop', 'ha_tap_stop']));
  });

  it('plans with the real grammar, reads the frame\'s element table, and acts on its rows', async () => {
    const pipe = fakePipe();
    const c = core();
    const model = new ScriptedPlanner(['type #3 "flights to goa"\npress return\ndone "Searched"\n'], 'haiku', 'Haiku', 'Anthropic');
    const session = createHeyAppu(c.ctx, { helper: new MacHeyAppuHelper(pipe.transport), platform: 'mac', models: { resolve: async () => ({ planners: [model], decider }) } });
    session.start('search for flights to goa', 'typed');
    await until(() => session.get().status === 'asking');
    /* Return with no focus report from the helper asks first (the gate's unknown-focus floor) */
    expect(session.get().confirm).toMatchObject({ summary: 'Press Return', reason: 'unknown-focus' });
    session.confirm(session.get().confirm!.confirmId, true);
    await session.settled();
    expect(model.requests[0]?.text).toMatch(/#3 .*Search/);
    expect(pipe.calls.find((x) => x.cmd === 'ha_send')?.params).toMatchObject({ element: { table: 't1', n: 3 }, line: { verb: 'elType', text: 'flights to goa' } });
    expect(pipe.sent().map((l) => l.verb)).toEqual(['elType', 'press']);
    expect(c.states().at(-1)).toMatchObject({ status: 'done', result: { status: 'done' } });
  });

  it('acts in a new session after an old one was put away, on the same helper', async () => {
    const pipe = fakePipe();
    const models = { resolve: async () => ({ planners: [], decider }) };
    const first = createHeyAppu(core().ctx, { helper: new MacHeyAppuHelper(pipe.transport, { genBase: Date.now() }), platform: 'mac', models });
    first.start('scroll down', 'voice', { x: 640, y: 400 });
    await first.settled();
    first.dispose();
    await new Promise((r) => setTimeout(r, 5));
    const c = core();
    const second = createHeyAppu(c.ctx, { helper: new MacHeyAppuHelper(pipe.transport, { genBase: Date.now() }), platform: 'mac', models });
    second.start('scroll down', 'voice', { x: 640, y: 400 });
    await second.settled();
    expect(pipe.sent()).toHaveLength(2);
    expect(c.states().at(-1)).toMatchObject({ status: 'done' });
  });

  it('runs the Demo model alone and only as a dry run, whatever the mode', async () => {
    for (const mode of ['background', 'drive', 'guide'] as const) {
      const pipe = fakePipe();
      const c = core({ mode, driveAllowed: true });
      const real = new ScriptedPlanner(['click 10 10\ndone\n'], 'haiku', 'Haiku', 'Anthropic');
      const session = createHeyAppu(c.ctx, { helper: new MacHeyAppuHelper(pipe.transport), platform: 'mac', models: { resolve: async () => ({ planners: [new DemoPlanner(), real], decider }) } });
      session.start('show me', 'typed');
      await session.settled();
      expect(pipe.sent()).toEqual([]);
      expect(real.requests).toHaveLength(0);
      const planned = c.events.filter((e) => e.event === 'heyAppu.state' && (e.payload as HeyAppuState).screenTo && !(e.payload as HeyAppuState).result);
      expect(planned.length).toBeGreaterThan(0);
      expect(planned.every((e) => (e.payload as HeyAppuState).mode === 'dry-run' && !e.leased)).toBe(true);
      expect(planned[0]!.payload).toMatchObject({ screenTo: 'This computer' });
      const last = c.states().at(-1)!;
      expect(last).toMatchObject({ status: 'done', result: { status: 'done' } });
      expect(last.steps.map((x) => [x.verb, x.state])).toEqual([['move', 'done'], ['click', 'done']]);
    }
  });

  it('asks for consent and saves it to Settings', async () => {
    const pipe = fakePipe();
    const c = core({ consent: [] });
    const model = new ScriptedPlanner(['say "hi"\n'], 'haiku', 'Haiku', 'Anthropic');
    const session = createHeyAppu(c.ctx, { helper: new MacHeyAppuHelper(pipe.transport), platform: 'mac', models: { resolve: async () => ({ planners: [model], decider }) } });
    session.start('hello', 'typed');
    await until(() => session.get().status === 'asking');
    session.consent('Anthropic', true);
    await session.settled();
    expect(c.settings().consent.map((x) => x.company)).toEqual(['Anthropic']);
    expect(model.requests).toHaveLength(1);
  });
});

describe('Hey Appu hands over', () => {
  it('gives a job named for a bot to its chat, marked from Hey Appu, and leaves AppuBot behind when its turn ends', async () => {
    const { ctx, states } = core();
    const sent: Array<{ p: Record<string, unknown>; via: string; o: Record<string, unknown> }> = [];
    const behind: string[] = [];
    const warmed: string[] = [];
    Object.assign(ctx.s, {
      bots: { list: () => [{ id: 'b1', name: 'Ledger' }, { id: 'b2', name: 'Scout' }] },
      threads: { list: () => [{ id: 't2', botId: 'b2', source: 'desktop', createdAt: 1, lastActiveAt: 5 }, { id: 't1', botId: 'b1', source: 'desktop', createdAt: 1, lastActiveAt: 2 }] },
      chat: {
        send: (p: Record<string, unknown>, via: string, o: Record<string, unknown>) => { sent.push({ p, via, o }); return { userMessage: { threadId: `t-${String(p.botId)}` }, agentMessageId: 'a1' }; },
        warm: (botId: string) => warmed.push(botId),
      },
    });
    (ctx.s.computer as unknown as { stayBehind: (id: string) => void }).stayBehind = (id) => behind.push(id);
    const pipe = fakePipe();
    const session = createHeyAppu(ctx, { helper: new MacHeyAppuHelper(pipe.transport), platform: 'mac', models: { resolve: async () => ({ planners: [new ScriptedPlanner([])], decider }) } });
    await session.warm();
    expect(warmed).toEqual(['b2']);
    session.start('ask Ledger to file my receipts', 'voice');
    await session.settled();
    expect(sent).toEqual([{ p: { botId: 'b1', text: 'ask Ledger to file my receipts', attachments: [], images: [] }, via: 'desktop', o: expect.objectContaining({ waits: true, heyAppu: { origin: 'voice' } }) }]);
    expect(behind).toEqual(['a1']);
    expect(states().at(-1)).toMatchObject({ status: 'handed-off', handoff: { botId: 'b1', threadId: 't-b1' } });
    expect(pipe.sent()).toEqual([]);
    session.dispose();
  });
});

describe('Hey Appu on and off', () => {
  const platform = process.platform;
  afterEach(() => { Object.defineProperty(process, 'platform', { value: platform }); });

  function app(enabled: boolean, helper: HelperTransport | null) {
    let settings = { heyAppu: HeyAppuSettingsSchema.parse({ enabled }) };
    const listeners = new Set<() => void>();
    const s: Record<string, unknown> = {
      settings: {
        get: () => settings,
        update: (patch: object) => { settings = { ...settings, ...patch }; for (const l of listeners) l(); return settings; },
        onChange: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
      },
      computer: { actors: new ActorLeaseHolder(90_000), helper: () => helper },
    };
    const ctx = { s, bus: { emit: () => undefined }, deps: {}, log: silentLogger } as unknown as CoreCtx;
    const turn = (on: boolean) => (ctx.s.settings.update as (p: object) => void)({ heyAppu: { ...settings.heyAppu, enabled: on } });
    return { ctx, turn };
  }
  const models = () => ({ resolve: async () => ({ planners: [], decider }) });

  it('runs the session only while the switch is on', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const { ctx, turn } = app(false, fakePipe().transport);
    const stop = runHeyAppu(ctx, models);
    expect(ctx.s.heyAppu).toBeUndefined();
    turn(true);
    const session = ctx.s.heyAppu!;
    expect(session).toBeDefined();
    const dispose = vi.spyOn(session, 'dispose');
    turn(true);
    expect(ctx.s.heyAppu).toBe(session);
    turn(false);
    expect(dispose).toHaveBeenCalled();
    expect(ctx.s.heyAppu).toBeUndefined();
    turn(true);
    stop();
    expect(ctx.s.heyAppu).toBeUndefined();
  });

  it('tells the islands as it turns on and off, so a talk key pressed right after is heard', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const { ctx, turn } = app(false, fakePipe().transport);
    const sent: { enabled: boolean }[] = [];
    (ctx as unknown as { bus: { emit: (e: string, p: unknown) => void } }).bus.emit = (e, payload) => { if (e === 'heyAppu.state') sent.push(payload as { enabled: boolean }); };
    const stop = runHeyAppu(ctx, models);
    expect(sent).toEqual([]);
    turn(true);
    expect(sent.at(-1)?.enabled).toBe(true);
    turn(false);
    expect(sent.at(-1)?.enabled).toBe(false);
    stop();
  });

  it('stays off without the Mac helper', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    expect((() => { const { ctx } = app(true, null); runHeyAppu(ctx, models); return ctx.s.heyAppu; })()).toBeUndefined();
    Object.defineProperty(process, 'platform', { value: 'freebsd' });
    expect((() => { const { ctx } = app(true, fakePipe().transport); runHeyAppu(ctx, models); return ctx.s.heyAppu; })()).toBeUndefined();
  });

  it.each(['win32', 'linux'])('runs on %s over the desktop helper, and not without its host', (os) => {
    Object.defineProperty(process, 'platform', { value: os });
    const bare = app(true, null);
    runHeyAppu(bare.ctx, models);
    expect(bare.ctx.s.heyAppu).toBeUndefined();
    const { ctx, turn } = app(true, null);
    (ctx.deps as unknown as Record<string, unknown>).heyAppuDesktop = {
      screen: { displays: () => [], pointer: () => ({ x: 0, y: 0 }) },
      hooks: { available: async () => ({ ok: false, reason: 'none' }) },
    };
    (ctx.s as unknown as Record<string, unknown>).computer = { ...(ctx.s.computer as object), cuaCall: async () => null };
    const stop = runHeyAppu(ctx, models);
    expect(ctx.s.heyAppu?.get().enabled).toBe(true);
    turn(false);
    expect(ctx.s.heyAppu).toBeUndefined();
    stop();
  });
});
