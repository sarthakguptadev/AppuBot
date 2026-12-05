/**
 * What AppuBot puts on the screen outside its window, as Settings › General › On your screen says (`settings.floating›):
 * push to talk (`talkPanel.ts›), the bots at the top of the screen (`glance.ts›) and the dock (`dock.ts›), all on
 * `floating.ts›'s windows. Settings are applied at start and whenever they change. Their pages open a bot in the main
 * window (`appubot:openInApp›) and Settings asks which push-to-talk shortcut is in use (`appubot:talkStatus›).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ipcMain } from 'electron';
import type { Settings } from '@appubot/protocol';
import type { Core } from '../core/app';
import type { Logger } from '../core/util';
import { applyDock } from './dock';
import { registerFloatingIpc } from './floating';
import { applyGlance } from './glance';
import { applyTalk, registerTalkIpc, stopTalk, talkStatus } from './talkPanel';
import { isHeadless, mainWindow, showMainWindow } from './window';

function apply(f: Settings['floating'], log: Logger): void {
  applyTalk(f, log);
  applyGlance(f.glance, f.glanceScreens);
  applyDock(f.dock, f.dockSide);
}

/** Opens a bot in the main window, in front of the app in use. */
function openInApp(to: { to: 'bot'; id: string } | { to: 'newBot' }): void {
  const w = showMainWindow();
  const send = () => mainWindow()?.webContents.send('appubot:navigate', to);
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send); else send();
}

export function startFloating(core: Core, log: Logger): () => void {
  registerFloatingIpc();
  registerTalkIpc();
  ipcMain.on('appubot:openInApp', (_e, to: { botId?: unknown; newBot?: unknown }) => {
    if (typeof to?.botId === 'string' && to.botId) openInApp({ to: 'bot', id: to.botId });
    else if (to?.newBot === true) openInApp({ to: 'newBot' });
  });
  ipcMain.handle('appubot:talkStatus', () => talkStatus());
  // the dev harness's invisible app puts nothing on the screen
  if (isHeadless()) return () => undefined;
  // Linux: the bots at the top can't follow the pointer outside AppuBot's windows under Wayland (they open on hover on a
  // Mac), so they start off there, once; Settings › General › On your screen turns them back on
  if (process.platform === 'linux') {
    const marker = join(core.ctx.paths.dataDir, 'glance-linux-default');
    if (!existsSync(marker)) {
      try {
        writeFileSync(marker, '1');
        const f = core.services.settings.get().floating;
        if (f.glance) core.services.settings.update({ floating: { ...f, glance: false } });
      } catch (e) { log.warn('floating: could not turn the bots at the top off', String(e)); }
    }
  }
  let last = '';
  const check = (): void => {
    const f = core.services.settings.get().floating;
    const key = JSON.stringify(f);
    if (key === last) return;
    last = key;
    apply(f, log);
  };
  check();
  const off = core.ctx.bus.on(({ event }) => { if (event === 'settings.updated') check(); });
  return () => { off(); stopTalk(); };
}
