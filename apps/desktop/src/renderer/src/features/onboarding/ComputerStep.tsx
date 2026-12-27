import { motion } from 'motion/react';
import { plansGiveCredits } from '@appubot/chat-core';
import { ChevronRight, Cloud, Laptop, type IconComponent } from '../../components/ui/icons';
import { Icon } from '../../components/ui';
import { machineParams, t, useT } from '../../lib/i18n';
import { useCloud } from '../cloud/cloudAccount';
import { BotCrew } from './art';
import { freeTag } from './offer';
import type { CloudStage } from './setupFlow';
import { StepShell } from './StepShell';
import { rise } from './ui';

function Choice({ icon, title, tag, price, line, onClick, delay }: {
  icon: IconComponent; title: string; tag?: string; price?: string; line: string; onClick: () => void; delay: number;
}) {
  return (
    <motion.button
      {...rise(delay, 10)}
      type="button" onClick={onClick}
      className="ab-press squircle group flex w-full items-center gap-4 rounded-[20px] bg-surface p-5 text-start shadow-[0_0_0_1px_var(--ab-border-subtle)] hover:bg-surface-2 focus-visible:outline-none"
    >
      <span className="squircle flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-surface-2 text-fg group-hover:bg-surface-3"><Icon icon={icon} size={23} /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-lead font-semibold text-fg">{title}</span>
          {tag ? <span className="ab-pill flex h-[22px] items-center rounded-[6px] bg-success-soft px-2 text-ui font-medium text-success">{tag}</span> : null}
        </span>
        {price ? <span className="text-copy font-medium text-fg">{price}</span> : null}
        <span className="text-copy text-fg-2">{line}</span>
      </span>
      <Icon icon={ChevronRight} size={18} className="shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5" />
    </motion.button>
  );
}

/** what the cloud computer's card says, from where the person stands with one */
function cloudCard(stage: CloudStage, price: string): { title: string; price?: string; line: string } {
  switch (stage.kind) {
    case 'ready': return { title: t('onboarding.computer.open', { name: stage.name }), line: t('onboarding.computer.ready') };
    case 'making': return { title: t('onboarding.computer.yours'), line: t('onboarding.computer.making') };
    case 'held': return { title: t('onboarding.computer.yours'), line: stage.label };
    default: return { title: t('onboarding.computer.get'), price, line: t('onboarding.computer.getLine', machineParams()) };
  }
}

/**
 * Where the bots work: both ways, the cloud computer first with its exact price ("3 days for $1, then from $19/mo":
 * offer.ts), then this computer, tagged Free. The cloud computer opens the plans; this computer goes on to the AI its
 * bots run on. Someone signed out who has an account signs in from the quiet link under them.
 */
export function ComputerStep({ stage, price, offered, onCloud, onOwn, onHave, onBack }: {
  stage: CloudStage;
  /** the cloud computer's price line */
  price: string;
  /** the cloud computer can be had here (else only this computer) */
  offered: boolean;
  onCloud: () => void;
  onOwn: () => void;
  /** signed out: sign in to find the computer they have */
  onHave?: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const cloud = cloudCard(stage, price);
  // the cloud whose plans give Usage Credits: a bot has a computer only while a job needs one
  const credits = useCloud((s) => plansGiveCredits(s.view?.catalog));
  const own = { title: t('onboarding.computer.useThis', machineParams()), line: t('onboarding.computer.useThisLine', machineParams()) };
  return (
    <StepShell
      hero={<BotCrew scale={1.1} />}
      title={t(credits ? 'onboarding.computer.titleCredits' : 'onboarding.computer.title')}
      body={t(credits ? 'onboarding.computer.bodyCredits' : 'onboarding.computer.body')}
      width="lg"
      onBack={onBack}
      secondary={onHave ? { title: t('onboarding.computer.haveAccount'), onClick: onHave } : undefined}
    >
      <div className={offered ? 'mx-auto grid max-w-[820px] grid-cols-1 gap-3 min-[900px]:grid-cols-2' : 'mx-auto max-w-[420px]'}>
        {offered ? <Choice icon={Cloud} title={cloud.title} price={cloud.price} line={cloud.line} onClick={onCloud} delay={0.14} /> : null}
        <Choice icon={Laptop} title={own.title} tag={freeTag()} line={own.line} onClick={onOwn} delay={offered ? 0.2 : 0.14} />
      </div>
    </StepShell>
  );
}
