/** What a move has to tell, in words: a row each in its screen (`BringBots`), and the lines of the card after one that ran by itself. */
import { activeComputer } from '../../lib/gateway';
import { machineParams, t as words, tn } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { switchComputer } from '../cloud/cloudClient';
import { listNames } from '../transfer/transferPlan';
import { connectThere, leftNames, type BringItem } from './bring';
import type { Note } from './TravelScreen';

/** its row in Settings is the cloud's: that comes on screen first, where some bots stayed here */
async function signInThere(agent: string): Promise<void> {
  if (activeComputer() !== 'cloud') await switchComputer('cloud');
  if (activeComputer() === 'cloud') ui.signInToAgent(agent);
}

export const CHANNEL_NAMES: Record<string, string> = { telegram: 'Telegram', slack: 'Slack', discord: 'Discord', whatsapp: 'WhatsApp', imessage: 'iMessage' };

/** What the person should know, a row each: files or a bot that stay, a new name, a messenger it went quiet on. Nothing, most of the time. */
export function notesOf(items: BringItem[], paused: { id: string; name: string; bot: string; why?: string }[], finished: boolean): Note[] {
  const t = words;
  const machine = machineParams();
  const service = (kind: string) => CHANNEL_NAMES[kind] ?? kind;
  // before the press: only what it would take away
  const lost = (i: BringItem, key: string, name: string): Note[] => { const l = i.quiet.filter((q) => q.state === 'none'); return l.length ? [{ key: `${i.key}:lost`, title: t(key, { name, channel: listNames(l.map((q) => service(q.kind))) }) }] : []; };
  if (!finished) return items.flatMap((i) => lost(i, 'bring.willStop', i.name));
  return [
    // one sign-in for all the bots that use it
    ...[...Map.groupBy(items.filter((i) => i.status === 'done' && i.agent), (i) => i.agent!.id)].map(([id, by]): Note => ({ key: `agent:${id}`, title: by.length > 1 ? t('shared.turn.signIn.title', { agent: by[0]!.agent!.name }) : t('bring.agent', { name: by[0]!.named ?? by[0]!.name, agent: by[0]!.agent!.name }), does: t('bring.signIn'), act: () => { ui.closeModal(); void signInThere(id); } })),
    // it goes by itself once it is free
    ...items.filter((i) => i.later && i.kind === 'bot' && i.why).map((i) => ({ key: i.key, title: i.why! })),
    ...items.filter((i) => i.why && !i.later).map((i) => ({ key: i.key, title: t('bring.stayed', { name: i.name, ...machine }), line: i.why })),
    ...items.flatMap((i) => (i.status === 'done' ? [
      ...(i.left ? [{ key: `${i.key}:left`, title: tn('bring.filesStay', i.left.count, { name: i.name, ...machine }), line: leftNames(i.left) }] : []),
      ...(i.without ? [{ key: `${i.key}:without`, title: t('bring.without', { name: i.name, bots: i.without.join(', ') }) }] : []),
      ...(i.named ? [{ key: `${i.key}:named`, title: t('bring.named', { name: i.name, named: i.named }) }] : []),
      ...i.quiet.filter((q) => q.state !== 'none').map((q): Note => q.state === 'on' ? { key: `${i.key}:${q.id}`, title: t('bring.answers', { name: i.named ?? i.name, channel: service(q.kind) }) }
        : { key: `${i.key}:${q.id}`, title: t('bring.quiet', { name: i.named ?? i.name, channel: service(q.kind) }), ...(q.error ? { line: q.error } : {}), does: t('bring.connect'), busy: q.state === 'connecting', act: () => void connectThere(i, q) }),
      ...lost(i, 'bring.stopped', i.named ?? i.name),
    ] : [])),
    ...paused.map((w): Note => (w.why ? { key: `workflow:${w.id}`, title: t('bring.stayed', { name: w.name, ...machine }), line: w.why } : { key: `workflow:${w.id}`, title: t('bring.paused', { name: w.name, bot: w.bot, ...machine }) })),
  ];
}
