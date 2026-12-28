import { useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { ControlPill } from '@appubot/chat-core';
import { Eye, Hand, X } from '../../components/ui/icons';
import { Icon, SaidHere, Tooltip, useModalPresence, useSpot } from '../../components/ui';
import { cn } from '../../components/ui/cn';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { ViewerApproval } from './ViewerApproval';
import { VIEWER_FULL, VIEWER_HEADER_H, VIEWER_MARGIN, VIEWER_PILL_H, fitScreen, fullRoom } from './screenView';

/*
 * The full-page viewer's frame, one for everything a person watches live and takes control of: the computer's screen
 * (DesktopView) and a bot's own browser (BrowserViewer). The whole window on one dark surface, growing out of the
 * preview it was opened from; only ✕ at the top right (the traffic lights' row stays clear, so the window still drags
 * by its top); the picture centred as large as it fits in its own shape (`fitScreen`), rounded; and right under it,
 * centred, the Watching / Take control bar (chat-core `controlPill`).
 */

/** The dialog over the whole window. `from`: the preview it grows out of (a clip, never a transform). */
export function ScreenViewerShell({ open, onClose, from, label, children }: { open: boolean; onClose: () => void; from?: DOMRect; label: string; children: ReactNode }) {
  useModalPresence(open, onClose);
  const said = useSpot('layer');
  const reduce = useReducedMotion();
  const reveal = !reduce && from
    ? `inset(${Math.max(0, from.top)}px ${Math.max(0, window.innerWidth - from.right)}px ${Math.max(0, window.innerHeight - from.bottom)}px ${Math.max(0, from.left)}px round 16px)`
    : null;
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="desktop"
          {...said.here}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          initial={reveal ? { opacity: 0.6, clipPath: reveal } : { opacity: 0 }}
          animate={reveal ? { opacity: 1, clipPath: 'inset(0px 0px 0px 0px round 0px)' } : { opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0.12 : 0.28, ease: [0.25, 1, 0.5, 1] }}
          className="fixed inset-0 z-[70] flex items-center justify-center"
        >
          {/* the whole window: one dark surface edge to edge, no card around it */}
          <div className="no-drag relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-[#161616] text-white">{children}<div className="shrink-0 bg-content text-fg"><SaidHere spot={said} look="strip" /></div></div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** Watching / Take control under the picture: the pill, its button's state and what it does, and its tooltip. */
export interface ViewerControl { pill: ControlPill; disabled?: boolean; onAction: () => void; note?: string }

/**
 * Inside the dialog: the top row with ✕, the picture's box (`surface` fills it, `overlay` goes over it) fitted to the
 * room and `fb` (the picture's own size), and the pill (`control`; its height is kept while it's away). `onFit` hears
 * the box's size before it paints; `roomProps` get the room's events (capture handlers watch the person's input).
 */
export function ScreenViewerBody({ onClose, fb, onFit, roomProps, boxRef, boxClassName, surface, overlay, control, botId }: {
  onClose: () => void;
  fb?: { w: number; h: number };
  onFit?: (box: { w: number; h: number }) => void;
  roomProps?: HTMLAttributes<HTMLDivElement>;
  boxRef?: RefObject<HTMLDivElement | null>;
  boxClassName?: string;
  surface: ReactNode;
  overlay?: ReactNode;
  control: ViewerControl | null;
  /** the bot whose screen it is: what it asks shows here too */
  botId?: string;
}) {
  const t = useT();
  const roomRef = useRef<HTMLDivElement | null>(null);
  // a phone's width is all the picture's
  const side = useStore((s) => s.narrow) ? 0 : VIEWER_FULL.side;
  const foot = VIEWER_FULL.bottom;
  // first guess: the window less the top row and the edges (measured before the first paint anyway), so the picture lands at its size
  const [room, setRoom] = useState(() => fullRoom({ w: window.innerWidth, h: window.innerHeight }));
  useLayoutEffect(() => {
    const el = roomRef.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth - 2 * side;
      const h = el.clientHeight - foot;
      setRoom((r) => (r.w === w && r.h === h ? r : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [side, foot]);
  const box = fitScreen(room, fb);
  useLayoutEffect(() => { onFit?.(box); }, [box.w, box.h]);
  const pill = control?.pill;

  return (
    <>
      {/* the top: the traffic lights' row, which drags the window, and only ✕ at the right (left of Windows' and
          Linux's window buttons) */}
      <header className="viewer-head drag relative flex shrink-0 items-center justify-end pr-[calc(8px+var(--wco-right))]" style={{ height: VIEWER_HEADER_H }}>
        <Tooltip label={t('cloud.screen.closeEsc')}>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            className="no-drag flex size-control-sm shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/80 hover:bg-white/[0.14] hover:text-white focus-visible:outline-none"
          >
            <Icon icon={X} size={15} />
          </button>
        </Tooltip>
      </header>

      {/* the picture and, right under it, the pill: one group centred in the room, an edge around it */}
      <div ref={roomRef} className="flex min-h-0 flex-1 flex-col items-center justify-center" style={{ padding: `0 ${side}px ${foot}px` }} {...roomProps}>
        <div
          ref={boxRef}
          className={cn('relative shrink-0 overflow-hidden rounded-[10px] shadow-[0_0_0_1px_rgba(255,255,255,0.08)]', boxClassName)}
          style={{ width: box.w, height: box.h }}
        >
          {surface}
          {overlay}
        </div>

        {/* Watching / Take control; its height is kept while it's away */}
        <div className="relative flex shrink-0 items-center justify-center" style={{ height: VIEWER_PILL_H, marginTop: VIEWER_MARGIN }}>
          <ViewerApproval botId={botId} />
          {control && pill ? (
            <div
              role="group"
              aria-label={t('cloud.screen.controlAria')}
              title={control.note}
              className="ab-pill squircle flex h-10 max-w-full items-center gap-1 rounded-pop border border-white/[0.08] bg-[#1f1f1f] py-1 pe-1 ps-3.5 shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
            >
              <span className={cn('flex min-w-0 items-center gap-2 pe-2 text-copy', pill.mode === 'mine' ? 'text-white' : 'text-white/55')}>
                <Icon icon={pill.mode === 'mine' ? Hand : Eye} size={16} className="shrink-0" />
                <span className="truncate tabular-nums">{pill.label}</span>
              </span>
              {pill.action ? (
                <button
                  type="button"
                  disabled={pill.action.disabled || control.disabled}
                  onClick={control.onAction}
                  className="ab-pill squircle h-control shrink-0 rounded-control bg-[#f4f4f4] px-3.5 text-copy font-medium text-[#111] hover:bg-white focus-visible:outline-none disabled:bg-white/10 disabled:text-white/40"
                >
                  {pill.action.label}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
