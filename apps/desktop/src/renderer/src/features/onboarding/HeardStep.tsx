import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { ProfileTraits } from '@appubot/chat-core/analytics';
import { BotAvatar, Button } from '../../components/ui';
import { setTraits } from '../../lib/analytics';
import { useT } from '../../lib/i18n';
import { APPU_ORANGE } from './art';
import { StepShell } from './StepShell';

type HeardFrom = NonNullable<ProfileTraits['heard_from']>;

/** the answers, brands by their own names */
const CHOICES: { id: HeardFrom; label: string | null }[] = [
  { id: 'x', label: 'X' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'github', label: 'GitHub' },
  { id: 'friend', label: null },
  { id: 'search', label: null },
  { id: 'other', label: null },
];

/**
 * One optional question: where the person heard of AppuBot (kept on them as `heard_from`, so a payment can be traced
 * to where it came from). A pick goes straight on; Skip goes on without.
 */
export function HeardStep({ onNext, onSkip = onNext, onBack }: { onNext: () => void; onSkip?: () => void; onBack: () => void }) {
  const t = useT();
  const [cheer, setCheer] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setCheer(1), 450);
    return () => clearTimeout(timer);
  }, []);
  const pick = (id: HeardFrom) => {
    setTraits({ heard_from: id });
    onNext();
  };
  return (
    <StepShell
      hero={<BotAvatar color={APPU_ORANGE} size={124} cheerKey={cheer} />}
      title={t('onboarding.heard.title')}
      width="sm"
      onBack={onBack}
      secondary={{ title: t('onboarding.skip'), onClick: onSkip }}
    >
      <div className="flex flex-wrap justify-center gap-2">
        {CHOICES.map((c, i) => (
          <motion.div key={c.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.12 + 0.04 * i, ease: [0.25, 1, 0.5, 1] }}>
            <Button size="md" variant="secondary" onClick={() => pick(c.id)}>{c.label ?? t(`onboarding.heard.${c.id}`)}</Button>
          </motion.div>
        ))}
      </div>
    </StepShell>
  );
}
