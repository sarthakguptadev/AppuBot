import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { cloudPromoCta, setupLater, withMachine } from '@appubot/chat-core';
import { ArrowRight, CalendarClock, Cloud, FolderSearch, MousePointerClick, type IconComponent } from '../../components/ui/icons';
import { BotAvatar, Icon, Spinner, cn } from '../../components/ui';
import { sendMessage } from '../../lib/actions';
import { machineParams, t, useT } from '../../lib/i18n';
import { COMPUTER_USE, PLATFORM } from '../../lib/platform';
import { ui, useStore } from '../../lib/store';
import { APPU_ORANGE } from './art';
import { StepShell } from './StepShell';

const SHEETS = PLATFORM === 'darwin' ? 'Numbers' : PLATFORM === 'win32' ? 'Excel' : 'LibreOffice Calc';

/** what to try first: one that reads files, one in an app (computer use), one on a schedule */
const tries = (): { icon: IconComponent; title: string; prompt: string }[] => [
  { icon: FolderSearch, title: t('onboarding.done.tidy'), prompt: t('onboarding.done.tidy.prompt') },
  ...(COMPUTER_USE ? [{ icon: MousePointerClick, title: t('onboarding.done.budget', { app: SHEETS }), prompt: t('onboarding.done.budget.prompt', { app: SHEETS }) }] : []),
  { icon: CalendarClock, title: t('onboarding.done.briefing'), prompt: t('onboarding.done.briefing.prompt') },
];

/**
 * The end: the first bot cheers, three things to try (one click sends it to that bot and opens the app on its chat) and
 * Start chatting, which finishes setup so the bot says hello by itself (the computer greets on `onboarded`). For
 * someone with no cloud computer, one quiet line under the three offers it once more (`onCloud`: on to the plans).
 */
export function DoneStep({ onBack, onFinish, finishing, onCloud, trialDays = 0, trialPrice }: {
  onBack: () => void;
  onFinish: () => Promise<boolean>;
  finishing: boolean;
  onCloud?: () => void;
  trialDays?: number;
  /** what the trial's days cost ("$1"), absent while they are free */
  trialPrice?: string | undefined;
}) {
  const t = useT();
  const TRY = tries();
  const bot = useStore((s) => s.bots[0]);
  const [sending, setSending] = useState<string | null>(null);
  const [cheer, setCheer] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setCheer(1), 450);
    return () => clearTimeout(timer);
  }, []);

  // a prompt goes first, so the bot answers it rather than greeting (it only greets an empty chat)
  const tryIt = async (prompt: string) => {
    if (!bot || sending) return;
    setSending(prompt);
    ui.selectBot(bot.id);
    const sent = await sendMessage(bot.id, null, prompt);
    if (!sent || !(await onFinish())) setSending(null);
  };

  return (
    <StepShell
      title={t('onboarding.done.title')}
      body={bot ? t('onboarding.done.ready', { name: bot.name }) : t('onboarding.done.tryOne')}
      hero={
        <BotAvatar bot={bot} color={bot ? undefined : APPU_ORANGE} size={124} cheerKey={cheer} />
      }
      onBack={onBack}
      primary={{ title: bot ? t('onboarding.done.sayHi', { name: bot.name }) : t('onboarding.done.start'), loading: finishing && !sending, disabled: !!sending, onClick: () => { if (bot) ui.selectBot(bot.id); void onFinish(); } }}
    >
      <div className={cn('grid w-full gap-3', TRY.length === 3 ? 'min-[760px]:grid-cols-3' : 'min-[760px]:grid-cols-2')}>
        {TRY.map((x, i) => (
          <motion.button
            key={x.title} type="button" disabled={!bot || !!sending} onClick={() => void tryIt(x.prompt)}
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.15 + 0.07 * i, ease: [0.25, 1, 0.5, 1] }}
            className={cn(
              'glass-raised squircle group flex flex-col rounded-[18px] p-4 text-start hover:bg-surface-2 disabled:pointer-events-none',
              sending && sending !== x.prompt && 'opacity-50',
            )}
          >
            <span className="flex w-full items-center justify-between">
              <span className="ab-pill flex size-8 items-center justify-center rounded-[10px] bg-accent-soft text-accent"><Icon icon={x.icon} size={16} /></span>
              {sending === x.prompt ? <Spinner size={14} className="text-muted" /> : <Icon icon={ArrowRight} size={15} className="text-muted opacity-0 transition-[opacity,translate] duration-150 group-hover:translate-x-0.5 group-hover:opacity-100" />}
            </span>
            <span className="mt-3 text-copy font-medium text-fg">{x.title}</span>
            <span className="mt-1 line-clamp-2 text-note leading-snug text-muted">{t('onboarding.quoted', { text: x.prompt })}</span>
          </motion.button>
        ))}
      </div>
      {onCloud ? (
        <motion.button
          type="button" onClick={onCloud} disabled={!!sending}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5, delay: 0.45 }}
          className="ab-pill squircle group mx-auto mt-5 flex max-w-full items-center gap-2.5 rounded-control px-3.5 py-2 text-start text-ui text-muted hover:bg-surface-2 hover:text-fg disabled:pointer-events-none"
        >
          <Icon icon={Cloud} size={16} className="shrink-0 text-accent" />
          <span className="min-w-0">{withMachine(setupLater().line, machineParams().machine)}</span>
          <span className="shrink-0 font-medium text-accent">{cloudPromoCta(trialDays, trialPrice)}</span>
          <Icon icon={ArrowRight} size={14} className="shrink-0 text-accent transition-[translate] duration-150 group-hover:translate-x-0.5" />
        </motion.button>
      ) : null}
    </StepShell>
  );
}
