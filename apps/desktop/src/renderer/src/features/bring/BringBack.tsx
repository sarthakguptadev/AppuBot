/** Bring your bots back to this computer (`TravelScreen`), from a cloud no plan runs: the run is `back.ts`. */
import { useEffect } from 'react';
import { Button } from '../../components/ui';
import { machineParams, tn, useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { backPart, readBack, runBack, useBack } from './back';
import { useKeysStay } from './elsewhere';
import { TravelScreen, TravelStage, type Travelling } from './TravelScreen';

export function BringBack({ open }: { open: boolean }) {
  const t = useT();
  useEffect(() => { if (open) readBack(); }, [open]);
  return <TravelScreen open={open} label={t('bring.back.title', machineParams())}><Screen /></TravelScreen>;
}

function Screen() {
  const t = useT();
  const { phase, items, groups, error } = useBack();
  const keys = useKeysStay(true);
  const machine = machineParams();
  const running = phase === 'running';
  const stuck = phase === 'failed';
  const finished = phase === 'finished';
  const done = items.filter((i) => i.status === 'done').length;
  const all = finished && done === items.length;
  const title = running ? t('bring.back.running') : stuck ? t('bring.back.failed') : finished ? (all ? t('bring.back.finished', machine) : t('bring.back.some', { done, all: items.length })) : t('bring.back.title', machine);
  const line = running ? t('bring.keepWorking') : stuck ? error : finished ? '' : <>{t('bring.back.stays')}{keys ? <><br />{t('bring.back.keys')}</> : null}</>;
  // a group comes once its bots have: with the ones that did
  const rows = groups.map((g): Travelling => {
    const its = items.filter((i) => g.botIds.includes(i.key));
    return { key: `group:${g.id}`, name: g.name, members: its.flatMap((i) => i.bot ?? []), status: finished ? (its.some((i) => i.status === 'done') ? 'done' : 'failed') : running ? 'running' : 'waiting' };
  });
  return (
    <TravelStage
      label={t('bring.back.title', machine)} wordsKey={`${phase}:${all}`} title={title} line={line} running={running} part={backPart(items)}
      items={[...items, ...rows]} still={!running}
      notes={finished ? items.filter((i) => i.status === 'failed').map((i) => ({ key: i.key, title: t('bring.back.stayed', { name: i.name }), ...(i.why ? { line: i.why } : {}) })) : []}
      buttons={running ? <Button size="xl" variant="secondary" onClick={ui.closeModal}>{t('bring.hide')}</Button>
        : finished ? <>
          {all ? null : <Button size="xl" variant="ghost" onClick={() => void runBack()}>{t('bring.again')}</Button>}
          <Button size="xl" variant="primary" onClick={ui.closeModal} autoFocus>{t('bring.done')}</Button>
        </>
        : <>
          <Button size="xl" variant="ghost" onClick={ui.closeModal}>{t('bring.notNow')}</Button>
          <Button size="xl" variant="primary" onClick={() => void runBack()} autoFocus>{stuck ? t('bring.again') : items.length ? tn('bring.back.go', items.length) : t('bring.back.press')}</Button>
        </>}
    />
  );
}
