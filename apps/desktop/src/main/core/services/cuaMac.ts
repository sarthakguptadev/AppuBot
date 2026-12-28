/**
 * macOS routes for the Cua backend: a bot's steps on a window through the native helper (native/appubot-helper), where
 * that is quicker and lands better than Cua's own delivery.
 *
 * Cua sends a step in the background and waits to read back an effect, half a second to a second per call, and a web
 * page takes none of what it sends there. The helper has one route per kind of step, chosen before anything goes out:
 *  - A click is mouse events posted to the window's own process, naming the window and the point inside it. The app
 *    takes them as a click of the mouse whether the window is in front or behind others; the person's pointer stays
 *    where it is and no app comes forward.
 *  - Text is written into the field itself through accessibility (the field at the point given, else the window's own
 *    focused one) and read back. A page in front on screen gets real keystrokes, which every page takes, and content
 *    behind that takes no such write gets keystrokes posted to its process.
 *  - A key for the window in front on screen is a real keystroke. Otherwise Return in a field that offers to confirm
 *    is that action, and any other key is key events posted to the process.
 *  - A scroll moves the scroll bar of the area at the point, or where it has none to set, is one wheel event posted
 *    to the process. A page behind the person's windows is the exception: a browser stops drawing a page whose window
 *    is covered (within a second), and a page that isn't drawn doesn't scroll. So its window is brought forward for
 *    the wheel turn, inside the caller's borrow, and the person's app is put back; the pointer still stays put.
 * A step the bot asks to send with its window in front (`front`, background mode) goes out as real input inside the
 * caller's borrow, the helper watching for the person's own keyboard and mouse meanwhile.
 *
 * When the helper answers that it has no route (`unsupported`, or a key or place it doesn't know) nothing was sent and
 * the step is left to Cua's ladder. Any other failure is the step's own: it is never sent a second way.
 */
import type { ComputerAction } from '@appubot/protocol';
import { errMsg, sleep, type Logger } from '../util';
import type { ActOptions, SecretInto } from './computerBackend';
import { SECRET_REFUSED, parseDetail } from './computerHelpers';

type Reply = Record<string, unknown>;
type Win = { pid: number; windowId: number; key: string };

/** What the routes need of the backend they belong to. */
export interface MacHost {
  /** one command of the native helper; it rejects with the helper's error code */
  helper(cmd: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Reply>;
  /** is this window the one on top at a screen point (so what is there is being drawn)? */
  shows(pid: number, windowId: number, pt: { x: number; y: number }): Promise<boolean>;
  log: Logger;
}

const code = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;
/** answers that mean nothing was sent: the helper checks what it is asked before it sends anything */
const NOTHING_SENT = new Set(['unknown_command', 'unsupported', 'invalid_params', 'not_found']);
const CLICKED = { text: 'Clicked.' };
const TYPED = { text: 'Typed.' };
const DONE = { text: 'ok' };
/** between real keystrokes (ms): one character each, as a page's key handlers expect */
const KEY_GAP_MS = 3;
/** how far one line of a real wheel turn scrolls, in points (the helper's own distance for a window's scroll) */
const LINE_POINTS = 20;
/** a page brought forward starts drawing again, and takes this long to (ms); and to draw what it was sent before it is covered again */
const PAGE_WAKES_MS = 60;
const PAGE_DRAWS_MS = 90;
/** a window has settled once it stayed the same this long after changing (ms) */
const QUIET_MS = 80;

export class MacRoutes {
  /** an older helper without these commands: every step is Cua's */
  private old = false;
  /** the window the helper last sent input to, when that began and ended, and whether the window was then watched until it settled */
  private sent: { key: string; from: number; to: number; settled?: boolean } | null = null;
  constructor(private host: MacHost) {}

  /**
   * Is this the window the keyboard goes to (its app in front, and the window that app has focused)? The app itself
   * is asked, because the window list's order can't tell: a window whose pictures are being streamed has a small
   * window of its own app above it in that list, and a window can be on top while another app is the active one.
   * Undefined when the helper can't say.
   */
  async isFront(pid: number, windowId: number): Promise<boolean | undefined> {
    if (this.old) return undefined;
    try {
      return (await this.host.helper('window_front', { pid, window_id: windowId }, 2000)).front === true;
    } catch (e) {
      if (code(e) === 'unknown_command') this.old = true;
      else this.host.log.debug('window_front failed', errMsg(e));
      return undefined;
    }
  }

  /** A bot's step on a window: its result when the helper took it, undefined to leave it to Cua's ladder. */
  async act(a: ComputerAction, o: ActOptions): Promise<{ text: string } | undefined> {
    if (this.old || o.real || a.pid === undefined || a.windowId === undefined) return undefined;
    const win: Win = { pid: a.pid, windowId: a.windowId, key: `${a.pid}:${a.windowId}` };
    const d = parseDetail(a.detail);
    try {
      switch (a.type) {
        case 'click':
          // modified, right and double clicks stay Cua's
          if ((Array.isArray(d.modifiers) && d.modifiers.length) || ((d.button as string) ?? 'left') !== 'left' || Number(d.count ?? 1) !== 1) return undefined;
          return await this.click(a, o, win);
        case 'type': return await this.type(a, o, win);
        case 'key': case 'hotkey': return await this.key(a, o, win);
        case 'scroll': return await this.scroll(a, o, win, (d.direction as string) ?? 'down', Number(d.amount ?? 5));
        default: return undefined;
      }
    } catch (e) {
      const c = code(e);
      if (c === 'unknown_command') this.old = true;
      if (c && NOTHING_SENT.has(c)) {
        this.host.log.debug(`the helper has no route for this ${a.type}: leaving it to Cua`, errMsg(e));
        return undefined;
      }
      // the helper went quiet part-way: whatever it holds down is let go
      if (c === 'timeout') await this.release();
      throw e;
    }
  }

  /** One helper command that sends input to a window; when it went out is kept for the settle after it. */
  private async send(win: Win, cmd: string, params: Record<string, unknown>, timeoutMs = 5000): Promise<Reply> {
    const from = Date.now();
    this.sent = null;
    const r = await this.host.helper(cmd, params, timeoutMs);
    this.sent = { key: win.key, from, to: Date.now() };
    return r;
  }

  /**
   * Input that needs the window in front, in background mode: a step the bot asked to send that way, as real input,
   * or a page's scroll. Inside the caller's borrow (it waits for the person to pause, and puts their app and pointer
   * back) the helper brings the window forward and sends; real input stops if the person touches the keyboard or
   * mouse. Undefined, with nothing sent, when the window did not come forward. `page`: the input is for a page that
   * was not being drawn, which gets a moment to start again before it and to draw its effect after it.
   */
  private inFront(o: ActOptions, win: Win, cmd: string, params: Record<string, unknown>, timeoutMs?: number, page = false): Promise<Reply | undefined> {
    return o.borrow!(async () => {
      const raised = await this.host.helper('focus_window', { pid: win.pid, window_id: win.windowId }, 3000);
      if (raised.front !== true) return undefined;
      if (page) await sleep(PAGE_WAKES_MS);
      const r = await this.send(win, cmd, cmd.startsWith('window_') ? params : { ...params, yield_to_user: true }, timeoutMs);
      if (page) await sleep(PAGE_DRAWS_MS);
      return r;
    });
  }

  private async click(a: ComputerAction, o: ActOptions, win: Win): Promise<{ text: string } | undefined> {
    if (!o.pt) return undefined;
    if (a.front && o.borrow) {
      return (await this.inFront(o, win, 'click', { x: o.pt.x, y: o.pt.y, window_id: win.windowId, restore: true })) ? CLICKED : undefined;
    }
    await this.send(win, 'window_click', { pid: win.pid, window_id: win.windowId, x: o.pt.x, y: o.pt.y });
    return CLICKED;
  }

  private async type(a: ComputerAction, o: ActOptions, win: Win): Promise<{ text: string } | undefined> {
    const text = a.text ?? '';
    const at = { pid: win.pid, window_id: win.windowId };
    const patience = 5000 + 30 * text.length;
    if (a.element) {
      // a named field: the text goes into the element at its place in the window
      if (!o.pt || a.front) return undefined;
      return this.written(await this.send(win, 'window_type', { ...at, x: o.pt.x, y: o.pt.y, text }, patience));
    }
    const keystrokes = { text, delay_ms: KEY_GAP_MS };
    if (a.front && o.borrow) return (await this.inFront(o, win, 'type_text', keystrokes, patience)) ? TYPED : undefined;
    if (o.web && o.front && !o.borrow && (await this.isFront(win.pid, win.windowId))) {
      await this.send(win, 'type_text', keystrokes, patience);
      return TYPED;
    }
    try {
      return this.written(await this.send(win, 'window_type', { ...at, text }, patience));
    } catch (e) {
      if (code(e) !== 'unsupported' || !o.web) throw e;
    }
    await this.send(win, 'window_type', { ...at, text, route: 'keys', delay_ms: KEY_GAP_MS }, patience);
    return TYPED;
  }

  /**
   * A saved item's text into the field the step names: the helper checks the element at that place and writes into that
   * same element, or, where a page takes no such write, sends keystrokes once it has the keyboard. Never sent another way.
   */
  async typeSecret(a: ComputerAction, o: ActOptions, into: SecretInto): Promise<{ text: string }> {
    const win: Win = { pid: a.pid!, windowId: a.windowId!, key: `${a.pid}:${a.windowId}` };
    const text = a.text ?? '';
    if (!o.pt) throw new Error(SECRET_REFUSED[into]);
    try {
      return this.written(await this.send(win, 'window_type', { pid: win.pid, window_id: win.windowId, x: o.pt.x, y: o.pt.y, text, only: into, delay_ms: KEY_GAP_MS }, 5000 + 30 * text.length));
    } catch (e) {
      const c = code(e);
      if (c === 'wrong_field') throw new Error(SECRET_REFUSED[into]);
      if (c && NOTHING_SENT.has(c)) throw new Error(SECRET_REFUSED.unread);
      if (c === 'timeout') await this.release();
      throw e;
    }
  }

  /** Is there a password field at a screen point of a window? Rejects when the helper can't tell. */
  async passwordAt(pid: number, windowId: number, pt: { x: number; y: number }): Promise<boolean> {
    try {
      return (await this.host.helper('window_field', { pid, window_id: windowId, x: pt.x, y: pt.y }, 2000)).secure === true;
    } catch (e) {
      if (code(e) === 'not_found') return false;
      throw e;
    }
  }

  /** What to say after a write into a field: plainly when it read back, else that the picture has to show it. */
  private written(r: Reply): { text: string } {
    return r.verified === false ? { text: 'Typed (the field had not shown the text yet when it was read back: check the picture).' } : TYPED;
  }

  private async key(a: ComputerAction, o: ActOptions, win: Win): Promise<{ text: string } | undefined> {
    const key = (a.key ?? '').split('+').map((s) => s.trim()).filter(Boolean).join('+');
    if (!key || a.element) return undefined;
    if (a.front && o.borrow) return (await this.inFront(o, win, 'key', { key })) ? DONE : undefined;
    if (o.front && !o.borrow && (await this.isFront(win.pid, win.windowId))) await this.send(win, 'key', { key });
    else await this.send(win, 'window_key', { pid: win.pid, window_id: win.windowId, key });
    return DONE;
  }

  private async scroll(a: ComputerAction, o: ActOptions, win: Win, direction: string, amount: number): Promise<{ text: string } | undefined> {
    if (!o.pt || !(amount > 0)) return undefined;
    const lines = direction === 'up' || direction === 'left' ? -amount : amount;
    const sideways = direction === 'left' || direction === 'right';
    if (a.front && o.borrow) {
      const points = lines * LINE_POINTS;
      return (await this.inFront(o, win, 'scroll', { x: o.pt.x, y: o.pt.y, ...(sideways ? { dx: points } : { dy: points }) })) ? DONE : undefined;
    }
    const turn = { pid: win.pid, window_id: win.windowId, x: o.pt.x, y: o.pt.y, ...(sideways ? { dx: lines } : { dy: lines }) };
    // a page that doesn't show isn't being drawn, and scrolls only once it is
    const covered = !!o.web && !!o.borrow && !(await this.host.shows(win.pid, win.windowId, o.pt).catch(() => false));
    const r = covered ? await this.inFront(o, win, 'window_scroll', turn, undefined, true) : await this.send(win, 'window_scroll', turn);
    if (!r) return undefined;
    return r.at_end === true ? { text: 'Already at the end that way: nothing scrolled.' } : DONE;
  }

  /**
   * After input the helper sent (it is known when that went out): the helper watches the window's picture stream
   * until the window has changed since the input began and then stopped changing, at most `capMs` after the input
   * ended. False when nothing was watched: the input went through Cua, or the window has no stream yet.
   */
  async settle(o: { pid: number; windowId: number; capMs: number }): Promise<boolean> {
    const sent = this.sent;
    if (!sent || sent.key !== `${o.pid}:${o.windowId}`) return false;
    try {
      const now = Date.now();
      await this.host.helper('window_settle', { window_id: o.windowId, since_ms: now - sent.from, cap_ms: Math.max(0, o.capMs - (now - sent.to)), quiet_ms: QUIET_MS }, o.capMs + 2000);
      sent.settled = true;
      return true;
    } catch (e) {
      if (code(e) !== 'no_stream') this.host.log.debug('window_settle failed', errMsg(e));
      return false;
    }
  }

  /**
   * Was this window just watched until it settled? Then the stream's newest frame is the window as it is, with no
   * need to wait for the stream to report again. It answers yes once: the next picture is on its own.
   */
  watched(key: string): boolean {
    const sent = this.sent;
    if (!sent?.settled || sent.key !== key) return false;
    this.sent = null;
    return true;
  }

  /** The helper stops input that is still going out and lets go of every key and button it holds. */
  async release(): Promise<void> {
    await this.host.helper('release_input', {}, 1000).catch((e: unknown) => this.host.log.debug('release_input failed', errMsg(e)));
  }
}
