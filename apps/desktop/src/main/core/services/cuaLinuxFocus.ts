/**
 * Linux: which field has the keyboard at a point of the screen, asked of the app itself over the accessibility bus
 * (AT-SPI, through `dbus-send`; a few ms a question). Cua's walk says what a window's fields are, not which of them
 * has the keyboard, and keystrokes go to that one whatever the walk said a moment ago. So text that may go into one
 * field only is typed once this has named the field.
 */
import { execFile } from 'node:child_process';

/** The field with the keyboard: AT-SPI's own name for its kind ("password text", "entry"), its label, and whether it takes text now. */
export interface FocusedElement { role: string; name: string; editable: boolean }

type Ref = { bus: string; path: string };
type Run = (args: string[]) => Promise<string>;

const REGISTRY = 'org.a11y.atspi.Registry';
const ROOT = '/org/a11y/atspi/accessible/root';
const ACCESSIBLE = 'org.a11y.atspi.Accessible';
const TEXT = 'org.a11y.atspi.Text';
/** coordinates of the whole screen (AT-SPI's CoordType) */
const SCREEN = 'uint32:0';
/** bits of AT-SPI's state set */
const EDITABLE = 1 << 7;
const FOCUSED = 1 << 12;
const ACTIVE = 1 << 1;
const DEFUNCT = 1 << 6;
/** how deep a point is followed into an app's elements, and how far up from there the field itself may be */
const DEEPEST = 24;
const UP = 3;
const CALL_MS = 1000;

const dbusSend: Run = (args) => new Promise((resolve, reject) => {
  execFile('dbus-send', args, { timeout: CALL_MS + 500, maxBuffer: 1 << 20 }, (e, out) => (e ? reject(e) : resolve(out)));
});

const refs = (reply: string): Ref[] => [...reply.matchAll(/(:[\w.]+)\s+(\/[\w/]+)/g)].map((m) => ({ bus: m[1]!, path: m[2]! }));

export class LinuxFocus {
  /** the element `at` last named, its window and the bus they are on */
  private last: { bus: string; el: Ref; window: Ref } | undefined;
  constructor(private readonly run: Run = dbusSend) {}

  private ask(bus: string, to: Ref, method: string, ...args: string[]): Promise<string> {
    return this.run([`--bus=${bus}`, '--print-reply=literal', `--reply-timeout=${CALL_MS}`, `--dest=${to.bus}`, to.path, method, ...args]);
  }

  private async states(bus: string, el: Ref): Promise<number> {
    return Number(/uint32\s+(\d+)/.exec(await this.ask(bus, el, `${ACCESSIBLE}.GetState`).catch(() => ''))?.[1] ?? 0);
  }

  private async describe(bus: string, el: Ref, state: number): Promise<FocusedElement> {
    const [role, name] = await Promise.all([this.ask(bus, el, `${ACCESSIBLE}.GetRoleName`), this.ask(bus, el, 'org.freedesktop.DBus.Properties.Get', `string:${ACCESSIBLE}`, 'string:Name')]);
    return { role: role.trim(), name: name.replace(/^\s*variant\s*/, '').trim(), editable: (state & EDITABLE) !== 0 };
  }

  /** The element `at` last named, as it is now, when it still has the keyboard in the active window (without the search for it: a few ms). */
  async still(): Promise<FocusedElement | undefined> {
    if (!this.last) return undefined;
    const { bus, el, window } = this.last;
    const [state, front] = await Promise.all([this.states(bus, el), this.states(bus, window)]);
    return state & FOCUSED && front & ACTIVE ? this.describe(bus, el, state) : undefined;
  }

  /** How many characters that element holds now, whoever has the keyboard; undefined when it doesn't tell, 'gone' when it is no longer there. */
  async holds(): Promise<number | 'gone' | undefined> {
    if (!this.last) return undefined;
    const { bus, el } = this.last;
    const [state, count] = await Promise.all([this.states(bus, el), this.ask(bus, el, 'org.freedesktop.DBus.Properties.Get', `string:${TEXT}`, 'string:CharacterCount').catch(() => '')]);
    if (!state || state & DEFUNCT) return 'gone';
    const n = /int32\s+(\d+)/.exec(count)?.[1];
    return n === undefined ? undefined : Number(n);
  }

  /** What text for that element runs into: how many of its characters are selected (typing replaces them), and the most it takes, where it says so. */
  async room(): Promise<{ selected: number; most?: number }> {
    if (!this.last) return { selected: 0 };
    const { bus, el } = this.last;
    const [picked, attributes] = await Promise.all([this.ask(bus, el, `${TEXT}.GetSelection`, 'int32:0').catch(() => ''), this.ask(bus, el, `${ACCESSIBLE}.GetAttributes`).catch(() => '')]);
    const [from, to] = [...picked.matchAll(/int32\s+(-?\d+)/g)].map((m) => Number(m[1]));
    const most = /\bmaxlength\s+(\d+)/.exec(attributes)?.[1];
    return { selected: from !== undefined && to !== undefined ? Math.max(0, to - from) : 0, ...(most ? { most: Number(most) } : {}) };
  }

  /**
   * The element of an app that has the keyboard, when it is the one at this point of the screen (pixels) and its window
   * is the active one; undefined when it isn't, or nobody answers. `give`: the element there is given the keyboard
   * first. 'covered': a small window of the app's own is over it (a browser's list of suggestions for the field
   * before), where a click would pick what it lists.
   */
  async at(pid: number, pt: { x: number; y: number }, give = false): Promise<FocusedElement | 'covered' | undefined> {
    const bus = (await this.run(['--session', '--print-reply=literal', `--reply-timeout=${CALL_MS}`, '--dest=org.a11y.Bus', '/org/a11y/bus', 'org.a11y.Bus.GetAddress'])).trim();
    if (!bus) return undefined;
    const ask = (to: Ref, method: string, ...args: string[]): Promise<string> => this.ask(bus, to, method, ...args);
    const place = [`int32:${Math.round(pt.x)}`, `int32:${Math.round(pt.y)}`, SCREEN];
    for (const app of refs(await ask({ bus: REGISTRY, path: ROOT }, `${ACCESSIBLE}.GetChildren`))) {
      const owner = await ask({ bus: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus' }, 'org.freedesktop.DBus.GetConnectionUnixProcessID', `string:${app.bus}`).catch(() => '');
      if (Number(/uint32\s+(\d+)/.exec(owner)?.[1]) !== pid) continue;
      let active = false;
      let over = false;
      for (const window of refs(await ask(app, `${ACCESSIBLE}.GetChildren`).catch(() => ''))) {
        const front = ((await this.states(bus, window)) & ACTIVE) !== 0;
        let el = window;
        for (let i = 0; i < DEEPEST; i++) {
          const inside = refs(await ask(el, 'org.a11y.atspi.Component.GetAccessibleAtPoint', ...place).catch(() => ''))[0];
          if (!inside || inside.path.endsWith('/null') || inside.path === el.path) break;
          el = inside;
        }
        if (front) active = true;
        else if (el.path !== window.path) over = true;
        if (!front) continue;
        if (give && el.path !== window.path) await ask(el, 'org.a11y.atspi.Component.GrabFocus').catch(() => undefined);
        for (let i = 0; i <= UP && el.path !== window.path; i++) {
          const state = await this.states(bus, el);
          if (state & FOCUSED) {
            this.last = { bus, el, window };
            return this.describe(bus, el, state);
          }
          const parent = refs(await ask(el, 'org.freedesktop.DBus.Properties.Get', `string:${ACCESSIBLE}`, 'string:Parent').catch(() => ''))[0];
          if (!parent) break;
          el = parent;
        }
      }
      if (active && over) return 'covered';
    }
    return undefined;
  }
}
