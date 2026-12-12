// The Library's selection bar: a pill floating over the bottom of the files while any are picked. Its faces: how many
// are picked with Download, Move (a menu of the bot's folders, opening upward) and Delete; asking whether to delete them (danger-tinted, Delete taking focus); and the
// work going one file at a time, a fill growing across the pill. It changes size and face smoothly.
import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Download, FolderInput, Trash2 } from '../../components/ui/icons';
import { Button, Menu, cn, type MenuItem, type MenuItems } from '../../components/ui';
import { EASE_OUT } from '../../lib/motion';
import { tn, useT } from '../../lib/i18n';

export type BarFace = { face: 'normal' } | { face: 'confirm' } | { face: 'working'; label: string; done: number; total: number };

const FADE = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.14, ease: EASE_OUT } } as const;

export function SelectionBar({ count, face, canDownload, canDelete, move, onDownload, onDelete, onCancel, onConfirm }: {
  count: number; face: BarFace; canDownload: boolean; canDelete: boolean;
  /** where the picked files can go (null: they can't move; absent: no folders on this computer) */
  move?: MenuItem[] | null;
  onDownload: () => void; onDelete: () => void; onCancel: () => void; onConfirm: () => void;
}) {
  const t = useT();
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (face.face === 'confirm') confirm.current?.focus(); }, [face.face]);
  const danger = face.face === 'confirm';
  const share = face.face === 'working' && face.total > 0 ? face.done / face.total : 0;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-6 z-20 flex justify-center">
      <motion.div
        layout
        role="group"
        aria-label={t('library.selection')}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: EASE_OUT, layout: { duration: 0.2, ease: EASE_OUT } }}
        style={{ borderRadius: 999 }}
        className={cn(
          'pointer-events-auto relative flex h-[42px] items-center gap-1 overflow-hidden border bg-[var(--page-glass)] ps-4 pe-1 text-fg shadow-[0_8px_24px_rgba(0,0,0,0.08)] [-webkit-backdrop-filter:var(--page-blur-clear)] [backdrop-filter:var(--page-blur-clear)] transition-[border-color] duration-[var(--page-normal)] ease-[var(--page-ease)]',
          danger ? 'border-danger' : 'border-[var(--page-bar-ring)]',
        )}
      >
        <span aria-hidden className={cn('pointer-events-none absolute inset-0 bg-danger-soft transition-opacity duration-[160ms] ease-out', danger ? 'opacity-100' : 'opacity-0')} />
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_5%,transparent)]" />
        {face.face === 'working' ? <motion.span aria-hidden className="absolute inset-y-0 start-0 bg-accent-soft" animate={{ width: `${share * 100}%` }} transition={{ duration: 0.2, ease: EASE_OUT }} /> : null}
        <AnimatePresence mode="popLayout" initial={false}>
          {face.face === 'normal' ? (
            <motion.div key="normal" {...FADE} layout="position" className="relative flex items-center gap-1">
              <output aria-live="polite" className="flex items-center gap-1 pe-2 text-ui font-[620] tabular-nums whitespace-nowrap">
                <span className="relative inline-flex overflow-hidden">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span key={count} initial={{ y: '60%', opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: '-100%', opacity: 0 }} transition={{ duration: 0.16, ease: EASE_OUT }}>{count}</motion.span>
                  </AnimatePresence>
                </span>
                <span>{t('library.selected')}</span>
              </output>
              <span aria-hidden className="mx-1 h-[18px] w-px bg-[color-mix(in_srgb,var(--ab-fg)_14%,transparent)]" />
              <Button size="sm" variant="ghost" icon={Download} disabled={!canDownload} onClick={onDownload}>{t('chat.media.download')}</Button>
              {move !== undefined ? (
                <Menu
                  side="top"
                  align="center"
                  items={(move ?? []).flatMap((m): MenuItems => (m.separatorBefore ? ['separator', m] : [m]))}
                  label={t('library.move')}
                  trigger={(p) => <Button {...p} size="sm" variant="ghost" icon={FolderInput} disabled={!move?.length}>{t('library.move')}</Button>}
                />
              ) : null}
              <Button size="sm" variant="ghost" icon={Trash2} disabled={!canDelete} onClick={onDelete} className="hover:bg-danger-soft hover:text-danger">{t('common.delete')}</Button>
            </motion.div>
          ) : face.face === 'confirm' ? (
            <motion.div key="confirm" {...FADE} layout="position" className="relative flex items-center gap-1">
              <span className="pe-2 text-ui font-[620] whitespace-nowrap">{tn('library.deleteMany', count)}</span>
              <Button size="sm" variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
              <Button ref={confirm} size="sm" onClick={onConfirm} className="bg-danger text-white hover:bg-[color-mix(in_srgb,var(--ab-danger)_88%,black)]">{t('common.delete')}</Button>
            </motion.div>
          ) : (
            <motion.div key="working" {...FADE} layout="position" className="relative flex h-8 items-center pe-3">
              <span role="status" className="text-ui font-[620] tabular-nums whitespace-nowrap">{face.label}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
