import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useT } from '../../lib/i18n';
import { EASE_OUT } from '../../lib/motion';
import { MockAway, MockChat, MockLive } from './mocks';
import { Cta, Headline, Lead, PageDots, QuietButton, TopBar } from './ui';

const SLIDES = [
  { key: 'job', Mock: MockChat },
  { key: 'live', Mock: MockLive },
  { key: 'away', Mock: MockAway },
] as const;

const MOCK_WIDTH = 420;

/**
 * What AppuBot does, in three slides, each one outcome drawn with the app's own parts (mocks.tsx): give a bot a job
 * and get it done; watch its computer's screen live and take over; it keeps working while you're away. Stepped with
 * Next or the arrow keys; dots at the top; Skip on the right. Then the demo bot.
 */
export function TourStep({ onNext, onSkip = onNext, onBack }: { onNext: () => void; onSkip?: () => void; onBack: () => void }) {
  const t = useT();
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState(1);
  const last = index === SLIDES.length - 1;
  const go = (to: number) => {
    if (to < 0) { onBack(); return; }
    if (to >= SLIDES.length) { onNext(); return; }
    setDir(to > index ? 1 : -1);
    setIndex(to);
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  });
  const { key, Mock } = SLIDES[index]!;
  const title = t(`onboarding.tour.${key}`);
  const body = t(`onboarding.tour.${key}.body`);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar
        onBack={() => go(index - 1)}
        center={<PageDots index={index} count={SLIDES.length} />}
        right={last ? undefined : <QuietButton title={t('onboarding.skip')} onClick={onSkip} />}
      />
      <div className="flex min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-10">
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={index} custom={dir}
            initial={{ opacity: 0, x: 40 * dir }} animate={{ opacity: 1, x: 0, transition: { duration: 0.42, ease: EASE_OUT } }}
            exit={{ opacity: 0, x: -30 * dir, transition: { duration: 0.16 } }}
            className="m-auto flex flex-col items-center gap-9 py-4 [@media(max-height:760px)]:gap-6"
          >
            <div aria-hidden><Mock width={MOCK_WIDTH} playing /></div>
            <div className="flex max-w-[520px] flex-col items-center gap-3">
              <Headline>{title}</Headline>
              <Lead>{body}</Lead>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
      <footer className="flex shrink-0 flex-col items-center px-10 pt-3 pb-7 [@media(max-height:760px)]:pb-4">
        <Cta title={last ? t('onboarding.tour.tryDemo') : t('onboarding.next')} onClick={() => go(index + 1)} />
      </footer>
    </div>
  );
}
