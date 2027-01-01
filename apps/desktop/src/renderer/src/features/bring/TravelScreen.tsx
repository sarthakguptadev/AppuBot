/**
 * The full-window screen of a move between this computer and the account, both ways (`BringBots`, `BringBack`): the bots
 * themselves, one line, one button. The same bots stay in the same places while they go and once they are there, so what
 * changes is only how each one looks: waiting it is faint, on its way it is at work, there it is itself again with a
 * check. It can be put away at any moment; the run goes on outside it.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { Bot, ExportableBot } from '@appubot/protocol';
import { BotAvatar, Button, Icon, cn, useModalPresence } from '../../components/ui';
import { Check } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';
import { EASE_OUT } from '../../lib/motion';
import { ui } from '../../lib/store';
import { GroupMembers } from '../transfer/GroupMembers';

const FACE = 64;
const WORDS = { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } }, exit: { opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } } } as const;

export interface Travelling { key: string; name: string; status: 'waiting' | 'running' | 'done' | 'failed' | 'stays'; bot?: Bot; /** what it wears, where this computer may not have it */ character?: ExportableBot['character']; /** a group: its bots */ members?: Bot[] }
export interface Note { key: string; title: string; line?: string; act?: () => void; does?: string; busy?: boolean }

export function TravelScreen({ open, label, children }: { open: boolean; label: string; children: ReactNode }) {
  useModalPresence(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); ui.closeModal(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="bring" role="dialog" aria-modal="true" aria-label={label} data-bring
          className="fixed inset-0 z-[71] flex flex-col overflow-hidden bg-content text-fg"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: EASE_OUT }}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

/** `wordsKey`: changes when the words do, which then cross over. `still`: nothing is on its way, so a waiting bot isn't faint. */
export function TravelStage({ label, wordsKey, title, line, items, still, part, running, buttons, notes }: {
  label: string; wordsKey: string; title: string; line?: string | undefined; items: readonly Travelling[]; still: boolean; part: number; running: boolean; buttons: ReactNode; notes: readonly Note[];
}) {
  return (
    <>
      <div className="drag h-16 shrink-0" />
      {/* the middle of the window is the bots and the button; the notes come in below, so nothing moves for them */}
      <div className="grid min-h-0 flex-1 grid-rows-[1fr_auto_1fr] justify-items-center overflow-y-auto px-10 pb-16 [@media(max-height:720px)]:pb-6">
        <div aria-hidden />
        <div className="flex w-full flex-col items-center">
          <div className="relative h-[84px] w-full shrink-0 text-center" aria-live="polite">
            <AnimatePresence initial={false}>
              <motion.div key={wordsKey} {...WORDS} className="absolute inset-x-0 top-0">
                <h1 className="font-display text-display font-medium tracking-display text-balance text-fg [@media(max-height:720px)]:text-heading">{title}</h1>
                <p className="mt-2.5 text-lead text-fg-2 [@media(max-height:720px)]:text-copy">{line}</p>
              </motion.div>
            </AnimatePresence>
          </div>
          <ul className="mt-9 flex max-h-[44vh] min-h-[108px] w-full max-w-[720px] shrink-0 flex-wrap justify-center gap-x-2 gap-y-6 overflow-y-auto overscroll-contain px-2 py-2 [@media(max-height:720px)]:mt-4" aria-label={label}>
            {items.map((i) => <Traveller key={i.key} item={i} still={still} />)}
          </ul>
          <div className={cn('mt-7 h-1 w-[240px] shrink-0 overflow-hidden rounded-full bg-surface-3 transition-opacity duration-200 ease-out-quint', running ? 'opacity-100' : 'opacity-0')} role="progressbar" aria-hidden={!running} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}>
            <span className="block h-full origin-left rounded-full bg-fg transition-transform duration-500 ease-out-quint rtl:origin-right" style={{ transform: `scaleX(${part})` }} />
          </div>
          <div className="mt-7 flex shrink-0 items-center justify-center gap-2">{buttons}</div>
        </div>
        <Notes rows={notes} />
      </div>
    </>
  );
}

/** A bot (or a group) on its way: faint while it waits, at work while it goes, itself with a check once it is there. */
function Traveller({ item, still }: { item: Travelling; still: boolean }) {
  const { bot, character, members, status, name } = item;
  const [cheer, setCheer] = useState(0);
  useEffect(() => { if (status === 'done') setCheer((n) => n + 1); }, [status]);
  const faint = status === 'stays' || (!still && status === 'waiting');
  return (
    <li data-bring-item={item.key} data-status={status} className="flex w-[108px] flex-col items-center gap-2.5">
      <span className={cn('relative grid place-items-center transition-opacity duration-300 ease-out-quint', faint && 'opacity-35')} style={{ width: FACE, height: FACE }}>
        {bot ? <BotAvatar {...(character ? { figure: { body: character.body, face: character.face }, color: bot.color, accessory: bot.accessory || null } : { bot })} size={FACE} compact mood={status === 'running' ? 'working' : 'rest'} cheerKey={cheer} />
          : <GroupMembers members={members ?? []} size={FACE} />}
        <span aria-hidden className={cn('absolute -end-0.5 -bottom-0.5 grid size-[18px] place-items-center rounded-full bg-fg text-content ring-2 ring-[var(--ab-content)] transition-[opacity,transform] duration-200 ease-out-quint', status === 'done' ? 'scale-100 opacity-100' : 'scale-90 opacity-0')}>
          <Icon icon={Check} size={11} strokeWidth={3} />
        </span>
      </span>
      <span className={cn('w-full truncate text-center text-ui transition-colors duration-300', faint ? 'text-muted' : 'text-fg')} title={name}>{name}</span>
    </li>
  );
}

function Notes({ rows }: { rows: readonly Note[] }) {
  useT();
  if (!rows.length) return <div aria-hidden />;
  return (
    <motion.ul initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: EASE_OUT }} className="mt-8 max-h-[168px] w-full max-w-[460px] self-start overflow-y-auto rounded-[18px] border border-[var(--ab-hairline)] bg-surface-2 [@media(max-height:720px)]:mt-4 [@media(max-height:720px)]:max-h-[116px]">
      {rows.map((r) => (
        <li key={r.key} className="flex min-h-[52px] items-center gap-3 border-t border-[var(--ab-hairline)] px-4 py-2 first:border-t-0">
          <div className="min-w-0 flex-1">
            <div className="truncate text-copy text-fg" title={r.title}>{r.title}</div>
            {r.line ? <div className="truncate text-ui text-muted" title={r.line}>{r.line}</div> : null}
          </div>
          {r.act ? <Button size="sm" variant="secondary" loading={r.busy} onClick={r.act}>{r.does}</Button> : null}
        </li>
      ))}
    </motion.ul>
  );
}
