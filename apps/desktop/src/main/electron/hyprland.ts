/**
 * AppuBot's small windows (the dock, push to talk, the glance strip) on Hyprland (Omarchy and friends). Wayland drops a
 * window's own `alwaysOnTop`, `skipTaskbar` and placement, so Hyprland would tile each one like an ordinary window,
 * centre it, and leave it in its own corner of one workspace. Here the app tells Hyprland itself, through `hyprctl`:
 * before the window comes up, rules that float and pin it with nothing drawn around it (no border, shadow, blur or
 * animation; it paints its own shape) and don't let it take the keyboard unless it is meant to; then, each time it
 * changes size or place, where it goes (`move` and `resize` on the window, by its title).
 *
 * Hyprland 0.53+ reads Lua (`hyprctl eval`, `hl.window_rule`, `hl.dsp.window.*`); older ones take the legacy
 * keywords and dispatchers. Rules added at run time go away when Hyprland reloads its config, so they are added again
 * for each window made. A Hyprland that refuses (no `hyprctl`, another syntax) leaves the windows as they were.
 */
import { execFile } from 'node:child_process';
import type { Rectangle } from 'electron';

const ON = process.platform === 'linux' && !!process.env.HYPRLAND_INSTANCE_SIGNATURE;

export const onHyprland = (): boolean => ON;

function hyprctl(args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('hyprctl', args, { timeout: 3000, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

let luaKnown: Promise<boolean> | null = null;
/** whether this Hyprland reads Lua (0.53+); asked once */
function lua(): Promise<boolean> {
  luaKnown ??= hyprctl(['eval', 'return 1']).then((out) => out?.trim() === 'ok');
  return luaKnown;
}

/** a Lua string literal */
const luaString = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
/** a regex matching exactly this title */
export const titlePattern = (title: string): string => `^(${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})$`;

/**
 * The rules for a window with this title, before it is shown. `focusable` off: it never takes the keyboard as it
 * comes up (the dock and push to talk take it on a click inside them).
 */
export async function floatWindowRules(title: string, o: { focusable: boolean; noFocus?: boolean }): Promise<void> {
  if (!ON) return;
  const re = titlePattern(title);
  if (await lua()) {
    const rule = [
      `match = { title = ${luaString(re)} }`,
      'float = true', 'pin = true', 'no_initial_focus = true',
      'border_size = 0', 'rounding = 0', 'no_shadow = true', 'no_blur = true', 'no_anim = true', 'no_dim = true',
      // a window that is only ever looked at (the bots at the top) never takes the focus, nor the bar's title
      ...(o.noFocus ? ['no_focus = true'] : []),
    ].join(', ');
    // one rule per call: a property this Hyprland doesn't know fails its own call, not the others
    await hyprctl(['eval', `hl.window_rule({ ${rule} })`]);
    return;
  }
  const rules = ['float', 'pin', 'noinitialfocus', 'noborder', 'norounding', 'noshadow', 'noblur', 'noanim', 'nodim', ...(o.noFocus ? ['nofocus'] : [])];
  await hyprctl(['--batch', rules.map((r) => `keyword windowrulev2 ${r},title:${re}`).join(' ; ')]);
}

const pending = new Map<string, { rect: Rectangle; timer: ReturnType<typeof setTimeout> }>();

/** Puts the window with this title at `rect` (global layout pixels), a frame later, the last call winning. */
export function placeWindow(title: string, rect: Rectangle): void {
  if (!ON) return;
  const was = pending.get(title);
  if (was) clearTimeout(was.timer);
  const timer = setTimeout(() => { pending.delete(title); void place(title, rect); }, 16);
  pending.set(title, { rect, timer });
}

async function place(title: string, r: Rectangle): Promise<void> {
  const re = titlePattern(title);
  const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.width), h = Math.round(r.height);
  if (await lua()) {
    const target = luaString(`title:${re}`);
    await hyprctl(['eval', `hl.dispatch(hl.dsp.window.resize({ x = ${w}, y = ${h}, window = ${target} })) hl.dispatch(hl.dsp.window.move({ x = ${x}, y = ${y}, window = ${target} }))`]);
    return;
  }
  await hyprctl(['--batch', `dispatch resizewindowpixel exact ${w} ${h},title:${re} ; dispatch movewindowpixel exact ${x} ${y},title:${re}`]);
}
