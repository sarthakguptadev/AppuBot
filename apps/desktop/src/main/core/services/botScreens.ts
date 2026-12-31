/**
 * Your AppuBot computer: every bot gets a screen of its own (a display of its own on the computer, with its own
 * pointer and keyboard focus), so several bots use their computers at the same time instead of taking turns on the
 * one screen. The host (`CoreDeps.botScreens`: the cloud gateway's displays) starts and stops the displays; this
 * decides which screen a bot's computer use goes to, and when a screen sleeps.
 *
 * - A bot's first computer step starts its screen (or a viewer opening it does), and that bot's steps go to its own
 *   ComputerService from then on: its own Take control, no turns with other bots.
 * - There is no cap: every bot gets its screen. One that can't start (the host says why in the log, say the memory ran
 *   out) leaves the bot on the computer's own screen for that turn, taking turns there as every bot did before. A
 *   turn that started on the computer's own screen stays there until it ends, so its windows don't move away from it
 *   mid-task.
 * - A screen nobody used for SCREEN_SLEEP_MS (no step, no turn on it, nobody in control or watching) sleeps: its
 *   display stops (the apps on it close; what they keep on disk, like the browser's logins, stays). The next use
 *   starts it again.
 * - A deleted bot's screen goes for good, its own files with it.
 *
 * - A device's live view may watch a bot's own screen (`computer.watch {screen}`, where the host can read the screen:
 *   `CoreDeps.botLiveScreen`): a live view of that screen alone, its input and Take control that screen's. Watching
 *   starts a sleeping screen, and a watched screen doesn't sleep.
 *
 * Without a host (a Mac, a PC) every bot uses `s.computer`, as before.
 */
import type { BotScreen } from '@appubot/protocol';
import type { CoreCtx, CoreDeps } from '../context';
import { RpcError, errMsg } from '../util';
import { t } from '../i18n';
import { ComputerService } from './computer';
import { LiveViewService, controlKey, type Watcher } from './liveView';

export interface BotScreenHost {
  /** starts the bot's display (again) and says how its computer use loads Cua there */
  open(botId: string): Promise<{ importCua: NonNullable<CoreDeps['importCua']> }>;
  /** stops it; `forget`: the bot is gone, so its screen's own files (its browser profile) go too */
  close(botId: string, o: { forget: boolean }): Promise<void>;
  /** someone is watching it (a viewer on the screen port): it doesn't sleep meanwhile */
  watched?(botId: string): boolean;
}

/** a bot's screen unused this long sleeps */
export const SCREEN_SLEEP_MS = 10 * 60_000;
const SWEEP_MS = 60_000;

interface Entry {
  botId: string;
  state: BotScreen['state'];
  lastAt: number;
  computer?: ComputerService;
  opening?: Promise<ComputerService | null>;
}

export class BotScreens {
  private screens = new Map<string, Entry>();
  /** turns that started on the computer's own screen (no room for their own): they stay there until they end */
  private onShared = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private offs: (() => void)[] = [];
  /** overrides SCREEN_SLEEP_MS (tests) */
  sleepMs: number | null = null;
  /** live views of bots' own screens, by bot */
  private views = new Map<string, LiveViewService>();
  /** which bot's screen each watching device (its connection's id) watches */
  private watching = new Map<number, string>();

  constructor(private ctx: CoreCtx) {}

  private get host(): BotScreenHost | undefined { return this.ctx.deps.botScreens; }
  /** bots have screens of their own here */
  get enabled(): boolean { return !!this.host; }

  /** a device's live view can watch a bot's own screen here */
  get watchable(): boolean { return !!this.host && !!this.ctx.deps.botLiveScreen; }

  /**
   * A device watches a bot's own screen: started when it sleeps, refused (`unavailable`, its words for the device)
   * when it can't be had. It stops watching any other bot's screen first. The answer names the bot (`screenBot`), so
   * the device knows it got that screen and not the computer's own.
   */
  async watch(w: Watcher, botId: string): Promise<{ ok: true; live: boolean; screen?: { width: number; height: number }; screenBot: string }> {
    this.dropWatcher(w.id);
    const source = this.ctx.deps.botLiveScreen;
    if (!this.host || !source) throw new RpcError('unavailable', t('main.botScreens.none'));
    if (!this.ctx.s.bots.get(botId)) throw new RpcError('not_found', t('main.botScreens.notHere'));
    const own = await this.open(botId);
    if (!own) throw new RpcError('unavailable', t('main.botScreens.couldntStart'));
    let view = this.views.get(botId);
    if (!view) {
      view = new LiveViewService(this.ctx, { source: () => source(botId), computer: () => this.get(botId) ?? own });
      this.views.set(botId, view);
    }
    this.watching.set(w.id, botId);
    const r = await view.watch(w, true);
    return { ...r, screenBot: botId };
  }

  /** The bot's screen a device watches, its live view and its computer (undefined: it watches the computer's own). */
  watchedBy(watcherId: number): { botId: string; view: LiveViewService; computer: ComputerService | undefined } | undefined {
    const botId = this.watching.get(watcherId);
    const view = botId ? this.views.get(botId) : undefined;
    return botId && view ? { botId, view, computer: this.get(botId) } : undefined;
  }

  /** A device stops watching a bot's screen (it left live view, or its connection closed): control goes back too. */
  dropWatcher(watcherId: number): void {
    const botId = this.watching.get(watcherId);
    if (!botId) return;
    this.watching.delete(watcherId);
    this.views.get(botId)?.drop(watcherId);
    this.get(botId)?.releaseControl(controlKey(watcherId));
  }

  /** devices watching bots' own screens (the cloud computer stays awake for them) */
  watcherCount(): number { return this.watching.size; }

  /** a screen's live view and its watchers go (it sleeps or its bot is gone) */
  private endView(botId: string): void {
    this.views.get(botId)?.shutdown();
    this.views.delete(botId);
    for (const [id, b] of [...this.watching]) if (b === botId) this.watching.delete(id);
  }

  start(): void {
    if (!this.host || this.timer) return;
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
    this.timer.unref?.();
    this.offs.push(this.ctx.bus.on((e) => {
      if (e.event === 'bot.deleted') void this.forget((e.payload as { id: string }).id);
    }));
    this.ctx.s.chat.onTurnCompleted((e) => { this.onShared.delete(e.threadId); });
  }

  /** the bots' screens, for the computer's status */
  list(): BotScreen[] {
    return [...this.screens.values()].map((e) => {
      const st = e.state === 'on' ? e.computer?.status() : undefined;
      return {
        botId: e.botId,
        state: e.state,
        busy: !!st?.busy,
        ...(st?.activeThreadId ? { activeThreadId: st.activeThreadId } : {}),
        ...(st?.control ? { control: st.control } : {}),
        ...(st?.waits ? { waits: st.waits } : {}),
      };
    });
  }

  /** A bot's awake screen (undefined while it has none, or it sleeps). */
  get(botId: string): ComputerService | undefined {
    const e = this.screens.get(botId);
    return e?.state === 'on' ? e.computer : undefined;
  }

  /** Every awake screen's ComputerService (the presence counts their work). */
  awakeScreens(): ComputerService[] {
    return [...this.screens.values()].flatMap((e) => (e.state === 'on' && e.computer ? [e.computer] : []));
  }

  /** The screen a thread's bot works on: its own, else the computer's own (no room, no host, no such thread). */
  async forThread(threadId: string | undefined): Promise<ComputerService> {
    const shared = this.ctx.s.computer;
    if (!this.host || !threadId || this.onShared.has(threadId)) return shared;
    const botId = this.ctx.s.threads.get(threadId)?.botId;
    if (!botId) return shared;
    const own = await this.open(botId);
    if (own) return own;
    this.onShared.add(threadId);
    return shared;
  }

  /** The turn of a chat that runs elsewhere is over (`ComputerService.turnEnded`), on whichever screen it was. */
  turnEnded(threadId: string): void {
    this.onShared.delete(threadId);
    for (const c of [this.ctx.s.computer, ...this.awakeScreens()]) c.turnEnded(threadId);
  }

  /** A bot's own screen, started when it sleeps; null when it couldn't start. */
  async open(botId: string): Promise<ComputerService | null> {
    const host = this.host;
    if (!host || !this.ctx.s.bots.get(botId)) return null;
    const e = this.screens.get(botId);
    if (e?.opening) return e.opening;
    if (e?.state === 'on' && e.computer) { e.lastAt = Date.now(); return e.computer; }
    const entry: Entry = e ?? { botId, state: 'starting', lastAt: Date.now() };
    entry.state = 'starting';
    this.screens.set(botId, entry);
    entry.opening = (async () => {
      try {
        const { importCua } = await host.open(botId);
        const c = entry.computer ?? new ComputerService(this.ctx, { botId, importCua, onStatus: () => this.changed(), paused: () => this.ctx.s.computer.isPaused() });
        c.own!.importCua = importCua;
        entry.computer = c;
        await c.init();
        if (!c.status().available) throw new Error('its computer use could not start');
        entry.state = 'on';
        entry.lastAt = Date.now();
        this.ctx.log.info(`bot screens: ${botId}'s screen is up`);
        return c;
      } catch (err) {
        this.ctx.log.warn(`bot screens: ${botId}'s screen could not start; it uses the computer's own screen`, errMsg(err));
        entry.state = 'asleep';
        await entry.computer?.sleep().catch(() => undefined);
        await host.close(botId, { forget: false }).catch(() => undefined);
        return null;
      } finally {
        entry.opening = undefined;
        this.changed();
      }
    })();
    this.changed();
    return entry.opening;
  }

  /** nothing on it now: no step, no turn, nobody in control or watching, not starting */
  private idle(e: Entry): boolean {
    if (e.state !== 'on' || e.opening || !e.computer) return false;
    const st = e.computer.status();
    return !st.busy && !st.activeThreadId && !st.control && !st.waits?.length && !this.host?.watched?.(e.botId) && !this.views.get(e.botId)?.watcherCount();
  }

  /** A bot's screen stops (its display and the apps on it); its next use starts it again. */
  async sleep(botId: string, why: string): Promise<void> {
    const e = this.screens.get(botId);
    if (!e || e.state === 'asleep') return;
    e.state = 'asleep';
    this.ctx.log.info(`bot screens: ${botId}'s screen sleeps (${why})`);
    this.endView(botId);
    await e.computer?.sleep().catch(() => undefined);
    await this.host?.close(botId, { forget: false }).catch((err) => this.ctx.log.warn('bot screens: stopping a screen failed', errMsg(err)));
    this.changed();
  }

  /** The bot is gone: its screen too, for good. */
  async forget(botId: string): Promise<void> {
    const e = this.screens.get(botId);
    await e?.opening?.catch(() => null);
    this.screens.delete(botId);
    this.endView(botId);
    await e?.computer?.shutdown().catch(() => undefined);
    if (this.host) await this.host.close(botId, { forget: true }).catch((err) => this.ctx.log.warn('bot screens: removing a screen failed', errMsg(err)));
    if (e) this.changed();
  }

  /** Screens unused for a while sleep; one in use (or watched) counts as used now. */
  async sweep(now = Date.now()): Promise<void> {
    const after = this.sleepMs ?? SCREEN_SLEEP_MS;
    for (const e of [...this.screens.values()]) {
      if (e.state !== 'on') continue;
      if (!this.idle(e)) { e.lastAt = Math.max(e.lastAt, now); continue; }
      if (now - e.lastAt >= after) await this.sleep(e.botId, 'unused');
    }
  }

  private changed(): void { this.ctx.s.computer.emitStatus(); }

  async shutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const off of this.offs.splice(0)) off();
    for (const botId of [...this.views.keys()]) this.endView(botId);
    for (const e of [...this.screens.values()]) {
      await e.opening?.catch(() => null);
      await e.computer?.shutdown().catch(() => undefined);
      if (e.state !== 'asleep') await this.host?.close(e.botId, { forget: false }).catch(() => undefined);
    }
    this.screens.clear();
  }
}
