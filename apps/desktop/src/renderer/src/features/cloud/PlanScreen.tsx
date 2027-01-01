import { motion } from 'motion/react';
import { siteUrl } from '@appubot/protocol';
import { CreditCard } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { IS_WEB } from '../../lib/platform';
import { ui } from '../../lib/store';
import { useWebBrainStatus } from '../brain/webBrainStatus';
import { BotCrew } from '../onboarding/art';
import { Cta, Headline, Lead, QuietButton, rise } from '../onboarding/ui';
import { signOutOfCloud, useCloud } from './cloudAccount';
import { forgetCloud, useCloudLink } from './cloudClient';
import { usePausedCloud } from './CloudPane';

/** The web app with nothing in it the person may use: their free week ended or they can't have one, and the backend says phones and the web come with a plan. */
export function usePlanScreen(): boolean {
  const over = usePausedCloud() === 'week-over';
  const own = useCloudLink((s) => s.computer === 'cloud' && !s.team);
  const none = useWebBrainStatus((s) => s.status?.week === 'none') && own;
  return useWebBrainStatus((s) => s.status?.reach === 'plan') && (over || none) && IS_WEB;
}

/** It says so in the whole window's place, a saved copy of their chats included, with the plans, the desktop app, and the account (its data, deleting it) in Settings. */
export function PlanScreen() {
  const t = useT();
  const leaving = useCloud((s) => !!s.busy.signOut);
  const noWeek = useWebBrainStatus((s) => s.status?.week === 'none');
  // a paid plan of theirs ended since the free week: the week isn't what they lost
  const hadPlan = useCloud((s) => s.view?.account?.status === 'ended');
  return (
    <div className="relative flex h-full flex-col overflow-y-auto bg-content">
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-8 text-center">
        <motion.div {...rise(0, 12)} className="mb-8 [@media(max-height:640px)]:mb-5"><BotCrew /></motion.div>
        <motion.div {...rise(0.08, 8)} className="flex flex-col gap-3">
          <Headline>{t('brain.offer.planScreen')}</Headline>
          <Lead>{t(noWeek || hadPlan ? 'brain.offer.planScreen.free' : 'brain.offer.planScreen.line')}</Lead>
        </motion.div>
        <motion.div {...rise(0.16, 8)} className="mt-8 flex max-w-full flex-col items-center gap-1 [@media(max-height:640px)]:mt-5">
          <Cta title={t('billing.choosePlan')} icon={CreditCard} onClick={() => ui.openPlans()} />
          <QuietButton title={t('brain.offer.planScreen.desktop')} onClick={() => void native().openExternal(siteUrl('/download'))} />
        </motion.div>
      </div>
      <div className="flex shrink-0 justify-center gap-1 pb-5">
        <QuietButton title={t('common.settings')} onClick={() => ui.openSettings('account')} />
        <QuietButton title={t('cloud.account.signOut')} disabled={leaving} onClick={() => void signOutOfCloud().then((ok) => { if (ok) forgetCloud(); })} />
      </div>
    </div>
  );
}
