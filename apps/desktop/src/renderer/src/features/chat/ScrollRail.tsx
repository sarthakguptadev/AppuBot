// The scroll rail at the chat's end edge: one tick per message you sent (not a routine's prompt), the one you are reading longer. It shows as
// the pointer nears the edge; on it the ticks fan out around the pointer, and the tick under it shows a card with
// what you asked and the start of the answer. A click (or Enter) takes the chat there; ↑ ↓ move between ticks.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';
import { cn } from '../../components/ui';
import { getState, useStore } from '../../lib/store';
import { t, useT } from '../../lib/i18n';
import { answerStart, currentTick, questionLine, tickPitch, tickWidth } from './railTicks';

/**
 * The rows drawn in the transcript's list (its direct children: every row, a routine run's fold by its first message),
 * by message id. A walk over the rows, never a search of the whole page, which grows with everything drawn.
 */
function drawnRows(list: Element | null): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>();
  for (const el of list?.children ?? []) {
    const id = (el as HTMLElement).dataset?.messageId;
    if (id && !rows.has(id)) rows.set(id, el as HTMLElement);
  }
  return rows;
}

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
    const rowList = el.querySelector('.chat-transcript');
    let frame = 0;
    let relayout = false;
    /** each drawn tick's row top within the list: it moves only when the list changes, not as it scrolls */
    let offsets: number[] = [];
    const place = () => {
      const view = el.getBoundingClientRect();
      const top = rowList?.getBoundingClientRect().top ?? view.top;
      setCurrent(currentTick(offsets.map((o) => o + top), view.top, view.height));
    };
    const layout = () => {
      const rows = drawnRows(rowList);
      const drawn = sent.filter((id) => rows.has(id));
      setShown((cur) => (cur.length === drawn.length && cur.every((id, i) => id === drawn[i]) ? cur : drawn));
      const top = rowList?.getBoundingClientRect().top ?? 0;
      offsets = drawn.map((id) => rows.get(id)!.getBoundingClientRect().top - top);
      setHeight(el.getBoundingClientRect().height);
      setScrolls(el.scrollHeight > el.clientHeight + 1);
      place();
    };
    const run = () => { frame = 0; if (relayout) { relayout = false; layout(); } else place(); };
    // scrolling only moves the view over the rows; the list growing (a streamed word, older rows drawn) or the window
    // resizing moves the rows
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(run); };
    const onLayout = () => { relayout = true; onScroll(); };
    layout();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onLayout);
    const grow = new ResizeObserver(onLayout);
    if (rowList) grow.observe(rowList);
    return () => { el.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onLayout); grow.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [scroller, sent]);
  /** each tick's words for its label (your messages don't change once sent), read once for the ticks drawn */
  const questions = useMemo(() => {
    const byId = getState().convo[threadId]?.byId;
    return new Map(shown.map((id) => [id, byId?.[id] ? questionLine(byId[id]!) : '']));
  }, [threadId, shown]);

  if (shown.length < 2 || !scrolls) return null;
  const pitch = tickPitch(shown.length, height);
  const card = hovered !== null ? preview(threadId, shown[hovered]!) : null;
  const focusTick = (i: number) => list.current?.querySelectorAll<HTMLButtonElement>('button')[i]?.focus();
  return (
    <div className="chat-rail group/rail absolute inset-y-0 end-2.5 z-20 w-5" onMouseLeave={() => setHovered(null)}>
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
              aria-label={questions.get(id) || t('chat.rail.label')}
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
                  <span className="truncate text-ui font-medium text-fg">{card.question}</span>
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
  const m = c?.byId[id];
  if (!c || !m) return { question: '', answer: '' };
  const at = c.ids.lastIndexOf(id);
  const after = c.ids.slice(at + 1).map((x) => c.byId[x]!).filter(Boolean);
  return { question: questionLine(m), answer: answerStart([m, ...after], 0) };
}
