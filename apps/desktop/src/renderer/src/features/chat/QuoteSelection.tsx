// Words selected in one of the bot's replies float a bar above them: a field to ask about them in your own words, then
// Quote (hands them to the composer, QUOTE_EVENT, which shows them above your message and sends them as a Markdown
// quote before it), Explain and Improve, and behind › Shorten and Grammar. Asking or a preset sends at once, the words
// quoted before the request, so the bot knows exactly what you mean.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowUp, ChevronLeft, ChevronRight, MessageSquare } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { useHotkey } from '../../lib/hooks';
import { t, useT } from '../../lib/i18n';

export const QUOTE_EVENT = 'appubot:quote';
export interface QuoteRequest { threadId: string; text: string }

/** Longest quote kept (a whole long reply can still be selected; its start is what matters). */
const QUOTE_MAX = 2000;

/** `text` with each of `quotes` before it as a Markdown quote. */
export function withQuotes(quotes: string[], text: string): string {
  if (!quotes.length) return text;
  const block = quotes.map((q) => q.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')).join('\n\n');
  return text.trim() ? `${block}\n\n${text}` : block;
}

/** The ready requests about the selected words: the first set shows beside Quote, the rest behind ›. */
export const PRESETS = [
  { id: 'explain', label: 'chat.selection.explain', prompt: 'chat.selection.explainPrompt' },
  { id: 'improve', label: 'chat.selection.improve', prompt: 'chat.selection.improvePrompt' },
  { id: 'shorten', label: 'chat.selection.shorten', prompt: 'chat.selection.shortenPrompt' },
  { id: 'grammar', label: 'chat.selection.grammar', prompt: 'chat.selection.grammarPrompt' },
] as const;
const FIRST = 2;

/** What goes to the bot for a request about the selected words: the words quoted, then the request. */
export const askAbout = (quote: string, request: string): string => withQuotes([quote], request.trim());

/**
 * Where the bar's start edge goes: centred over the selection, but never past the chat column's edges (it slides
 * inside them near either one); a bar wider than the column starts at the column's start.
 */
export function barLeft(center: number, width: number, column: { left: number; right: number }, rtl = false): number {
  if (width >= column.right - column.left) return rtl ? column.right - width : column.left;
  return Math.min(Math.max(center - width / 2, column.left), column.right - width);
}

/** The text selected in one of this chat's replies, to quote ('' where there is none). */
export function selectedQuote(threadId: string): string {
  const sel = window.getSelection();
  const range = sel && !sel.isCollapsed && sel.rangeCount ? sel.getRangeAt(0) : null;
  const node = range?.commonAncestorContainer;
  const el = node instanceof Element ? node : node?.parentElement;
  const inReply = el?.closest('[data-quotable]') && el.closest('[data-transcript]')?.getAttribute('data-transcript') === threadId;
  return inReply ? sel!.toString().trim().slice(0, QUOTE_MAX) : '';
}

/** A whole message as a quote: one longer than a quote may be ends at a word, with "…". */
export function messageQuote(text: string): string {
  const words = text.trim();
  if (words.length <= QUOTE_MAX) return words;
  const cut = words.slice(0, QUOTE_MAX - 1);
  const end = cut.search(/\s\S*$/);
  // no space near the end (a long link, a language written without them): cut there, never through an emoji
  return `${(end > QUOTE_MAX * 0.8 ? cut.slice(0, end) : cut.replace(/[\uD800-\uDBFF]$/, '')).trimEnd()}…`;
}

/** Hands `text` to the composer as a quote above the next message. */
export function sendQuote(threadId: string, text: string): void {
  window.dispatchEvent(new CustomEvent<QuoteRequest>(QUOTE_EVENT, { detail: { threadId, text } }));
  window.getSelection()?.removeAllRanges();
}

const PART = 'squircle ab-pill rounded-control flex h-control-sm shrink-0 items-center gap-1.5 px-2.5 text-ui font-medium tracking-ui text-fg outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)]';
const ROUND = 'grid size-control-sm shrink-0 place-items-center rounded-full text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)]';

/** `onAsk` sends a message in this chat (false when it couldn't go). */
export function QuoteSelection({ threadId, onAsk }: { threadId: string; onAsk: (text: string) => Promise<boolean> | boolean }) {
  useT();
  const [at, setAt] = useState<{ x: number; y: number; text: string } | null>(null);
  /** the bar's start edge once measured, kept inside the chat column, and the column's width (the most it may take) */
  const [left, setLeft] = useState<number | null>(null);
  const [room, setRoom] = useState<number | null>(null);
  /** a column too narrow for the whole bar: it leaves out the field and keeps the buttons */
  const [compact, setCompact] = useState(false);
  const [draft, setDraft] = useState('');
  const [page, setPage] = useState<0 | 1>(0);
  /** the set of presets just came in from this side (index.css .chat-sel-in) */
  const [from, setFrom] = useState<'start' | 'end' | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  /** the words the bar is open for */
  const shown = useRef('');
  const holding = () => !!bar.current && bar.current.contains(document.activeElement);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      // typing in the bar's field moves the selection there: the words it was opened for stay its subject
      if (holding()) return;
      const sel = window.getSelection();
      const range = sel && !sel.isCollapsed && sel.rangeCount ? sel.getRangeAt(0) : null;
      const node = range?.commonAncestorContainer;
      const el = node instanceof Element ? node : node?.parentElement;
      // one reply of this chat only: a selection across two messages, or outside the transcript, quotes nothing
      const inReply = el?.closest('[data-quotable]') && el.closest('[data-transcript]')?.getAttribute('data-transcript') === threadId;
      const text = inReply ? sel!.toString().trim() : '';
      if (!range || !text) { shown.current = ''; setAt(null); return; }
      const r = range.getBoundingClientRect();
      const words = text.slice(0, QUOTE_MAX);
      // other words: a fresh bar
      if (words !== shown.current) { setDraft(''); setPage(0); setFrom(null); setCompact(false); }
      shown.current = words;
      setAt({ x: r.left + r.width / 2, y: r.top, text: words });
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(update); };
    const away = (e: MouseEvent) => { if (holding() && !bar.current!.contains(e.target as Node)) { (document.activeElement as HTMLElement).blur(); soon(); } };
    document.addEventListener('selectionchange', soon);
    window.addEventListener('scroll', soon, true);
    window.addEventListener('resize', soon);
    window.addEventListener('mousedown', away, true);
    return () => {
      document.removeEventListener('selectionchange', soon);
      window.removeEventListener('scroll', soon, true);
      window.removeEventListener('resize', soon);
      window.removeEventListener('mousedown', away, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [threadId]);

  const done = () => { window.getSelection()?.removeAllRanges(); shown.current = ''; setAt(null); setDraft(''); setPage(0); };
  const quote = () => { if (at) sendQuote(threadId, at.text); done(); };
  const ask = async (request: string) => {
    if (!at || !request.trim()) return;
    if (await onAsk(askAbout(at.text, request))) done();
  };
  const turn = (to: 0 | 1) => { setPage(to); setFrom(to === 1 ? 'end' : 'start'); };
  // inside the chat column, measured before it paints: as it opens, and as it grows or shrinks (a typed request
  // brings its send button, › brings the other set)
  useLayoutEffect(() => {
    const el = bar.current;
    if (!at || !el) { setLeft(null); setRoom(null); setCompact(false); return; }
    const column = document.querySelector<HTMLElement>(`[data-transcript="${CSS.escape(threadId)}"] .chat-column`) ?? document.querySelector<HTMLElement>(`[data-transcript="${CSS.escape(threadId)}"]`);
    const place = () => {
      const r = column?.getBoundingClientRect();
      setRoom(r ? r.width : null);
      if (r && !holding() && el.scrollWidth > r.width + 0.5) setCompact(true);
      setLeft(r ? barLeft(at.x, Math.min(el.offsetWidth, r.width), r, document.documentElement.dir === 'rtl') : null);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [at, threadId]);
  // ⌘⇧. quotes what is selected, with or without the bar in front of it
  useHotkey((e) => (e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === '.' || e.key === '>'), quote, !!at);

  if (!at) return null;
  const presets = page === 0 ? PRESETS.slice(0, FIRST) : PRESETS.slice(FIRST);
  const keep = (e: { preventDefault: () => void }) => e.preventDefault();
  const onField = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(draft); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); }
  };
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={t('chat.selection.label')}
      style={{ left: left ?? at.x, top: Math.max(8, at.y - 8), maxWidth: room ?? undefined }}
      data-side="top"
      className={cn('glass-popover ab-pop no-drag squircle ab-pill rounded-control fixed z-30 flex h-9 -translate-y-full items-center gap-0.5 p-1', left === null && '-translate-x-1/2')}
    >
      {compact ? null : (
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onField}
          placeholder={t('chat.selection.ask')}
          aria-label={t('chat.selection.ask')}
          className="h-7 w-[168px] min-w-16 shrink bg-transparent ps-2.5 pe-1 text-ui text-fg outline-none placeholder:text-muted"
        />
      )}
      {draft.trim() ? (
        <button type="button" onMouseDown={keep} onClick={() => void ask(draft)} aria-label={t('composer.send')} className="ab-round-in grid size-control-sm shrink-0 place-items-center rounded-full bg-fg text-bg outline-none hover:opacity-90">
          <Icon icon={ArrowUp} size={15} />
        </button>
      ) : null}
      {compact ? null : <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-[var(--ab-hairline)]" />}
      <div key={page} className={cn('flex items-center gap-0.5', from && 'chat-sel-in')} data-from={from ?? undefined}>
        {page === 0 ? (
          <button type="button" onMouseDown={keep} onClick={quote} aria-keyshortcuts="Meta+Shift+Period Control+Shift+Period" className={PART}>
            <Icon icon={MessageSquare} size={14} className="text-fg-2" />
            {t('chat.quote')}
          </button>
        ) : (
          <button type="button" onMouseDown={keep} onClick={() => turn(0)} aria-label={t('common.back')} className={ROUND}>
            <Icon icon={ChevronLeft} size={15} className="rtl:-scale-x-100" />
          </button>
        )}
        {presets.map((p) => (
          <button key={p.id} type="button" onMouseDown={keep} onClick={() => void ask(t(p.prompt))} className={PART}>{t(p.label)}</button>
        ))}
        {page === 0 ? (
          <button type="button" onMouseDown={keep} onClick={() => turn(1)} aria-label={t('chat.selection.more')} className={ROUND}>
            <Icon icon={ChevronRight} size={15} className="rtl:-scale-x-100" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
