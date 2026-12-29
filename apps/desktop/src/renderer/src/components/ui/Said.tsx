/**
 * Where the web app says that something failed (lib/said.ts): in the row, the dialog, the page or the chat it was
 * pressed in, in the look that place already has for it. `line`: the words alone, as under a form's fields. `strip`: the
 * slim line at a page's top (ReconnectBanner's). `bar`: the notice over the message box. The desktop app draws none.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, Info, X } from './icons';
import { Button } from './Button';
import { Icon } from './Icon';
import { Spinner } from './Spinner';
import { cn } from './cn';
import { t } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import { closeSaid, spotShown, useSaid, type Said, type SpotKind } from '../../lib/said';

let made = 0;
export interface Spot { id: string; kind: SpotKind; /** for the element a press inside of counts here */ here: { 'data-said'?: string } }

/** A place of its own. `name`: what it is about, where another takes its place (a chat's id). */
export function useSpot(kind: SpotKind, name?: string): Spot {
  const [own] = useState(() => String(++made));
  const id = `${kind}:${name ?? own}`;
  return { id, kind, here: IS_WEB ? { 'data-said': id } : {} };
}

const TONE: Record<Said['level'], string> = { error: 'text-danger', warning: 'text-warning', info: 'text-fg-2', success: 'text-fg-2' };
const TINT: Record<Said['level'], string> = {
  error: 'bg-[color-mix(in_srgb,var(--ab-danger)_9%,transparent)]', warning: 'bg-[color-mix(in_srgb,var(--ab-warning)_9%,transparent)]',
  info: 'bg-surface-2/60', success: 'bg-surface-2/60',
};
type Look = 'line' | 'strip' | 'bar';

function Note({ said: x, look }: { said: Said; look: Look }) {
  const [held, setHeld] = useState(false);
  const left = useRef(x.life ?? 0);
  useEffect(() => {
    if (!x.life || held) return undefined;
    const from = Date.now();
    const timer = setTimeout(() => closeSaid(x), left.current);
    return () => { clearTimeout(timer); left.current = Math.max(1200, left.current - (Date.now() - from)); };
  }, [x, held]);
  const hold = x.life ? { onMouseEnter: () => setHeld(true), onMouseLeave: () => setHeld(false) } : {};
  const said = { role: x.level === 'error' ? 'alert' : 'status', 'data-said-note': x.level, ...hold } as const;
  const actions = x.busy ? null : x.actions?.map((a) => (
    <Button key={a.label} size="xs" variant={look === 'line' ? (a.primary ? 'secondary' : 'ghost') : a.primary ? 'secondary' : 'ghost'} onClick={a.onClick}>{a.label}</Button>
  ));
  const close = x.busy ? null : <Button size="icon-xs" variant="ghost" icon={X} aria-label={t('ui.toast.dismiss')} onClick={() => closeSaid(x)} className="shrink-0 text-muted" />;
  const lead = x.busy ? <Spinner size={13} className="shrink-0" /> : null;
  if (look === 'line') {
    return (
      <div {...said} className="flex min-w-0 items-center gap-2 text-start text-ui whitespace-normal">
        {lead}
        <p className="selectable min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className={TONE[x.level]}>{x.title}</span>
          {x.body ? <span className="block text-note text-muted">{x.body}</span> : null}
        </p>
        {actions}{close}
      </div>
    );
  }
  const icon = lead ?? <Icon icon={x.level === 'error' || x.level === 'warning' ? AlertCircle : Info} size={14} className={cn('shrink-0', TONE[x.level])} />;
  const words = (
    <p className="selectable line-clamp-2 min-w-0 text-fg-2 [overflow-wrap:anywhere]" title={x.body ? `${x.title}\n${x.body}` : x.title}>
      <span className="text-fg">{x.title}</span>{x.body ? <span className="text-muted"> · {x.body}</span> : null}
    </p>
  );
  if (look === 'strip') {
    return (
      <motion.div
        initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
        transition={{ duration: 0.25, ease: [0.25, 1, 0.5, 1] }}
        {...said}
        className="hairline-b no-drag shrink-0 overflow-hidden text-note"
      >
        <div className={cn('flex min-h-8 items-center justify-center gap-2 px-4 py-1', TINT[x.level])}>{icon}{words}{actions}{close}</div>
      </motion.div>
    );
  }
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      {...said}
      // NoticeCard.tsx's NOTICE_LINE
      className="chat-composer-surface ab-pill squircle mb-1.5 flex min-h-10 min-w-0 items-center gap-2 rounded-pop py-1.5 pe-1.5 ps-3.5 text-ui"
    >
      {icon}<div className="min-w-0 flex-1">{words}</div>{actions}{close}
    </motion.div>
  );
}

const none: Said[] = [];

/** Draws what was said at `spot`, and lets it be said there while this is on screen. */
export function SaidHere({ spot, look = 'line', className }: { spot: Spot; look?: Look; className?: string }) {
  const { id, kind } = spot;
  useLayoutEffect(() => (IS_WEB ? spotShown(id, kind) : undefined), [id, kind]);
  const list = useSaid((s) => s.list);
  const mine = IS_WEB && list.some((x) => x.at === id) ? list.filter((x) => x.at === id).slice(-3) : none;
  if (look !== 'line') return <AnimatePresence initial={false}>{mine.map((x) => <Note key={x.id} said={x} look={look} />)}</AnimatePresence>;
  if (!mine.length) return null;
  return <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>{mine.map((x) => <Note key={x.id} said={x} look="line" />)}</div>;
}
