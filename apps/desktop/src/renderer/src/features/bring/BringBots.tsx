/**
 * Bring your bots to the cloud (`TravelScreen`): no list, no choices, everything of each comes. The run is `bring.ts`;
 * Settings › Data opens it again.
 */
import { useEffect } from 'react';
import { Button } from '../../components/ui';
import { machineParams, t as words, tn, useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { listNames } from '../transfer/transferPlan';
import { bringCount, bringPart, connectThere, leftNames, readBring, runBring, useBring, type BringItem } from './bring';
import { TravelScreen, TravelStage, type Note, type Travelling } from './TravelScreen';

const CHANNEL_NAMES: Record<string, string> = { telegram: 'Telegram', slack: 'Slack', discord: 'Discord', whatsapp: 'WhatsApp', imessage: 'iMessage' };

export function BringBots({ open }: { open: boolean }) {
  const t = useT();
  useEffect(() => { if (open && useBring.getState().phase !== 'running') void readBring(); }, [open]);
  return <TravelScreen open={open} label={t('bring.title')}><Screen /></TravelScreen>;
}

function Screen() {
  const t = useT();
  const { phase, items, error, paused } = useBring();
  const machine = machineParams();
  const running = phase === 'running';
  const finished = phase === 'finished';
  const count = bringCount(items);
  const failed = items.some((i) => i.status === 'failed');
  const all = finished && !failed && !items.some((i) => i.status === 'stays');
  const title = phase === 'reading' ? t('bring.reading') : phase === 'unread' ? t('bring.unread') : running ? t('bring.running') : finished ? (all ? t('bring.finished') : t('bring.some', { done: bringCount(items, true), all: items.filter((i) => i.kind === 'bot').length })) : t('bring.title');
  const line = phase === 'unread' ? error : phase === 'reading' ? '' : running ? t('bring.keepWorking') : finished ? t('bring.backup', machine) : t('bring.stays', machine);
  const looks = new Map(items.flatMap((i) => (i.bot ? [[i.id, i.bot.bot] as const] : [])));
  const row = (i: BringItem): Travelling => ({
    key: i.key, name: i.status === 'done' && i.named ? i.named : i.name, status: i.status,
    ...(i.bot ? { bot: i.bot.bot, ...(i.bot.character ? { character: i.bot.character } : {}) } : { members: (i.group?.botIds ?? []).flatMap((id) => looks.get(id) ?? []) }),
  });
  return (
    <TravelStage
      label={t('bring.title')} wordsKey={`${phase}:${all}`} title={title} line={line} running={running} part={bringPart(items)}
      items={items.map(row)} still={phase === 'ready' || finished}
      notes={finished || phase === 'ready' ? notesOf(items, paused, finished) : []}
      buttons={(
        <>
          {phase === 'ready' || phase === 'unread' || phase === 'reading' ? <Button size="xl" variant="ghost" onClick={ui.closeModal}>{t('bring.notNow')}</Button> : null}
          {running ? <Button size="xl" variant="secondary" onClick={ui.closeModal}>{t('bring.hide')}</Button>
            : phase === 'unread' ? <Button size="xl" variant="primary" onClick={() => void readBring()}>{t('bring.again')}</Button>
            : finished ? <>
              {failed ? <Button size="xl" variant="ghost" onClick={() => void runBring()}>{t('bring.again')}</Button> : null}
              <Button size="xl" variant="primary" onClick={ui.closeModal} autoFocus>{t('bring.done')}</Button>
            </>
            : phase === 'reading' ? null
            : <Button size="xl" variant="primary" disabled={!count} onClick={() => void runBring()} autoFocus>{tn('bring.go', count)}</Button>}
        </>
      )}
    />
  );
}

/** What the person should know, a row each: files or a bot that stay, a new name, a messenger it went quiet on. Nothing, most of the time. */
function notesOf(items: BringItem[], paused: { id: string; name: string; bot: string; why?: string }[], finished: boolean): Note[] {
  const t = words;
  const machine = machineParams();
  const service = (kind: string) => CHANNEL_NAMES[kind] ?? kind;
  // before the press: only what it would take away
  const lost = (i: BringItem, key: string, name: string): Note[] => { const l = i.quiet.filter((q) => q.state === 'none'); return l.length ? [{ key: `${i.key}:lost`, title: t(key, { name, channel: listNames(l.map((q) => service(q.kind))) }) }] : []; };
  if (!finished) return items.flatMap((i) => lost(i, 'bring.willStop', i.name));
  return [
    // one sign-in for all the bots that use it
    ...[...Map.groupBy(items.filter((i) => i.status === 'done' && i.agent), (i) => i.agent!.id)].map(([id, by]): Note => ({ key: `agent:${id}`, title: by.length > 1 ? t('shared.turn.signIn.title', { agent: by[0]!.agent!.name }) : t('bring.agent', { name: by[0]!.named ?? by[0]!.name, agent: by[0]!.agent!.name }), does: t('bring.signIn'), act: () => { ui.closeModal(); ui.signInToAgent(id); } })),
    ...items.filter((i) => i.why).map((i) => ({ key: i.key, title: t('bring.stayed', { name: i.name, ...machine }), line: i.why })),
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
