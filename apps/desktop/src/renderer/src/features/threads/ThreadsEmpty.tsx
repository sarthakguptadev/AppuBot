/**
 * The Threads page with no threads yet: a two-line headline (its last word written by hand, drawn on from left to
 * right), two quiet lines under it, the box, and a faded sample board under that whose made-up errands move from
 * Waiting to Working to Needs you (samples.ts). The board is decoration: hidden from screen readers, never clicked.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import '@fontsource-variable/caveat/wght.css';
import type { BotMood } from '@appubot/chat-core';
import type { Bot } from '@appubot/protocol';
import { BotAvatar, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';
import { TaskGlyph } from './TaskGlyph';
import { SAMPLE_START, SAMPLE_STEP_MS, sampleOf, sampleSlots, type SampleSlot } from './samples';
import type { BoardStatus } from './board';

const SLOTS: { slot: SampleSlot; label: 'sidebar.needsYou' | 'threads.group.working' | 'threads.group.waiting'; status: BoardStatus }[] = [
  { slot: 'needs', label: 'sidebar.needsYou', status: 'done' },
  { slot: 'working', label: 'threads.group.working', status: 'working' },
  { slot: 'waiting', label: 'threads.group.waiting', status: 'queued' },
];
/** each sample's face as its errand moves: resting while it waits, at work, pleased once it has answered */
const MOOD = { waiting: 'rest', working: 'working', needs: 'happy' } as const satisfies Record<SampleSlot, BotMood>;
const ARRIVE = { duration: 0.62, ease: [0.16, 1, 0.3, 1] as const };
const MOVE = { duration: 0.76, ease: [0.22, 1, 0.36, 1] as const };
const LEAVE = { duration: 0.6, ease: 'easeOut' as const };

function SampleBoard({ bots }: { bots: readonly Bot[] }) {
  const t = useT();
  const reduce = useReducedMotion();
  const [n, setN] = useState(SAMPLE_START);
  useEffect(() => {
    if (reduce) { setN(SAMPLE_START); return; }
    const id = setInterval(() => setN((k) => k + 1), SAMPLE_STEP_MS);
    return () => clearInterval(id);
  }, [reduce]);
  const slots = sampleSlots(n);
  const face = (k: number) => (bots.length ? bots[k % bots.length] : undefined);
  return (
    <div aria-hidden inert className="threads-samples pointer-events-none mt-4 flex select-none flex-col gap-4 opacity-60">
      <LayoutGroup>
        {SLOTS.map(({ slot, label, status }) => {
          const k = slots[slot];
          return (
            <section key={slot} className="flex flex-col gap-0.5">
              <h2 className="flex items-center gap-1.5 px-2 py-1 text-ui text-muted">
                <span className="font-medium">{t(label)}</span>
                <span className="tabular-nums">1</span>
              </h2>
              <div className="relative h-9">
                <AnimatePresence initial={false} mode="popLayout">
                  {k !== null ? (
                    <motion.div
                      key={k}
                      layoutId={reduce ? undefined : `sample-${k}`}
                      initial={reduce || slot !== 'waiting' ? false : { opacity: 0, y: 10, scale: 0.97, filter: 'blur(4px)' }}
                      animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                      exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -8, filter: 'blur(3px)', transition: LEAVE }}
                      transition={{ ...ARRIVE, layout: MOVE }}
                      className="flex h-9 w-full min-w-0 items-center gap-3 rounded-[8px] px-2 text-copy"
                    >
                      <TaskGlyph status={status} />
                      <span className="min-w-0 flex-1 truncate text-fg-2">{t(sampleOf(k).title)}</span>
                      <span className={cn('shrink truncate text-ui', slot === 'needs' ? 'text-accent' : slot === 'working' ? 'text-fg-2' : 'text-muted')}>
                        {slot === 'needs' ? t('threads.status.done') : slot === 'working' ? t(sampleOf(k).doing) : t('sidebar.task.queued')}
                      </span>
                      {face(k) ? <BotAvatar bot={face(k)!} size={18} mood={MOOD[slot]} still={!!reduce} /> : <span className="size-[18px] shrink-0" />}
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            </section>
          );
        })}
      </LayoutGroup>
    </div>
  );
}

export function ThreadsEmpty({ bots, box }: { bots: readonly Bot[]; box: ReactNode }) {
  const t = useT();
  return (
    <div className="mx-auto flex min-h-full w-full max-w-[624px] flex-col px-6 pt-6 pb-8">
      <div className="flex-[1]" />
      <h2 className="text-center text-[32px] leading-[1.2] font-semibold tracking-[-0.01em]">
        <span className="block text-muted">{t('threads.empty.line1')}</span>
        <span className="block text-fg">
          <Trans k="threads.empty.line2" params={{ done: <span className="threads-hand text-accent">{t('threads.empty.done')}</span> }} />
        </span>
      </h2>
      <p className="mt-4 mb-7 text-center text-lead leading-[1.5] text-muted">
        <span className="block">{t('threads.empty.sub1')}</span>
        <span className="block">{t('threads.empty.sub2')}</span>
      </p>
      {box}
      <SampleBoard bots={bots} />
      <div className="flex-[2]" />
    </div>
  );
}
