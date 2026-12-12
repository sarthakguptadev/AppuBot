/**
 * Telegram's command menu (the "/" list next to the message field) and the words and choices behind it, as Telegram
 * HTML (`parse_mode: 'HTML'`; anything of the user's goes through `escapeHtml`). Pure: the runner in channels.ts does
 * the calls and keeps the menus it sent (their buttons only carry an index, `k:<n>`).
 */
import { type Bot, type Provider, type Routine, type Thread, offeredModels, offersFastMode } from '@appubot/protocol';
import { cronToHuman, effortText, escapeHtml as esc, modeText, providerLogin, timeAgo } from '@appubot/chat-core';
import { t } from '../i18n';

type CommandGroup = 'Chats' | 'Settings' | 'More';
/** a command of the menu, its description in the current language (`telegram.command.<command>`) */
const command = (name: string, group: CommandGroup) => ({ command: name, group, get description(): string { return t(`telegram.command.${name}`); } });

/** What the "/" menu lists, in order (Telegram: a-z, 0-9 and _, 32 at most; descriptions 3-256 characters). */
export const TELEGRAM_COMMANDS: readonly { command: string; description: string; group: CommandGroup }[] = [
  command('stop', 'Chats'),
  command('status', 'Settings'),
  command('model', 'Settings'),
  command('effort', 'Settings'),
  command('fast', 'Settings'),
  command('mode', 'Settings'),
  command('agent', 'Settings'),
  command('voice', 'Settings'),
  command('memory', 'More'),
  command('routines', 'More'),
  command('help', 'More'),
];

/** What a menu's buttons choose. */
export type MenuKind = 'chat' | 'model' | 'effort' | 'fast' | 'mode' | 'agent' | 'routine' | 'voice';

/** A menu to send: its text (Telegram HTML) and one button per choice (`value` stays with us, the button carries its index). */
export interface MenuSpec {
  kind: MenuKind;
  text: string;
  options: { label: string; value: string }[];
  /** buttons per row */
  perRow: number;
}

const tick = (on: boolean, label: string): string => (on ? `✓ ${label}` : label);
const cut = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
/** "just now", "5m ago", "on Oct 3" (timeAgo's steps: under 45s, under a week, a date) */
const ago = (ts: number, now: number): string => {
  const s = Math.round((now - ts) / 1000);
  if (s < 45) return t('telegram.ago.now');
  const days = Math.round(Math.round(Math.round(s / 60) / 60) / 24);
  return t(days < 7 ? 'telegram.ago.relative' : 'telegram.ago.date', { time: timeAgo(ts, now) });
};
const onOff = (on: boolean): string => t(on ? 'telegram.on' : 'telegram.off');
const nowLine = (value: string): string => t('telegram.now', { value: `<b>${esc(value)}</b>` });
/** a bold heading and what follows it */
const card = (title: string, ...lines: string[]): string => [`<b>${title}</b>`, ...lines].join('\n');

/** The name a thread's model goes by ("Agent's default" when it has none of its own). */
export function modelName(thread: Pick<Thread, 'modelId' | 'models'>): string {
  if (!thread.modelId) return t('telegram.model.agentDefault');
  return thread.models.find((m) => m.id === thread.modelId)?.name ?? thread.modelId;
}

/** "Claude Code · Work" for a profile (as the app's pickers say it), else the agent's name. */
export function agentName(id: string, providers: readonly Provider[]): string {
  const p = providers.find((x) => x.id === id);
  if (!p) return id;
  if (!p.profile) return p.name;
  const base = providers.find((x) => x.id === p.profile!.of)?.name ?? p.name.split(' · ')[0];
  return `${base} · ${p.profile.name}`;
}

export function helpText(bot: Pick<Bot, 'name'>): string {
  // (/rename's own description shows how to use it; here it is said without that)
  const group = (g: CommandGroup) => TELEGRAM_COMMANDS.filter((c) => c.group === g).map((c) => `/${c.command} · ${esc(c.command === 'rename' ? t('telegram.help.rename') : c.description)}`);
  return [
    card(`👋 ${t('telegram.help.title', { name: esc(bot.name) })}`, t('telegram.help.intro')),
    card(`💬 ${t('telegram.help.chats')}`, ...group('Chats')),
    card(`🎛 ${t('telegram.help.settings')}`, ...group('Settings')),
    card(`✨ ${t('telegram.help.more')}`, ...group('More')),
    `<i>${t('telegram.help.answer')}</i>`,
  ].join('\n\n');
}

export function statusText(bot: Bot, thread: Thread, providers: readonly Provider[], now = Date.now()): string {
  const effort = thread.efforts.find((e) => e.id === thread.effortId)?.name ?? thread.effortId;
  const mode = thread.modes.find((m) => m.id === thread.modeId)?.name;
  const state = thread.status === 'running' ? `🟢 ${t('telegram.status.running')}` : thread.status === 'waiting' ? `🟡 ${t('telegram.status.waiting')}` : thread.status === 'error' ? `🔴 ${t('telegram.status.failed')}` : `⚪️ ${t('telegram.status.idle')}`;
  const row = (icon: string, key: string, value: string) => `${icon} ${t(key, { value: `<b>${esc(value)}</b>` })}`;
  return [
    card(`🤖 ${esc(bot.name)}`, ...(bot.job ? [`<i>${esc(cut(bot.job, 160))}</i>`] : [])),
    [
      row('💬', 'telegram.status.chat', thread.title),
      `${state} · ${t('telegram.status.active', { when: ago(thread.lastActiveAt ?? thread.createdAt, now) })}`,
    ].join('\n'),
    [
      row('🧠', 'telegram.status.agent', agentName(thread.providerId, providers)),
      row('🎛', 'telegram.status.model', modelName(thread)),
      ...(effort ? [row('💭', 'telegram.status.effort', effort)] : []),
      ...(thread.fastAvailable ? [row('⚡', 'telegram.status.fast', onOff(thread.fast))] : []),
      ...(mode ? [row('🔐', 'telegram.status.permissions', mode)] : []),
    ].join('\n'),
  ].join('\n\n');
}

/** The bot's chats to go back to: the current one first, then the latest others. */
export function chatsMenu(current: Thread, threads: readonly Thread[], now = Date.now()): MenuSpec {
  const others = threads.filter((t) => t.id !== current.id && t.source !== 'channel' && t.source !== 'group')
    .sort((a, b) => (b.lastActiveAt ?? b.createdAt) - (a.lastActiveAt ?? a.createdAt)).slice(0, 9);
  const label = (t: Thread): string => `${cut(t.title, 40)} · ${timeAgo(t.lastActiveAt ?? t.createdAt, now)}`;
  return {
    kind: 'chat',
    text: others.length
      ? card(`💬 ${t('telegram.chats.title')}`, t('telegram.chats.current', { title: `<b>${esc(current.title)}</b>` }))
      : card(`💬 ${t('telegram.chats.title')}`, t('telegram.chats.only', { title: `<b>${esc(current.title)}</b>` })),
    options: [{ label: tick(true, label(current)), value: current.id }, ...others.map((t) => ({ label: label(t), value: t.id }))],
    perRow: 1,
  };
}

export function modelMenu(thread: Thread, all: Thread['models']): MenuSpec {
  // AppuBot AI (the launch bonus): Sonnet and Haiku only
  const models = offeredModels(thread.providerId, all);
  return {
    kind: 'model',
    text: models.length
      ? card(`🎛 ${t('telegram.model.title')}`, nowLine(modelName({ modelId: thread.modelId, models })))
      : card(`🎛 ${t('telegram.model.title')}`, t('telegram.model.none')),
    options: models.slice(0, 30).map((m) => ({ label: tick(m.id === thread.modelId, cut(m.name, 48)), value: m.id })),
    perRow: 1,
  };
}

export function effortMenu(thread: Thread, given: Thread['efforts']): MenuSpec {
  const efforts = given.map(effortText);
  const now = efforts.find((e) => e.id === thread.effortId)?.name ?? thread.effortId;
  return {
    kind: 'effort',
    text: efforts.length
      ? card(`💭 ${t('telegram.effort.title')}`, t('telegram.effort.about'), ...(now ? [nowLine(now)] : []))
      : card(`💭 ${t('telegram.effort.title')}`, t('telegram.effort.none')),
    options: efforts.map((e) => ({ label: tick(e.id === thread.effortId, e.name), value: e.id })),
    perRow: 3,
  };
}

/** null: fast mode isn't on offer for this agent */
export function fastMenu(thread: Thread): MenuSpec | null {
  if (!offersFastMode(thread.providerId)) return null;
  return {
    kind: 'fast',
    text: card(`⚡ ${t('telegram.fast.title')}`, nowLine(onOff(thread.fast)), ...(thread.fastAvailable ? [] : [`<i>${t('telegram.fast.notThisModel')}</i>`])),
    options: [{ label: tick(thread.fast, onOff(true)), value: 'on' }, { label: tick(!thread.fast, onOff(false)), value: 'off' }],
    perRow: 2,
  };
}

export function modeMenu(thread: Thread, given: Thread['modes']): MenuSpec {
  const modes = given.map(modeText);
  return {
    kind: 'mode',
    text: modes.length
      ? card(`🔐 ${t('telegram.mode.title')}`, ...modes.map((m) => `${m.id === thread.modeId ? '✓ ' : '• '}<b>${esc(m.name)}</b>${m.description ? `: ${esc(m.description)}` : ''}`))
      : card(`🔐 ${t('telegram.mode.title')}`, t('telegram.mode.none')),
    options: modes.map((m) => ({ label: tick(m.id === thread.modeId, m.name), value: m.id })),
    perRow: 2,
  };
}

/**
 * Whether a voice message is answered with a voice note too (`settings.voice.telegramVoiceReplies`; the text always
 * comes), and what this computer still needs for it: the speech model to hear, the voice model to answer aloud.
 * `yourMachine`: "your Mac" (machineParams).
 */
export function voiceMenu(on: boolean, ready: { stt: boolean; tts: boolean }, yourMachine: string): MenuSpec {
  const missing = !ready.stt && !ready.tts ? 'telegram.voice.needBoth' : !ready.stt ? 'telegram.voice.needSpeech' : !ready.tts ? 'telegram.voice.needVoice' : '';
  return {
    kind: 'voice',
    text: card(`🎙 ${t('telegram.voice.title')}`, t('telegram.voice.about'), nowLine(onOff(on)),
      ...(missing ? [`<i>${t(missing, { yourMachine })}</i>`] : [])),
    options: [{ label: tick(on, onOff(true)), value: 'on' }, { label: tick(!on, onOff(false)), value: 'off' }],
    perRow: 2,
  };
}

/** The agents it can run on: installed, switched on and not logged out, plus the current one. */
export function agentMenu(bot: Bot, providers: readonly Provider[]): MenuSpec {
  const usable = providers.filter((p) => p.id === bot.providerId || (p.installed && p.enabled && providerLogin(p).kind !== 'logged_out'));
  return {
    kind: 'agent',
    text: card(`🧠 ${t('telegram.agent.title')}`, t('telegram.agent.runsOn', { name: esc(bot.name), agent: `<b>${esc(agentName(bot.providerId, providers))}</b>` }), `<i>${t('telegram.agent.switching')}</i>`),
    options: usable.map((p) => ({ label: tick(p.id === bot.providerId, agentName(p.id, providers)), value: p.id })),
    perRow: 1,
  };
}

/** Its routines, two buttons each: run now, and pause or resume. */
export function routinesMenu(bot: Bot, routines: readonly Routine[]): MenuSpec {
  const mine = routines.filter((r) => r.botId === bot.id).slice(0, 15);
  return {
    kind: 'routine',
    text: mine.length
      ? card(`⏰ ${t('telegram.routines.of', { name: esc(bot.name) })}`, ...mine.map((r) => `${r.enabled ? '🟢' : '⏸'} <b>${esc(r.name)}</b> · ${esc(cronToHuman(r.schedule))}`))
      : card(`⏰ ${t('telegram.routines.title')}`, t('telegram.routines.none', { name: esc(bot.name) })),
    options: mine.flatMap((r) => [
      { label: `▶ ${cut(r.name, 24)}`, value: `run:${r.id}` },
      { label: r.enabled ? `⏸ ${t('telegram.routines.pause')}` : `🟢 ${t('telegram.routines.resume')}`, value: `${r.enabled ? 'off' : 'on'}:${r.id}` },
    ]),
    perRow: 2,
  };
}
