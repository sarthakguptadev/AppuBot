/** The bots that go to the account by themselves (`auto.ts`), at the foot of the bots list: a line while they go, then what came of it. */
import { AnimatePresence, motion } from 'motion/react';
import { Button, Icon, Spinner } from '../../components/ui';
import { X } from '../../components/ui/icons';
import { machineParams, t as words, useT } from '../../lib/i18n';
import { EASE_OUT } from '../../lib/motion';
import { openResult, putAwayResult, useBringResult, type Result } from './auto';
import { bringCount, useBring } from './bring';
import { notesOf } from './notes';

/** the lines it shows by itself; the rest is in the screen */
const LINES = 3;

export function resultWords({ items, paused }: Result): { title: string; lines: string[]; more: boolean } {
  const bots = items.filter((i) => i.kind === 'bot');
  const done = bringCount(items, true);
  const notes = notesOf(items, paused, true);
  const one = !done && bots.length === 1 ? bots[0] : undefined;
  if (one) return { title: words('bring.stayed', { name: one.name, ...machineParams() }), lines: one.why ? [one.why] : [], more: notes.length > 1 };
  const whole = items.every((i) => i.status === 'done');
  return {
    title: whole ? words('bring.finished') : words('bring.some', { done, all: bots.length }),
    lines: notes.length ? notes.slice(0, LINES).map((n) => n.title) : whole ? [words('bring.backup', machineParams())] : [],
    more: notes.length > 0,
  };
}

export function BringCard() {
  const t = useT();
  const running = useBring((s) => s.phase === 'running' && !!s.auto);
  const result = useBringResult((s) => s.result);
  const said = !running && result ? resultWords(result) : null;
  return (
    <AnimatePresence initial={false} mode="wait">
      {running || said ? (
        <motion.section
          key={running ? 'running' : 'result'} aria-label={running ? t('bring.running') : said!.title} aria-live="polite" data-bring-card={running ? 'running' : 'result'}
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.22, ease: EASE_OUT }}
          className="shrink-0 px-2 pt-1.5"
        >
          {running ? (
            <button type="button" onClick={openResult} className="no-drag flex h-control-md w-full items-center gap-2.5 rounded-[10px] px-2.5 text-start text-ui text-muted outline-none hover:bg-surface-2 hover:text-fg focus-visible:text-fg">
              <Spinner size={12} />
              <span className="min-w-0 truncate">{t('bring.running')}</span>
            </button>
          ) : (
            <div className="squircle relative rounded-[14px] bg-surface-2 p-3">
              <h3 dir="auto" className="line-clamp-2 pe-6 text-ui font-medium tracking-ui text-fg">{said!.title}</h3>
              {said!.lines.map((l, i) => <p key={i} dir="auto" className="mt-0.5 line-clamp-2 text-ui text-muted">{l}</p>)}
              {said!.more ? <Button size="sm" variant="secondary" className="mt-2.5" onClick={openResult}>{t('nav.panel.details')}</Button> : null}
              <button
                type="button" onClick={putAwayResult} aria-label={t('bring.hide')} title={t('bring.hide')}
                className="no-drag ab-pill absolute end-2 top-2 grid size-control-xs place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg"
              >
                <Icon icon={X} size={12} strokeWidth={2.2} />
              </button>
            </div>
          )}
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
