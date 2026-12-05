/**
 * A screen for the headless server's bots (2026-12-05): a server has no display, so computer use had nothing to work
 * on. Where `Xvfb` is installed and no display is set, it starts a virtual one (with a window manager when one is
 * there), points this process at it (`DISPLAY`) and computer use runs on it like on a desktop's own screen; the apps
 * can watch it live and take control as on any computer. A display already set (an X session, `xvfb-run`) is used as
 * is.
 *
 *   APPUBOT_COMPUTER_USE=0     no screen, no computer use
 *   APPUBOT_DISPLAY=:99        which display number to start
 *   APPUBOT_SCREEN=1440x900    its size
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { Logger } from '../main/core/util';

const WMS = ['openbox', 'fluxbox', 'xfwm4', 'icewm', 'matchbox-window-manager'];

const has = (cmd: string): boolean => spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }).status === 0;

export interface VirtualScreen { display: string; stop(): void }

/** The display computer use goes to, starting a virtual one when needed; null: none can be had here. */
export async function virtualScreen(log: Logger): Promise<VirtualScreen | null> {
  if (process.platform !== 'linux' || process.env.APPUBOT_COMPUTER_USE === '0') return null;
  if (process.env.DISPLAY) { log.info(`computer use: on the display ${process.env.DISPLAY}`); return { display: process.env.DISPLAY, stop: () => {} }; }
  if (!has('Xvfb')) { log.info('computer use: off (no display, and no Xvfb to make one: install the xvfb package)'); return null; }
  const display = process.env.APPUBOT_DISPLAY?.trim() || ':99';
  const size = /^\d{3,5}x\d{3,5}$/.test(process.env.APPUBOT_SCREEN ?? '') ? process.env.APPUBOT_SCREEN! : '1440x900';
  const socket = `/tmp/.X11-unix/X${display.replace(/^:/, '').split('.')[0]}`;
  const kids: ChildProcess[] = [];
  if (!existsSync(socket)) {
    const x = spawn('Xvfb', [display, '-screen', '0', `${size}x24`, '-nolisten', 'tcp', '-ac'], { stdio: 'ignore' });
    x.on('exit', (code) => log.warn(`computer use: the virtual screen ${display} stopped (${code})`));
    kids.push(x);
    for (let i = 0; i < 50 && !existsSync(socket); i++) await new Promise((r) => setTimeout(r, 100));
    if (!existsSync(socket)) { x.kill(); log.warn(`computer use: the virtual screen ${display} didn't start`); return null; }
  }
  process.env.DISPLAY = display;
  // windows that can be moved, raised and focused: a window manager, when one is installed
  const wm = WMS.find(has);
  if (wm) {
    const w = spawn(wm, [], { stdio: 'ignore', env: { ...process.env, DISPLAY: display } });
    w.on('error', () => undefined);
    kids.push(w);
  }
  log.info(`computer use: a virtual screen ${display} (${size})${wm ? ` with ${wm}` : ', no window manager (install openbox for one)'}`);
  return { display, stop: () => { for (const k of kids) try { k.kill(); } catch { /* gone */ } } };
}
