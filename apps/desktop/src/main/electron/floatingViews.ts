/**
 * What AppuBot puts on the screen outside its window, as Settings › General › On your screen says (`settings.floating›):
 * push to talk (`talkPanel.ts›), the bots at the top of the screen (`glance.ts›) and the dock (`dock.ts›), all on
 * `floating.ts›'s windows, and Hey Appu's drawings while it is on (`drawLayer.ts›, `settings.heyAppu.enabled›).
 * Settings are applied at start and whenever they change. Their pages open a bot in the main window
 * (`appubot:openInApp›) and Settings asks which push-to-talk and Hey Appu shortcuts are in use (`appubot:talkStatus›,
 * `appubot:heyAppuKeys›).
 */
import { ipcMain } from 'electron';
import { heyAppuOn, type Settings } from '@appubot/protocol';
import type { Core } from '../core/app';
import type { Logger } from '../core/util';
import { applyDock } from './dock';
import { applyDrawLayer } from './drawLayer';
import { registerFloatingIpc } from './floating';
import { applyGlance, calibrateNotch, notchTapsHere } from './glance';
import { applyHeyAppuKeys, heyAppuKeysStatus, releaseHeyAppuKeys } from './heyAppuKeys';
import { applyTalk, registerTalkIpc, stopTalk, talkStatus } from './talkPanel';
import { isHeadless, mainWindow, showMainWindow } from './window';

function apply(f: Settings['floating'], h: Settings['heyAppu'] | undefined, log: Logger, helper: string | undefined, tapsMissing: () => void): void {
  // push to talk may take the shortcut Hey Appu's open had: that one is let go first, and taken again after
  releaseHeyAppuKeys();
  applyTalk(f, log);
  applyHeyAppuKeys(f, h, log);
  applyGlance(f.glance, f.glanceScreens, { enabled: heyAppuOn(h), seeAppu: !!h?.seeAppu }, helper, f.glanceTap ? { sensitivity: f.glanceTapSensitivity, missing: tapsMissing } : null);
  applyDock(f.dock, f.dockSide);
}

/** Opens a bot or a group's room in the main window, in front of the app in use. */
function openInApp(to: { to: 'bot'; id: string; computer?: 'local'; draft?: string } | { to: 'group'; groupId: string; id?: string } | { to: 'newBot' } | { to: 'chat'; id: string; computer: 'cloud' }): void {
  const w = showMainWindow();
  const send = () => mainWindow()?.webContents.send('appubot:navigate', to);
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send); else send();
}

export function startFloating(core: Core, log: Logger): () => void {
  registerFloatingIpc();
  registerTalkIpc();
  ipcMain.on('appubot:openInApp', (_e, to: { botId?: unknown; groupId?: unknown; chatId?: unknown; newBot?: unknown; computer?: unknown; draft?: unknown }) => {
    if (typeof to?.botId === 'string' && to.botId) openInApp({ to: 'bot', id: to.botId, ...(to.computer === 'local' ? { computer: 'local' } : {}), ...(typeof to.draft === 'string' ? { draft: to.draft } : {}) });
    // a chat on the account's brain (Hey Appu handed it a job): the cloud comes on screen, then the chat
    else if (to?.computer === 'cloud' && typeof to.chatId === 'string' && to.chatId && typeof to.groupId !== 'string') openInApp({ to: 'chat', id: to.chatId, computer: 'cloud' });
    else if (typeof to?.groupId === 'string' && to.groupId) openInApp({ to: 'group', groupId: to.groupId, ...(typeof to.chatId === 'string' && to.chatId ? { id: to.chatId } : {}) });
    else if (to?.newBot === true) openInApp({ to: 'newBot' });
  });
  ipcMain.handle('appubot:talkStatus', () => talkStatus());
  ipcMain.handle('appubot:heyAppuKeys', () => heyAppuKeysStatus());
  ipcMain.handle('appubot:notchTaps', () => notchTapsHere());
  let endCalibration = (): void => undefined;
  ipcMain.on('appubot:notchCalibrate', (e, on: boolean) => {
    endCalibration();
    endCalibration = on ? calibrateNotch((c) => { if (!e.sender.isDestroyed()) e.sender.send('appubot:notchCalibration', c); }) : () => undefined;
  });
  // the dev harness's invisible app puts nothing on the screen
  if (isHeadless()) return () => undefined;
  let last = '';
  const check = (): void => {
    const all = core.services.settings.get();
    applyDrawLayer(heyAppuOn(all.heyAppu));
    const f = all.floating;
    const h = all.heyAppu;
    const key = JSON.stringify([f, h?.enabled, h?.seeAppu, h?.talkShortcut, h?.openShortcut]);
    if (key === last) return;
    last = key;
    apply(f, all.heyAppu, log, core.ctx.paths.helperPath, () => {
      core.services.settings.update({ floating: { ...core.services.settings.get().floating, glanceTap: false } });
    });
  };
  check();
  const off = core.ctx.bus.on(({ event }) => { if (event === 'settings.updated') check(); });
  return () => { off(); stopTalk(); releaseHeyAppuKeys(); applyDrawLayer(false); };
}
