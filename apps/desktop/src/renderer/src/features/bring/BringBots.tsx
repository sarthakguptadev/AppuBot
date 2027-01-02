/**
 * Bring your bots to the cloud (`TravelScreen`): no list, no choices, everything of each comes. The run is `bring.ts`;
 * Settings › Data opens it again.
 */
import { useEffect } from 'react';
import { Button } from '../../components/ui';
import { machineParams, tn, useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { autoRun, putAwayResult, useBringResult } from './auto';
import { weekAhead, useBrain } from '../brain/brainStore';
import { useCloud } from '../cloud/cloudAccount';
import { bringCount, bringPart, readBring, runBring, useBring, type BringItem } from './bring';
import { notesOf } from './notes';
import { TravelScreen, TravelStage, type Travelling } from './TravelScreen';

export function BringBots({ open }: { open: boolean }) {
  const t = useT();
  useEffect(() => { const { phase, auto } = useBring.getState(); if (open && phase !== 'running' && !(auto && phase === 'finished' && useBringResult.getState().result)) void readBring(); }, [open]);
  return <TravelScreen open={open} label={t('bring.title')}><Screen /></TravelScreen>;
}

function Screen() {
  const t = useT();
  const { phase, items, error, paused, auto } = useBring();
  const done = () => { if (auto) putAwayResult(); ui.closeModal(); };
  const machine = machineParams();
  const running = phase === 'running';
  const finished = phase === 'finished';
  const count = bringCount(items);
  const failed = items.some((i) => i.status === 'failed');
  const all = finished && !failed && !items.some((i) => i.status === 'stays' || i.later);
  const title = phase === 'reading' ? t('bring.reading') : phase === 'unread' ? t('bring.unread') : running ? t('bring.running') : finished ? (all ? t('bring.finished') : t('bring.some', { done: bringCount(items, true), all: items.filter((i) => i.kind === 'bot').length })) : t('bring.title');
  const ahead = useBrain((s) => weekAhead(s.view?.status));
  const days = useCloud((s) => s.view?.catalog?.freeCloud?.days);
  const stays = t('bring.stays', machine);
  const line = phase === 'unread' ? error : phase === 'reading' ? '' : running ? t('bring.keepWorking') : finished ? (bringCount(items, true) ? t('bring.backup', machine) : '') : ahead && days ? <>{t('onboarding.first.week', { days })}<br />{stays}</> : stays;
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
              {failed ? <Button size="xl" variant="ghost" onClick={() => void runBring(auto ? autoRun : undefined)}>{t('bring.again')}</Button> : null}
              <Button size="xl" variant="primary" onClick={done} autoFocus>{t('bring.done')}</Button>
            </>
            : phase === 'reading' ? null
            : <Button size="xl" variant="primary" disabled={!count} onClick={() => void runBring()} autoFocus>{tn('bring.go', count)}</Button>}
        </>
      )}
    />
  );
}
