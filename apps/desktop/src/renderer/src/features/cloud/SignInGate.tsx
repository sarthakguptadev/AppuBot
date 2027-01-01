import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { LogIn, RefreshCw } from '../../components/ui/icons';
import { CONTACT_URL, PRIVACY_URL, TERMS_URL } from '../../lib/links';
import { SaidHere, useSpot } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { useStore } from '../../lib/store';
import { BotCrew } from '../onboarding/art';
import { Cta, Headline, Lead, QuietButton, rise } from '../onboarding/ui';
import { loadCloud, signInToCloud, useCloud } from './cloudAccount';
import { openForNow } from './signInFirst';

function LinkText({ title, url }: { title: string; url: string }) {
  return (
    <button type="button" onClick={() => void native().openExternal(url)} className="no-drag rounded-[6px] px-1 text-note text-muted underline underline-offset-2 hover:text-fg-2 focus-visible:outline-none">
      {title}
    </button>
  );
}

/**
 * The sign-in before anything else (signInFirst.ts): the crew, one headline, Sign in (the browser's page: Google, Apple
 * or an email) with Create account under it, and the Terms, the Privacy and a way to write to us. Someone with bots
 * here reads that they stay. While the browser is out it says to finish there, and Sign in becomes Open again. With
 * the cloud out of reach it says so, tries again, and lets someone with bots here go on. Signing in lifts it: setup
 * follows on a new install, the app as it was otherwise.
 */
export function SignInGate() {
  const t = useT();
  const said = useSpot('page');
  const busy = useCloud((s) => !!s.busy.signIn);
  const loading = useCloud((s) => s.loading);
  const error = useCloud((s) => s.view?.error);
  const unreached = useCloud((s) => !!s.view && !s.view.catalog);
  const botsHere = useStore((s) => !!s.settings?.onboarded && s.bots.length > 0);
  const [clicked, setClicked] = useState(false);
  const waiting = useCloud((s) => !!s.view?.signingIn) || clicked;
  // the browser may take a while (a new account verifies its email): Sign in comes back after a few minutes
  useEffect(() => {
    if (!clicked) return undefined;
    const timer = setTimeout(() => setClicked(false), 5 * 60_000);
    return () => clearTimeout(timer);
  }, [clicked]);
  useEffect(() => { if (error) setClicked(false); }, [error]);
  useEffect(() => {
    if (!unreached) return undefined;
    const again = () => void loadCloud(true);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [unreached]);
  const go = async (signup?: boolean) => { if (await signInToCloud(signup ? { signup } : {})) setClicked(true); };
  const lead = waiting ? t('cloud.signIn.waiting.desc') : botsHere ? t('cloud.signIn.here') : null;

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-content">
      <div className="drag h-12 shrink-0" />
      <SaidHere spot={said} look="strip" />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-10 text-center">
        <motion.div {...rise(0, 12)} className="mb-8 [@media(max-height:640px)]:mb-5"><BotCrew /></motion.div>
        <motion.div {...rise(0.08, 8)}>
          <Headline>{unreached ? t('cloud.itself.unreachable') : waiting ? t('cloud.signIn.waiting') : t('cloud.signIn.title')}</Headline>
          {lead && !unreached ? <Lead className="mt-3">{lead}</Lead> : null}
        </motion.div>
        {error ? <p className="selectable mt-3 max-w-[420px] text-copy text-danger">{error}</p> : null}
        <motion.div {...rise(0.16, 8)} className="mt-8 flex flex-col items-center gap-1 [@media(max-height:640px)]:mt-5">
          {unreached ? (
            <>
              <Cta title={t('cloud.tryAgain')} icon={RefreshCw} loading={loading} onClick={() => void loadCloud(true)} autoFocus />
              {botsHere ? <QuietButton title={t('cloud.signIn.skip')} onClick={openForNow} /> : null}
            </>
          ) : (
            <>
              <Cta title={waiting ? t('cloud.signIn.openAgain') : t('cloud.signIn.button')} icon={LogIn} loading={busy} onClick={() => void go()} autoFocus />
              <QuietButton title={t('ctx.createAccount')} onClick={() => void go(true)} disabled={busy} />
            </>
          )}
        </motion.div>
      </div>
      <div className="flex shrink-0 justify-center gap-3 pb-7">
        <LinkText title={t('onboarding.terms')} url={TERMS_URL} />
        <LinkText title={t('onboarding.privacy')} url={PRIVACY_URL} />
        <LinkText title={t('shared.paywall.contactUs')} url={CONTACT_URL} />
      </div>
    </div>
  );
}
