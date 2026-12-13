// What a sent message's (i) shows (the desktop's info button, the phone's long-press sheet): where it came from, when exactly, and what it carried.
// Pure, so it's tested without the window; the machine's name is passed in ("Mac", "PC", "computer").
import { elapsedText } from './durations';
import { clockHours } from './format';
import { intlLocale, t, tn } from './i18n';
import type { Message } from '@appubot/protocol';

export type InfoSource = 'computer' | 'phone' | 'telegram' | 'routine' | 'appubot' | 'bot';
/** `text` is the row as the (i) menu shows it, worded like a reply's "Replied …": "From your Mac", "Sent Fri, …" */
export interface MessageInfoRow { label: string; value: string; text: string; note?: string }
export interface MessageInfo { source: InfoSource; rows: MessageInfoRow[] }

// each source's words are `shared.messageInfo.<key>.value`, `.from` and `.note` (`{machine}`: the machine's name)
const SOURCES: Record<Message['via'], { source: InfoSource; key: string; note?: boolean }> = {
  desktop: { source: 'computer', key: 'computer', note: true },
  mobile: { source: 'phone', key: 'phone', note: true },
  channel: { source: 'telegram', key: 'telegram', note: true },
  routine: { source: 'routine', key: 'routine', note: true },
  system: { source: 'appubot', key: 'appubot' },
  bot: { source: 'bot', key: 'bot', note: true },
};

/** the exact moment, seconds and year included */
export const exactTime = (t: number) =>
  new Date(t).toLocaleString(intlLocale(), { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', ...clockHours() });

/** a row: its label (`shared.messageInfo.<key>`) and its value, and the two as one line (`…<key>.text`) */
const row = (key: string, value: string): MessageInfoRow => ({ label: t(`shared.messageInfo.${key}`), value, text: t(`shared.messageInfo.${key}.text`, { value }) });

export function messageInfo(msg: Message, machine: string): MessageInfo {
  const from = SOURCES[msg.via] ?? SOURCES.desktop;
  const k = `shared.messageInfo.${from.key}`;
  const note = from.note ? t(`${k}.note`) : undefined;
  // a bot's message names the bot; a routine's prompt its routine (one from before routines were named on it: "A routine")
  const sender = msg.via === 'bot' && msg.from ? { value: msg.from.name, text: t('shared.messageInfo.fromBot', { name: msg.from.name }), note: t('shared.messageInfo.fromBot.note') }
    : msg.via === 'routine' && msg.routine?.name.trim() ? { value: msg.routine.name.trim(), text: t('shared.messageInfo.fromRoutine', { name: msg.routine.name.trim() }), note }
      : { value: t(`${k}.value`, { machine }), text: t(`${k}.from`, { machine }), note };
  const rows: MessageInfoRow[] = [
    { label: t('shared.messageInfo.from'), ...sender },
    row('sent', exactTime(msg.createdAt)),
  ];
  const voice = msg.parts.find((p) => p.type === 'voice');
  if (voice?.type === 'voice') rows.push(row('spoken', elapsedText(voice.durationMs)));
  const pictures = msg.parts.filter((p) => p.type === 'image').length;
  const files = msg.parts.filter((p) => p.type === 'file').length;
  const attached = [files && tn('shared.messageInfo.files', files), pictures && tn('shared.messageInfo.pictures', pictures)].filter(Boolean).join(', ');
  if (attached) rows.push(row('attached', attached));
  return { source: from.source, rows };
}
