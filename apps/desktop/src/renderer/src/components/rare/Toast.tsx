/**
 * Toast: a notice as a card in the top right: what it is about on the left (here, the level's icon in a round tile,
 * or a spinner), a title, a line under it, the action buttons and a close button on its corner.
 *
 * The card's layout, its corner close button and its icon's entrance are ported from Rare UI's
 * `components/ui/toast.tsx` (https://rareui.com). Copyright (c) 2026 Swami Malode. MIT + Commons Clause + Attribution
 * (apps/desktop/scripts/licenses/RareUI.txt).
 *
 * The card is a floating surface like the app's menus (`glass-popover` at the menu radius), with the app's type roles,
 * its icon set on the status tones' soft tiles, and the app's own buttons, so it sits in either theme like the rest
 * of the window. The deck that stacks them is features/notifications/Toaster.tsx: it exports `ToastSurface`,
 * `ToastIcon`, `ToastClose` and the text styles for it.
 */
import { useState, type ComponentProps, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { IconComponent } from '../ui/icons';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from '../ui/icons';
import { Icon } from '../ui/Icon';
import { Spinner } from '../ui/Spinner';
import { cn } from '../ui/cn';
import { t } from '../../lib/i18n';
import './toastTheme.css';

export type ToastType = 'default' | 'success' | 'error' | 'warning' | 'info' | 'loading';

/** the card's padding; its corners are the menus' (`rounded-menu`) */
export const TOAST_PADDING = 12;
/** what leads the card (the level's tile, a bot's avatar, an agent's logo) fills a square this size */
export const TOAST_TILE = 36;

const TILES: Record<Exclude<ToastType, 'default'>, { icon?: IconComponent; tone: string }> = {
  info: { icon: Info, tone: 'bg-surface-2 text-fg-2' },
  success: { icon: CheckCircle2, tone: 'bg-success-soft text-success' },
  warning: { icon: AlertTriangle, tone: 'bg-warning-soft text-warning' },
  error: { icon: XCircle, tone: 'bg-danger-soft text-danger' },
  loading: { tone: 'bg-surface-2 text-muted' },
};

const POP = { type: 'spring', stiffness: 520, damping: 30 } as const;
const SETTLE = { type: 'spring', stiffness: 320, damping: 36 } as const;
// the card's own entrance takes about this long, so the icon waits for most of it before popping in
const ARRIVAL = 0.32;
const INSTANT = { duration: 0 } as const;
// a result pops in over the spinner as it shrinks away (both at once, in the same spot), and the tile gives one small bump
const LEAVE = { duration: 0.12, ease: [0.23, 1, 0.32, 1] } as const;
const BUMP = { duration: 0.4, ease: 'easeOut' as const, times: [0, 0.4, 1] };

/** The level's icon in its tile. A change of `type` (a spinner turning into a tick) swaps the icon in place. */
export function ToastIcon({ type }: { type: Exclude<ToastType, 'default'> }) {
  const reduced = useReducedMotion() ?? false;
  // only the first icon waits for the toast to land; a later swap animates right away
  const [arrivingType] = useState(type);
  const settled = type !== arrivingType;
  const tile = TILES[type];

  return (
    <motion.span
      aria-hidden
      data-slot="toast-icon"
      initial={reduced ? false : { scale: 0.85, opacity: 0 }}
      animate={{ scale: settled ? [1, 1.08, 1] : 1, opacity: 1 }}
      transition={reduced ? INSTANT : settled ? { scale: BUMP } : { ...SETTLE, delay: ARRIVAL - 0.08 }}
      style={{ width: TOAST_TILE, height: TOAST_TILE }}
      className={cn('relative shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none', tile.tone)}
    >
      <AnimatePresence initial={!reduced}>
        <motion.span
          key={type}
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.5, opacity: 0, transition: reduced ? INSTANT : LEAVE }}
          transition={reduced ? INSTANT : { ...POP, delay: settled ? 0 : ARRIVAL }}
          className="absolute inset-0 grid place-items-center"
        >
          {tile.icon ? <Icon icon={tile.icon} size={18} /> : <Spinner size={16} />}
        </motion.span>
      </AnimatePresence>
    </motion.span>
  );
}

export const TOAST_TITLE = 'text-copy font-medium tracking-ui text-fg';
export const TOAST_DESCRIPTION = 'text-ui text-muted';

/** The card: the menus' surface, hairline edge and shadow, at their radius. */
export function ToastSurface({ type = 'default', className, children, ...props }: ComponentProps<'div'> & { type?: ToastType; children: ReactNode }) {
  return (
    <div
      data-slot="toast"
      data-type={type}
      {...props}
      style={{ padding: TOAST_PADDING }}
      className={cn('glass-popover squircle relative flex h-full w-full items-center rounded-menu', className)}
    >
      {children}
    </div>
  );
}

/** The close button on the card's corner: outside the card's content, so it never pushes it around. */
export function ToastClose({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      aria-label={t('ui.toast.dismiss')}
      data-slot="toast-close"
      {...props}
      className={cn(
        'absolute -start-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-surface text-muted opacity-0 shadow-[0_0_0_.5px_var(--ab-pop-edge),0_1px_3px_rgba(0,0,0,.12)] outline-none transition-[opacity,color] hover:text-fg focus-visible:opacity-100 group-hover/toast:opacity-100 motion-reduce:transition-none',
        className,
      )}
    >
      <Icon icon={X} size={11} />
    </button>
  );
}
