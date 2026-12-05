/**
 * Menu bar (macOS) / tray (Windows, Linux) icon, laid out top to bottom: the status (plus any warning), "Talk to:"
 * with the bots talked to last (a voice call from the menu bar, `voiceBar.ts`; More Bots for the rest, End Call during
 * one), Open AppuBot, Quick Settings (pause computer use, work in the background, keep awake), Settings…, About,
 * Feedback & Support (the support chat widget, email, What's New, the site), Restart to Update once one is downloaded and Quit
 * (asks only while a bot is working). Shortcuts are shown, not registered (the app menu owns ⌘Q). On macOS the icon is the logo's bot as a template glyph
 * (`trayGlyph.ts`); elsewhere it is the app icon, which a dark or light taskbar both show (a black template glyph would
 * vanish on a dark one).
 */
import { selfHostedTarget } from '@appubot/protocol';
import { Menu, Tray, app, nativeImage, shell, type MenuItemConstructorOptions, type NativeImage } from 'electron';
import { onLocaleChange, t, tn } from '@appubot/chat-core';
import { computerUseSupported, type EventName, type PowerStatus } from '@appubot/protocol';
import type { Core } from '../core/app';
import { drawGlyph } from './trayGlyph';
import { appIconPath, mainWindow, showMainWindow } from './window';
import { closeVoiceBar, onVoiceBarChange, openVoiceBar, voiceBarBot } from './voiceBar';
import { openSupportChat } from './supportChat';

function trayIcon(): NativeImage {
  if (process.platform !== 'darwin') {
    const icon = nativeImage.createFromPath(appIconPath());
    if (!icon.isEmpty()) {
      // Linux tray hosts scale it themselves; Windows takes a 16px image (and a sharper one on high-DPI screens)
      if (process.platform !== 'win32') return icon.resize({ width: 64, height: 64, quality: 'best' });
      const img = nativeImage.createEmpty();
      for (const scaleFactor of [1, 1.5, 2]) {
        const px = Math.round(16 * scaleFactor);
        img.addRepresentation({ scaleFactor, width: px, height: px, dataURL: icon.resize({ width: px, height: px, quality: 'best' }).toDataURL() });
      }
      return img;
    }
  }
  // the logo's bot as a template glyph, 18pt like the system's own menu bar icons
  const img = nativeImage.createFromBitmap(drawGlyph(18), { width: 18, height: 18, scaleFactor: 1 });
  img.addRepresentation({ scaleFactor: 2, width: 36, height: 36, buffer: drawGlyph(36) });
  img.setTemplateImage(true);
  return img;
}


/** bots listed under "Talk to:" before the rest go under More Bots */
const SHOWN_BOTS = 5;

/** A section title: macOS 14's menu header, else a greyed line. */
const header = (label: string): MenuItemConstructorOptions =>
  process.platform === 'darwin' ? { type: 'header', label } : { label, enabled: false };

/** Opens the window on a place in it (Settings, a bot, another computer). */
export function openPlace(to: { to: 'settings' | 'bot' | 'computer'; id?: string; botId?: string; threadId?: string }): void {
  const w = showMainWindow();
  const send = () => mainWindow()?.webContents.send('appubot:navigate', to);
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send); else send();
}

const REBUILD_ON = new Set<EventName>(['selfHosted.updated', 'permission.requested', 'permission.resolved', 'bot.updated', 'computer.status', 'thread.updated', 'thread.deleted', 'settings.updated', 'system.updated', 'bot.deleted', 'cloudAccount.updated']);

const LID_LINE: Record<PowerStatus['lidClosed'], string> = {
  on: 'tray.lid.on',
  off: 'tray.lid.off',
  setup: 'tray.lid.setup',
  'paused-battery': 'tray.lid.pausedBattery',
  'paused-heat': 'tray.lid.pausedHeat',
  error: 'tray.lid.error',
};

const KEEP_AWAKE = process.platform === 'darwin' ? 'tray.keepAwake.mac' : process.platform === 'win32' ? 'tray.keepAwake.pc' : 'tray.keepAwake.computer';

export function createTray(core: Core, quit: () => void): Tray {
  const tray = new Tray(trayIcon());
  tray.setToolTip('AppuBot');
  const rebuild = (): void => {
    const cs = core.services.computer.status();
    const running = core.services.threads.list({ limit: 200 }).filter((t) => t.status === 'running').length;
    // the other computers' bots count too
    const remotes = core.services.remotes.list();
    const working = running + remotes.reduce((n, r) => n + r.bots.filter((b) => b.state === 'working').length, 0);
    const needs = remotes.reduce((n, r) => n + r.bots.filter((b) => b.state === 'needs-you').length, 0)
      + core.services.threads.list({ limit: 200 }).filter((x) => x.status === 'waiting').length;
    const status = working ? tn('tray.working', working) : t('tray.idle');
    const power = core.services.settings.get().power;
    const ps = core.services.power.status();
    const lid = ps && power.keepAwake && power.lidClosed ? t(LID_LINE[ps.lidClosed]) : null;
    const update = core.services.appUpdate.status();
    const bots = core.services.bots.list();
    // bots by when you last talked to them (their non-Telegram chats), newest first
    const lastAt = new Map<string, number>();
    for (const t of core.services.threads.list({ limit: 200 })) {
      if (t.source === 'channel') continue;
      const at = t.lastActiveAt ?? t.createdAt;
      if (at > (lastAt.get(t.botId) ?? -1)) lastAt.set(t.botId, at);
    }
    const byRecent = [...bots].sort((a, b) => (lastAt.get(b.id) ?? -1) - (lastAt.get(a.id) ?? -1));
    const inCall = voiceBarBot();
    const callee = inCall ? bots.find((b) => b.id === inCall) : undefined;
    const call = (id: string) => () => openVoiceBar(id);
    // a voice call from the menu bar: the bots talked to last, the rest under More Bots
    const talk: MenuItemConstructorOptions[] = inCall
      ? [{ label: callee ? t('tray.endCallWith', { name: callee.name }) : t('tray.endCall'), click: () => closeVoiceBar() }]
      : [
        ...byRecent.slice(0, SHOWN_BOTS).map((b) => ({ label: b.name, click: call(b.id) })),
        ...(byRecent.length > SHOWN_BOTS ? [{ label: t('tray.moreBots'), submenu: byRecent.slice(SHOWN_BOTS).map((b) => ({ label: b.name, click: call(b.id) })) }] : []),
      ];
    // each of the other computers: whether it answers, and its bots with what they are doing; a click opens one there
    const stateMark = (state: 'working' | 'needs-you' | null) => (state === 'working' ? `  •••  ${t('shared.roster.working')}` : state === 'needs-you' ? `  ●  ${t('sidebar.needsYou')}` : '');
    const elsewhere: MenuItemConstructorOptions[] = remotes.flatMap((r) => {
      const computer = selfHostedTarget(r.id);
      return [
        header(r.up ? r.name : t('tray.computerOffline', { name: r.name })),
        ...r.bots.slice(0, SHOWN_BOTS).map((b) => ({ label: `${b.name}${stateMark(b.state)}`, click: () => openPlace({ to: 'computer' as const, id: computer, botId: b.id }) })),
        ...(r.bots.length > SHOWN_BOTS ? [{ label: t('tray.moreBots'), submenu: r.bots.slice(SHOWN_BOTS).map((b) => ({ label: `${b.name}${stateMark(b.state)}`, click: () => openPlace({ to: 'computer' as const, id: computer, botId: b.id }) })) }] : []),
        ...(r.up && !r.bots.length ? [{ label: t('tray.noBots'), enabled: false }] : []),
        { type: 'separator' as const },
      ];
    });
    tray.setToolTip(needs ? `AppuBot — ${t('sidebar.needsYou')}` : working ? `AppuBot — ${status}` : 'AppuBot');
    const quick: MenuItemConstructorOptions[] = [
      // computer use: macOS, Windows and Linux
      ...(computerUseSupported(process.platform) ? [{
        label: t('tray.pauseComputerUse'), type: 'checkbox' as const, checked: cs.paused,
        click: () => { if (cs.paused) core.services.computer.resume(); else core.services.computer.pause(); },
      }, {
        // background mode: bots' windows stay behind the user's while they keep working
        label: t('tray.background'), type: 'checkbox' as const, checked: cs.background,
        click: () => { const c = core.services.settings.get().computer; core.services.settings.update({ computer: { ...c, background: !c.background } }); },
      }] : []),
      ...(ps ? [{
        label: t(KEEP_AWAKE), type: 'checkbox' as const, checked: power.keepAwake,
        click: () => { core.services.settings.update({ power: { ...power, keepAwake: !power.keepAwake } }); },
      }] : []),
    ];
    const notes = [
      ...(update.required ? [t('tray.updateRequired')] : []),
      ...(lid ? [lid] : []),
      // background mode: a bot's step that needs its window in front waits for the user to pause
      ...(cs.waiting ? [cs.waiting.app ? t('tray.waitingApp', { app: cs.waiting.app }) : t('tray.waitingWindow')] : []),
    ];
    tray.setContextMenu(Menu.buildFromTemplate([
      header(t('tray.status', { status })),
      ...notes.map((label) => ({ label, enabled: false })),
      { type: 'separator' },
      // "Only in the cloud": this computer's bots aren't offered for a call (one already on stays, to be ended)
      ...(bots.length && (inCall || !core.services.cloudAccount.cloudOnly()) ? [header(inCall ? t('tray.onCall') : t('tray.talkTo')), ...talk, { type: 'separator' as const }] : []),
      ...elsewhere,
      { label: t('tray.open'), accelerator: 'CommandOrControl+O', registerAccelerator: false, click: () => showMainWindow() },
      ...(quick.length ? [{ label: t('tray.quickSettings'), submenu: quick }] : []),
      { label: t('tray.settings'), accelerator: 'CommandOrControl+,', registerAccelerator: false, click: () => openPlace({ to: 'settings' }) },
      { type: 'separator' },
      { label: t('tray.about', { app: app.getName() }), click: () => openPlace({ to: 'settings', id: 'about' }) },
      {
        label: t('tray.feedback'),
        submenu: [
          { label: t('menu.chatWithSarthak'), click: () => { openSupportChat(); } },
          { label: t('menu.email', { address: 'sarthak@appubot.com' }), click: () => void shell.openExternal('mailto:sarthak@appubot.com') },
          { type: 'separator' },
          { label: t('tray.whatsNew'), click: () => openPlace({ to: 'settings', id: 'whats-new' }) },
          { label: 'appubot.com', click: () => void shell.openExternal('https://appubot.com') },
        ],
      },
      { type: 'separator' },
      // a downloaded update (it would install at the next quit anyway)
      ...(update.state === 'ready' ? [{ label: update.version ? t('tray.restartToUpdate', { version: update.version }) : t('tray.restartToUpdateNew'), click: () => { core.services.appUpdate.install(); } }] : []),
      { label: t('menu.quit', { app: app.getName() }), accelerator: 'CommandOrControl+Q', registerAccelerator: false, click: quit },
    ]));
  };
  rebuild();
  // Windows: a click on the tray icon opens the window (the menu is on right-click); macOS and Linux show the menu
  if (process.platform === 'win32') tray.on('click', () => showMainWindow());
  let timer: NodeJS.Timeout | null = null;
  onVoiceBarChange(() => { if (!tray.isDestroyed()) rebuild(); });
  onLocaleChange(() => { if (!tray.isDestroyed()) rebuild(); });
  const soon = () => {
    if (!timer) timer = setTimeout(() => { timer = null; if (!tray.isDestroyed()) rebuild(); }, 250);
  };
  core.ctx.bus.on(({ event }) => { if (REBUILD_ON.has(event)) soon(); });
  core.services.remotes.onChange(soon);
  return tray;
}
