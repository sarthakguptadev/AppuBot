// The scroll rail at the chat's end edge: one tick per message you sent (not a routine's prompt), the one you are reading longer. It shows as
// the pointer nears the edge; on it the ticks fan out around the pointer, and the tick under it shows a card with
// what you asked and the start of the answer. A click (or Enter) takes the chat there; ↑ ↓ move between ticks.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';
import { cn } from '../../components/ui';
import { getState, useStore } from '../../lib/store';
import { t, useT } from '../../lib/i18n';
import { answerStart, currentTick, questionLine, tickPitch, tickWidth } from './scrollRail';

const rowOf = (root: HTMLElement | null, id: string) => root?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`) ?? null;

/** `onGo` takes the chat to a message. */
export function ScrollRail({ threadId, scroller, onGo }: { threadId: string; scroller: RefObject<HTMLDivElement | null>; onGo: (id: string) => void }) {
  useT();
  // the messages you sent, as one string so the rail draws again only when one comes or goes (not per streamed word)
  const key = useStore((s) => {
    const c = s.convo[threadId];
    // a routine's own prompt isn't something you asked: its runs fold into one line
    return c ? c.ids.filter((id) => c.byId[id]?.role === 'user' && c.byId[id]!.via !== 'routine').join('\n') : '';
  });
  const sent = useMemo(() => (key ? key.split('\n') : []), [key]);
  /** the ones drawn now (older ones come in as you scroll up), and where each sits on the rail */
  const [shown, setShown] = useState<readonly string[]>([]);
  const [current, setCurrent] = useState(0);
  const [height, setHeight] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const [scrolls, setScrolls] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const drawn = sent.filter((id) => rowOf(el, id));
      setShown((cur) => (cur.length === drawn.length && cur.every((id, i) => id === drawn[i]) ? cur : drawn));
      const view = el.getBoundingClientRect();
      setCurrent(currentTick(drawn.map((id) => rowOf(el, id)!.getBoundingClientRect().top), view.top, view.height));
      setHeight(view.height);
      setScrolls(el.scrollHeight > el.clientHeight + 1);
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    el.addEventListener('scroll', soon, { passive: true });
    window.addEventListener('resize', soon);
    const grow = new ResizeObserver(soon);
    if (el.firstElementChild) grow.observe(el.firstElementChild);
    return () => { el.removeEventListener('scroll', soon); window.removeEventListener('resize', soon); grow.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [scroller, sent]);

  if (shown.length < 2 || !scrolls) return null;
  const pitch = tickPitch(shown.length, height);
  const card = hovered !== null ? preview(threadId, shown[hovered]!) : null;
  const focusTick = (i: number) => list.current?.querySelectorAll<HTMLButtonElement>('button')[i]?.focus();
  return (
    <div className="group/rail absolute inset-y-0 end-2.5 z-20 w-5" onMouseLeave={() => setHovered(null)}>
      <div
        ref={list}
        role="navigation"
        aria-label={t('chat.rail.label')}
        className={cn('absolute end-0 top-1/2 flex -translate-y-1/2 flex-col items-end opacity-0 group-hover/rail:opacity-100 focus-within:opacity-100', !reduce && 'transition-opacity duration-150')}
      >
        {shown.map((id, i) => {
          const seen = i <= current;
          return (
            <button
              key={id}
              type="button"
              tabIndex={i === current ? 0 : -1}
              aria-current={i === current || undefined}
              aria-label={preview(threadId, id).question || t('chat.rail.label')}
              onMouseEnter={() => setHovered(i)}
              onFocus={() => setHovered(i)}
              onBlur={() => setHovered(null)}
              onClick={() => onGo(id)}
              onKeyDown={(e) => {
                const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? shown.length - 1 : null;
                if (to === null || to < 0 || to >= shown.length) return;
                e.preventDefault();
                focusTick(to);
              }}
              style={{ height: pitch }}
              className="relative flex w-5 items-center justify-end outline-none"
            >
              <span
                aria-hidden
                style={{ width: tickWidth(i, current, hovered) }}
                className={cn(
                  'block h-0.5 rounded-full',
                  !reduce && 'transition-[width,background-color] duration-150 ease-out',
                  i === hovered ? 'bg-fg' : i === current ? 'bg-fg-2' : seen ? 'bg-[color-mix(in_srgb,var(--ab-fg)_36%,transparent)]' : 'bg-[color-mix(in_srgb,var(--ab-fg)_18%,transparent)]',
                )}
              />
              {i === hovered && card ? (
                <span role="presentation" className="glass-popover ab-tip pointer-events-none absolute end-full top-1/2 me-3 flex w-max max-w-[300px] -translate-y-1/2 flex-col gap-0.5 rounded-[12px] p-3 text-start">
                  <span className="truncate text-ui font-semibold text-fg">{card.question}</span>
                  {card.answer ? <span className="line-clamp-2 text-ui text-muted">{card.answer}</span> : null}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** What a tick's card says: your message, and the start of the answer to it. */
function preview(threadId: string, id: string): { question: string; answer: string } {
  const c = getState().convo[threadId];
  if (!c) return { question: '', answer: '' };
  const messages = c.ids.map((x) => c.byId[x]!).filter(Boolean);
  const at = messages.findIndex((m) => m.id === id);
  return at < 0 ? { question: '', answer: '' } : { question: questionLine(messages[at]!), answer: answerStart(messages, at) };
}
