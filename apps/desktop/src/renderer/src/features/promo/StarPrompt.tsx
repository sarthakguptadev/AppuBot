/**
 * Asking once for a star on GitHub: a small dialog, only where AppuBot can star the repository itself (the GitHub CLI
 * signed in on this computer, or GitHub connected in Apps; main's `githubStar` decides, and keeps the answer across
 * updates). It waits for a quiet moment: a while into the app, nothing else on screen, no bot working or asking.
 * A click on "Star on GitHub" stars it with no browser; when that fails the repository's page opens instead.
 */
import { useEffect, useRef, useState } from 'react';
import { AppLogo } from '../apps/AppRow';
import { Button, Dialog, Icon, useDialogOpen } from '../../components/ui';
import { Check } from '../../components/ui/icons';
import githubLogo from '../../assets/app-logos/github.svg';
import { onTurnDone } from '../../lib/events';
import { useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { macSystemOf, useStore } from '../../lib/store';
import { useApprovalsOnScreen } from '../chat/approvalsOnScreen';
import { useInFront } from '../whatsNew/WhatsNew';
import { STAR_OPEN_DELAY_MS, STAR_SETTLE_MS, STAR_THANKS_MS, starPromptOpensNow } from './starMoment';

const STAR_PAGE = 'https://github.com/sarthakguptadev/AppuBot';
/** the mocks' page shows it at once: `?star=ask|thanks|opened` */
const PREVIEW = import.meta.env.VITE_APPUBOT_MOCK === '1' && typeof location !== 'undefined' ? new URLSearchParams(location.search).get('star') : null;

type Phase = 'closed' | 'ask' | 'starring' | 'thanks' | 'opened' | 'unopened';

/** asked main this launch (at most once) */
let checked = false;
/** told main of a finished reply this launch */
let toldFinished = false;

export function StarPrompt() {
  const t = useT();
  const api = native().githubStar;
  const onboarded = useStore((s) => s.settings?.onboarded ?? false);
  const loaded = useStore((s) => s.hydrated && s.conn === 'connected');
  const covered = useStore((s) => s.settingsSection !== null || s.quitPrompt !== null || s.modal !== null || s.voiceMode !== null || !!macSystemOf(s)?.update?.required);
  // a bot at work, or waiting on the person (a question, a step to review)
  const working = useStore((s) => s.threads.some((x) => x.status === 'running' || x.status === 'waiting') || s.pendingPermissions.some((p) => !p.resolvedAt));
  const asking = useApprovalsOnScreen();
  const dialog = useDialogOpen();
  const inFront = useInFront();
  const [settled, setSettled] = useState(false);
  const [due, setDue] = useState(false);
  const [phase, setPhase] = useState<Phase>(PREVIEW === 'ask' || PREVIEW === 'thanks' || PREVIEW === 'opened' ? PREVIEW : 'closed');
  const open = phase !== 'closed';
  // keeps its face while it animates out
  const face = useRef<Phase>('ask');
  if (open) face.current = phase;

  useEffect(() => {
    const id = window.setTimeout(() => setSettled(true), STAR_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, []);
  // a bot's first finished reply counts toward asking (on a later launch)
  useEffect(() => {
    if (!api) return;
    return onTurnDone((_thread, _bot, status) => {
      if (status !== 'complete' || toldFinished) return;
      toldFinished = true;
      void api({ op: 'finished' }).catch(() => undefined);
    });
  }, [api]);

  const free = starPromptOpensNow({ available: !!api, onboarded, loaded, inFront, settled, busy: covered || dialog || asking || working });
  useEffect(() => {
    if (!free || !api || phase !== 'closed') return;
    const id = window.setTimeout(() => {
      if (due) { setDue(false); setPhase('ask'); return; }
      if (checked) return;
      checked = true;
      void api({ op: 'check' }).then((r) => { if (r.show) setDue(true); }).catch(() => undefined);
    }, STAR_OPEN_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [free, api, due, phase]);

  useEffect(() => {
    if (phase !== 'thanks' || PREVIEW) return;
    const id = window.setTimeout(() => setPhase('closed'), STAR_THANKS_MS);
    return () => window.clearTimeout(id);
  }, [phase]);

  const answer = (a: 'later' | 'never') => {
    setPhase('closed');
    void api?.({ op: 'answer', answer: a }).catch(() => undefined);
  };
  const star = async () => {
    setPhase('starring');
    const r = await api?.({ op: 'star' }).catch(() => null);
    setPhase(r?.starred ? 'thanks' : r?.opened ? 'opened' : 'unopened');
  };
  const onClose = () => {
    if (phase === 'ask') answer('later');
    else if (phase !== 'starring') setPhase('closed');
  };

  const shown = face.current;
  const asked = shown === 'ask' || shown === 'starring';
  const failed = shown === 'opened' || shown === 'unopened';
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      label={asked ? t('star.title') : failed ? t('star.failed') : t('star.thanks')}
      hideClose
      bodyClassName={shown === 'thanks' ? 'py-5' : 'pt-6 pb-5'}
      footer={asked ? (
        <div className="flex w-full flex-col items-center gap-1.5">
          <div className="grid w-full grid-cols-2 gap-2">
            <Button variant="secondary" disabled={shown === 'starring'} onClick={() => answer('later')}>{t('star.notNow')}</Button>
            <Button variant="primary" data-autofocus loading={shown === 'starring'} onClick={() => void star()}>{t('star.star')}</Button>
          </div>
          <Button variant="plain" size="xs" disabled={shown === 'starring'} onClick={() => answer('never')}>{t('star.never')}</Button>
        </div>
      ) : failed ? (
        <>
          {shown === 'unopened' ? <Button variant="ghost" onClick={() => { void native().openExternal(STAR_PAGE).catch(() => undefined); setPhase('closed'); }}>{t('star.open')}</Button> : null}
          <Button variant="primary" data-autofocus onClick={() => setPhase('closed')}>{t('common.close')}</Button>
        </>
      ) : undefined}
    >
      {shown === 'thanks' ? (
        <div role="status" className="flex items-center justify-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-success-soft text-success"><Icon icon={Check} size={16} /></span>
          <p className="text-lead font-semibold tracking-ui text-fg">{t('star.thanks')}</p>
        </div>
      ) : (
        <div className="flex gap-4">
          <AppLogo toolkit={{ name: 'GitHub', logo: githubLogo }} size={40} />
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 className="text-lead font-semibold tracking-ui text-fg">{failed ? t('star.failed') : t('star.title')}</h2>
            {shown === 'unopened' ? null : <p className="mt-1 text-copy text-muted">{failed ? t('star.opened') : t('star.body')}</p>}
          </div>
        </div>
      )}
    </Dialog>
  );
}
