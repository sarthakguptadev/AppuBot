import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from '../../components/ui/icons';
import { Button, Icon } from '../../components/ui';
import { setTraits } from '../../lib/analytics';
import { useT } from '../../lib/i18n';
import { EASE_OUT } from '../../lib/motion';
import { useStore, type AppState } from '../../lib/store';
import { askHeard, heardAsked } from './firstRunFlow';
import { HEARD_CHOICES, type HeardFrom } from './heard';

/** the person wrote something and a bot has answered it */
export const answered = (s: Pick<AppState, 'convo'>): boolean => Object.values(s.convo).some((c) => {
  const wrote = c.ids.findIndex((id) => c.byId[id]?.role === 'user' && (c.byId[id].via === 'desktop' || c.byId[id].via === 'mobile'));
  return wrote >= 0 && c.ids.slice(wrote + 1).some((id) => c.byId[id]?.role === 'agent' && c.byId[id].status === 'complete');
});

/**
 * Where the person heard of AppuBot (kept on them as `heard_from`, so a payment can be traced to where it came from):
 * one optional question at the foot of the bots list, once, after their first answer. A pick or ✕ puts it away for good.
 */
export function HeardCard() {
  const [open, setOpen] = useState(heardAsked);
  return open ? <Card onDone={() => { askHeard(false); setOpen(false); }} /> : null;
}

function Card({ onDone }: { onDone: () => void }) {
  const t = useT();
  const now = useStore(answered);
  const [due, setDue] = useState(now);
  const [gone, setGone] = useState(false);
  useEffect(() => { if (now) setDue(true); }, [now]);
  const pick = (id: HeardFrom) => { setTraits({ heard_from: id }); setGone(true); };
  return (
    <AnimatePresence onExitComplete={onDone}>
      {due && !gone ? (
        <motion.section
          key="heard" aria-label={t('onboarding.heard.title')}
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.22, ease: EASE_OUT }}
          className="shrink-0 px-2 pt-1.5"
        >
          <div className="squircle relative rounded-[14px] bg-surface-2 p-3">
            <h3 className="pe-6 text-ui font-medium tracking-ui text-fg">{t('onboarding.heard.title')}</h3>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {HEARD_CHOICES.map((c) => <Button key={c.id} size="sm" variant="secondary" onClick={() => pick(c.id)}>{c.label ?? t(`onboarding.heard.${c.id}`)}</Button>)}
            </div>
            <button
              type="button" onClick={() => setGone(true)} aria-label={t('cloud.card.hide')} title={t('cloud.card.hide')}
              className="no-drag ab-pill absolute end-2 top-2 grid size-control-xs place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg"
            >
              <Icon icon={X} size={12} strokeWidth={2.2} />
            </button>
          </div>
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
