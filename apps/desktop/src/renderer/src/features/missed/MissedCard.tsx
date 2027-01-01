/** The card of `missed.ts`, at the foot of the bots list in the cloud card's place. */
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { MissedRun } from '@appubot/protocol';
import { Button, Icon, Spinner } from '../../components/ui';
import { X } from '../../components/ui/icons';
import { toastCallError } from '../../lib/actions';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { EASE_OUT } from '../../lib/motion';
import { macSystemOf, useStore } from '../../lib/store';
import { useBrain } from '../brain/brainStore';
import { useCloud } from '../cloud/cloudAccount';
import { missedOffer, missedToSay, missedWords, putAway, runInCloud, useMissedSeen, type MissedOffer } from './missed';

/** What the card says now, and what it offers: null where it doesn't show. */
export function useMissed(): { runs: MissedRun[]; offer: Exclude<MissedOffer, null> } | null {
  const now = useNow(60_000);
  const missed = useStore((s) => macSystemOf(s)?.missedRuns);
  const seen = useMissedSeen();
  const status = useBrain((s) => s.view?.status);
  const view = useCloud((s) => s.view);
  const offer = missedOffer(view, status, now);
  const runs = offer ? missedToSay(missed, seen, now) : [];
  return offer && runs.length ? { runs, offer } : null;
}

export function MissedCard() {
  const t = useT();
  const shows = useMissed();
  const [busy, setBusy] = useState(false);
  const words = shows ? missedWords(shows.runs) : null;
  const go = async () => {
    if (!shows || busy) return;
    setBusy(true);
    try { await runInCloud(shows.offer); putAway(); } catch (e) { toastCallError(e); }
    setBusy(false);
  };
  return (
    <AnimatePresence initial={false}>
      {shows && words ? (
        <motion.section
          key="missed" aria-label={words.title}
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.22, ease: EASE_OUT }}
          className="shrink-0 px-2 pt-1.5"
        >
          <div className="squircle relative rounded-[14px] bg-surface-2 p-3">
            <h3 dir="auto" className="line-clamp-2 pe-6 text-ui font-medium tracking-ui text-fg">{words.title}</h3>
            {words.line ? <p className="mt-0.5 text-ui text-muted">{words.line}</p> : null}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void go()}>{t('missed.run')}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => putAway(true)}>{t('missed.never')}</Button>
            </div>
            {/* the spinner in the ✕'s place: one in the button would widen it and move the rest */}
            {busy ? <Spinner size={12} className="absolute end-3.5 top-3.5 text-muted" /> : <button
              type="button" onClick={() => putAway()} aria-label={t('cloud.card.hide')} title={t('cloud.card.hide')}
              className="no-drag ab-pill absolute end-2 top-2 grid size-control-xs place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg"
            >
              <Icon icon={X} size={12} strokeWidth={2.2} />
            </button>}
          </div>
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
