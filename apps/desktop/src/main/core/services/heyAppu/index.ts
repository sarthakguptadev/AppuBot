/**
 * Hey Appu put together: the session over the real parts. The helper (macOS: the Swift helper over its pipe; Windows
 * and Linux: `desktop/helper.ts` over Electron, the global hooks, Cua, and on Windows the UI Automation reader), frames and element tables
 * from its stream, the gate, the grammar and instant commands, the agent cursor, the draw layer (the `heyAppu.draw`
 * event), the one-actor lease shared with the bots, Private mode's app, and the person's models. Element tables are
 * read from the helper when a turn asks for the frame's table; held frames come from its events.
 * Requests are routed (route.ts): long jobs go to a bot through `chat.send`, and the bot's turn leaves AppuBot behind.
 */
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnCommand } from '@appubot/agent-runtime';
import { HEY_APPU_SETTINGS_DEFAULTS, VoiceSttModelId, heyAppuIdle, isCloudHearer, speechModelFor, type HeyAppuPlatform, type HeyAppuSettings } from '@appubot/protocol';
import type { CoreCtx } from '../../context';
import type { Clock, ElementStore, HeyAppuHelper, ModelResolver } from './contracts';
import { HeyAppuCursor } from './cursor';
import { DesktopHeyAppuHelper } from './desktop/helper';
import { UIA_READER_PS, UiaReader } from './desktop/uia';
import { HeyAppuElements } from './elements';
import { HeyAppuFrames, type FrameImages } from './frames';
import { createGate } from './gate';
import { createLineParser } from './grammar';
import { MacHeyAppuHelper } from './helper';
import { matchInstant } from './instant';
import { coreModelDeps } from './models/fromCore';
import { HeyAppuModels, plannerFor, THIS_COMPUTER } from './models';
import { resolvePrivateApp, type RunningApps } from './private';
import { heyAppuOutsideFor, type HeyAppuRecords } from './records';
import { HeyAppuRouter } from './route';
import { HeyAppuSession } from './session';
import { HeyAppuLive } from './live/call';

export interface HeyAppuParts {
  /** this computer's helper (`runHeyAppu` picks it per system); with `runningApps`, Private mode can find its app */
  helper: HeyAppuHelper & Partial<RunningApps>;
  platform: HeyAppuPlatform;
  models: ModelResolver;
  /** crops for `inspect` and `copy` (Electron's nativeImage in the app) */
  images?: FrameImages;
  clock?: Clock;
  /** memory, notes, routines and the history, and the outside agents' side (records.ts); absent: none kept */
  records?: HeyAppuRecords;
}

/** how long a turn waits for the helper to read the frame's element table (ms) */
const TABLE_WAIT_MS = 1_500;

/** The agent cursor's look while Hey Appu works: AppuBot's own orange circle. */
const LOOK = { figure: 'circle' as const, color: '#F58056', seed: 0.5 };

export function createHeyAppu(ctx: CoreCtx, parts: HeyAppuParts): HeyAppuSession {
  const clock = parts.clock ?? { now: () => Date.now() };
  const settings = (): HeyAppuSettings => ctx.s.settings.get().heyAppu ?? HEY_APPU_SETTINGS_DEFAULTS;
  const { helper } = parts;
  const frames = new HeyAppuFrames({ clock, ...(parts.images ? { images: parts.images } : {}) });
  const tables = new HeyAppuElements();
  helper.on((e) => {
    if (e.kind === 'held') frames.hold(e.reason, e.since);
    else if (e.kind === 'released') frames.release(e.at);
  });
  /* a turn's table is read from the helper the first time it's asked for; the session's own look-ups only read what's there */
  const elements: ElementStore = {
    push: (t) => tables.push(t),
    row: (id, n) => tables.row(id, n),
    render: (t) => tables.render(t),
    async forFrame(seq, timeoutMs, signal) {
      const have = await tables.forFrame(seq, 0, signal);
      if (have || timeoutMs <= 0) return have;
      const read = await helper.elements(undefined, seq, tables.latest()).catch(() => undefined);
      if (read) tables.push(read);
      return tables.forFrame(seq, Math.min(timeoutMs, TABLE_WAIT_MS), signal);
    },
  };
  const host = ctx.deps.agentCursor;
  const apps = helper.runningApps ? (helper as RunningApps) : undefined;
  const router = new HeyAppuRouter({
    bots: () => ctx.s.bots.list(),
    defaultBot: () => settings().defaultBot,
    recentBot: () => recentBot(ctx),
    decider: async () => (await parts.models.resolve()).decider,
    send: (botId, text, o) => {
      const sent = ctx.s.chat.send({ botId, text, attachments: [], images: [] }, 'desktop', { preface: o.preface, waits: true, heyAppu: { origin: o.origin } });
      return { threadId: sent.userMessage.threadId, agentMessageId: sent.agentMessageId };
    },
    warm: (botId) => { try { ctx.s.chat.warm(botId, undefined, { session: true }); } catch (e) { ctx.log.warn('hey appu: the bot did not warm', String(e)); } },
    stayBehind: (id) => ctx.s.computer.stayBehind(id),
  });
  if (parts.records && apps) parts.records.runningApps = () => apps.runningApps();
  if (parts.records) heyAppuOutsideFor(ctx, parts.records, {
    createParser: createLineParser,
    elements,
    models: (planner) => (planner ? new HeyAppuModels({ ...coreModelDeps(ctx), settings: () => ({ ...settings(), planner }) }) : parts.models),
    local: async (pick) => {
      const got = await plannerFor(pick, coreModelDeps(ctx));
      if (!('model' in got)) return false;
      got.model.close();
      return got.model.company === THIS_COMPUTER;
    },
  });
  const session: HeyAppuSession = new HeyAppuSession({
    ...parts.records?.hooks(),
    clock,
    platform: parts.platform,
    settings,
    emit: (event: 'heyAppu.state' | 'heyAppu.safety', payload: unknown) => ctx.bus.emit(event, payload as never),
    helper,
    frames,
    elements,
    gate: createGate(),
    models: parts.models,
    createParser: createLineParser,
    matchInstant,
    lease: ctx.s.computer.actors,
    ...(host ? { cursor: new HeyAppuCursor({ host, look: () => LOOK, reduced: () => false }) } : {}),
    draw: { show: (e) => ctx.bus.emit('heyAppu.draw', e) },
    ...(apps ? { resolvePrivate: (setting: string) => resolvePrivateApp(apps, setting) } : {}),
    agree: (company) => {
      const h = settings();
      ctx.s.settings.update({ heyAppu: { ...h, consent: [...h.consent.filter((c) => c.company !== company), { company, at: Date.now() }] } });
    },
    route: router,
    handoff: async (text, to) => router.handoff(text, to, session.get().request?.origin === 'voice' ? 'voice' : 'typed'),
    voiceLocal: () => !isCloudHearer(ctx.s.settings.get().voice?.hearWith),
    speech: () => heyAppuSpeech(ctx),
    log: ctx.log,
  });
  return session;
}

/**
 * The speech model Hey Appu hears with: the one picked in Settings › Hey Appu, else one downloaded that hears the
 * system's language, else the one to download for it (it downloads on first use, the island showing how far).
 */
export function heyAppuSpeech(ctx: CoreCtx): VoiceSttModelId | undefined {
  // a computer with no voice service (a test's) hears nothing
  const voice = ctx.s.voice as CoreCtx['s']['voice'] | undefined;
  if (!voice?.hears()) return undefined;
  const picked = VoiceSttModelId.safeParse(ctx.s.settings.get().heyAppu?.speech);
  if (picked.success) return picked.data;
  const models = voice.status().models;
  return speechModelFor(ctx.deps.systemLanguage?.() ?? 'en', (id) => models.find((m) => m.id === id)?.phase === 'ready');
}

/** Hey Appu's speech model starts downloading as it turns on, so the first press finds it there (the island shows how far). */
function fetchSpeech(ctx: CoreCtx): void {
  try {
    if (isCloudHearer(ctx.s.settings.get().voice?.hearWith)) return;
    const speech = heyAppuSpeech(ctx);
    if (!speech || ctx.s.voice.status().models.find((m) => m.id === speech)?.phase !== 'missing') return;
    ctx.s.voice.download(speech);
    ctx.log.info('hey appu: downloading its speech model', { speech });
  } catch (e) {
    ctx.log.warn('hey appu: its speech model did not start downloading', String(e));
  }
}

/** The bot the person talked to last: the one whose chat was active most recently, leaving out groups and Telegram chats. */
function recentBot(ctx: CoreCtx): string | undefined {
  let best: { botId: string; at: number } | undefined;
  for (const t of ctx.s.threads.list({ limit: 100 })) {
    if (t.source === 'group' || t.source === 'channel') continue;
    const at = t.lastActiveAt ?? t.createdAt;
    if (!best || at > best.at) best = { botId: t.botId, at };
  }
  return best?.botId;
}

/** Windows' UI Automation reader, its script written to the temp folder once. */
function uiaReader(): UiaReader {
  const scriptPath = join(tmpdir(), `appubot-heyappu-uia-${process.pid}.ps1`);
  writeFileSync(scriptPath, UIA_READER_PS, 'utf8');
  const exe = join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new UiaReader((cmd, args) => spawnCommand(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'] }), { exe, scriptPath });
}

/** This computer's helper, or undefined where Hey Appu can't run (yet). */
function helperFor(ctx: CoreCtx, clock: Clock): { helper: HeyAppuHelper & Partial<RunningApps>; platform: HeyAppuPlatform; close?: () => void } | undefined {
  if (process.platform === 'darwin') {
    const transport = ctx.s.computer.helper();
    return transport ? { helper: new MacHeyAppuHelper(transport, { clock, genBase: Date.now() }), platform: 'mac' } : undefined;
  }
  const host = ctx.deps.heyAppuDesktop;
  if (process.platform === 'win32' && host) {
    const uia = uiaReader();
    const helper = new DesktopHeyAppuHelper({ platform: 'windows', host, cua: () => ctx.s.computer.cuaCall(), uia, clock });
    return { helper, platform: 'windows', close: () => { helper.close(); uia.stop(); } };
  }
  if (process.platform === 'linux' && host) {
    const helper = new DesktopHeyAppuHelper({ platform: 'linux', host, cua: () => ctx.s.computer.cuaCall(), clock });
    return { helper, platform: 'linux', close: () => helper.close() };
  }
  return undefined;
}

/**
 * Runs Hey Appu while it's on in Settings, where this computer has a helper for it (macOS: the Swift helper;
 * Windows and Linux: the desktop helper): the session starts when the switch turns on and is put away when it turns off.
 * Returns the stop for shutdown.
 */
export function runHeyAppu(ctx: CoreCtx, models: () => ModelResolver, records?: () => HeyAppuRecords): () => void {
  let close: (() => void) | undefined;
  const put = (): void => {
    ctx.s.heyAppuLive?.dispose();
    ctx.s.heyAppuLive = undefined;
    ctx.s.heyAppu?.dispose();
    ctx.s.heyAppu = undefined;
    close?.();
    close = undefined;
  };
  const sync = (): void => {
    const on = !!ctx.s.settings.get().heyAppu?.enabled;
    if (on && !ctx.s.heyAppu) {
      const clock = { now: () => Date.now() };
      const got = helperFor(ctx, clock);
      if (!got) { ctx.log.warn('hey appu: on, but this computer has no helper for it yet'); return; }
      close = got.close;
      ctx.s.heyAppu = createHeyAppu(ctx, { helper: got.helper, platform: got.platform, clock, models: models(), ...(records ? { records: records() } : {}), ...(ctx.deps.heyAppuImages ? { images: ctx.deps.heyAppuImages } : {}) });
      ctx.s.heyAppuLive = new HeyAppuLive({ session: ctx.s.heyAppu, calls: ctx.s.liveCall, platform: got.platform, ...(ctx.deps.heyAppuImages ? { images: ctx.deps.heyAppuImages } : {}), log: ctx.log });
      fetchSpeech(ctx);
      ctx.log.info('hey appu: on');
      // the islands read the state once as they connect: they hear it is on now
      ctx.bus.emit('heyAppu.state', ctx.s.heyAppu.get());
    } else if (!on && ctx.s.heyAppu) {
      put();
      ctx.log.info('hey appu: off');
      const h = ctx.s.settings.get().heyAppu;
      ctx.bus.emit('heyAppu.state', heyAppuIdle(false, h?.mode));
    }
  };
  sync();
  const off = ctx.s.settings.onChange(sync);
  return () => {
    off();
    put();
  };
}
