// The agent's ask_user question as an inline card: a bold question over lettered rows
// (an A/B key chip each, a fill under the pointer in the frame it arrives). Once answered there is no card
// (Answered.tsx): the question reads as the bot's words and the answer as yours, and an Allow card leaves one line
// with the decision. Styles: `.gen-q*` in index.css.
// Adapted from Akeru Bot (MIT; see THIRD_PARTY_NOTICES.md).
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Part } from '@appubot/protocol';
import { Copy, PenLine } from '../../components/ui/icons';
import { Icon, Kbd, contextMenu } from '../../components/ui';
import { answeredQuestion } from '@appubot/chat-core';
import { answerQuestion, clearPendingAnswer, usePendingAnswers } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { copyText } from './copyImage';
import { AnsweredExchange, AnsweredLine } from './Answered';

type QuestionPart = Extract<Part, { type: 'question' }>;

/** A, B, C… for the rows (the keys that pick them too) */
const letter = (i: number) => String.fromCharCode(65 + i);
/** the rows' keys: the letters, then the old 1–9 */
const KEYS = 9;

const FOLD = { duration: 0.2, ease: [0.25, 1, 0.5, 1] } as const;

function KeyChip({ children }: { children: React.ReactNode }) {
  return <span aria-hidden className="gen-q-key" data-letter={typeof children === 'string' || undefined}>{children}</span>;
}

/** what's typed in a card's own-answer row, by question: it comes back if the computer refuses the answer */
const ownTyped = new Map<string, string>();

function OwnAnswerRow({ questionId, disabled, inputRef, onAnswer }: { questionId: string; disabled: boolean; inputRef: React.RefObject<HTMLInputElement | null>; onAnswer: (text: string) => void }) {
  const t = useT();
  const [text, setTyped] = useState(() => ownTyped.get(questionId) ?? '');
  const setText = (v: string) => { setTyped(v); if (v) ownTyped.set(questionId, v); else ownTyped.delete(questionId); };
  const trimmed = text.trim();
  return (
    <label className="gen-q-row flex w-full cursor-text items-center gap-3">
      <KeyChip><Icon icon={PenLine} size={12} strokeWidth={2.2} /></KeyChip>
      <input
        ref={inputRef}
        type="text"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || !trimmed) return;
          e.preventDefault();
          onAnswer(trimmed);
        }}
        placeholder={t('chat.question.ownAnswer')}
        aria-label={t('chat.question.ownAnswer')}
        className="min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted"
      />
      {trimmed ? <Kbd className="shrink-0">↵</Kbd> : null}
    </label>
  );
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

/**
 * A key pressed where a card's letters may answer: with nothing focused, or with the focus in the chat it sits in.
 * Never from the sidebar, a menu, a list or a dialog, where the same letter means something else.
 */
export function keyAnswersCard(target: EventTarget | null, card: Element | null): boolean {
  if (isTyping(target)) return false;
  if (!(target instanceof Element) || target === document.body || target === document.documentElement) return true;
  if (target.closest('[role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="dialog"], [role="alertdialog"]')) return false;
  const chat = card?.closest('[data-chat-column]');
  return !!chat && chat.contains(target);
}

/** `expired`: the turn ended without an answer, so the options no longer go anywhere. `keys`: a letter picks an answer (off where the letters are the page's own). */
export function QuestionCard({ part, botName, botColor, expired, keys = true }: { part: QuestionPart; botName: string; botColor?: string; expired: boolean; keys?: boolean }) {
  // an answer shows as given the moment it's picked (lib/actions.ts `answerQuestion`: back, with an error, if refused)
  const t = useT();
  const pendingAnswer = usePendingAnswers((s) => s[part.questionId]);
  const own = useRef<HTMLInputElement>(null);
  const reduce = useReducedMotion();
  const answer = part.answer ?? pendingAnswer ?? null;
  const open = !answer && !expired;
  const card = useRef<HTMLElement>(null);
  // the computer's copy says it's answered: the answer given here has done its job
  useEffect(() => {
    if (part.answer === undefined) return;
    clearPendingAnswer(part.questionId);
    ownTyped.delete(part.questionId);
  }, [part.answer, part.questionId]);

  const submit = (value: string) => {
    if (!open) return;
    void answerQuestion(part.questionId, value);
  };

  // a row's letter (or its number) picks it while focus is not in a text field
  useEffect(() => {
    if (!open || !keys) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || !keyAnswersCard(e.target, card.current)) return;
      const key = e.key.toUpperCase();
      const i = /^[A-Z]$/.test(key) ? key.charCodeAt(0) - 65 : Number(e.key) - 1;
      const option = Number.isInteger(i) && i >= 0 && i < KEYS ? part.options[i] : undefined;
      if (option) { e.preventDefault(); submit(option); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const done = answeredQuestion(part, answer);
  if (done) return done.kind === 'line' ? <AnsweredLine text={done.text} declined={done.declined} /> : <AnsweredExchange ask={done.ask} answer={done.answer} botColor={botColor} />;

  const exit = reduce ? { opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0, marginTop: 0, transition: FOLD };
  return (
    <section
      ref={card}
      aria-label={part.question}
      className="gen-q chat-generative squircle w-full max-w-[34rem]"
      // its answers while it waits for one, each with its letter; its question to copy
      onContextMenu={contextMenu([
        ...(open ? part.options.map((o, i) => ({ label: o, ...(keys && i < KEYS ? { shortcut: String.fromCharCode(65 + i) } : {}), onSelect: () => submit(o) })) : []),
        'separator',
        { label: t('ctx.copyQuestion'), icon: Copy, onSelect: () => copyText(part.question) },
      ])}
    >
      <div className="flex flex-col gap-0.5 px-2 pb-2">
        <span className="text-note text-muted">{expired ? t('chat.question.asked', { name: botName }) : t('chat.question.asks', { name: botName })}</span>
        {/* questions can be several lines (a bot asking to change another bot shows the whole new text): keep them */}
        <span className="block max-h-[22rem] overflow-y-auto text-copy leading-snug font-display font-semibold tracking-[-0.04em] whitespace-pre-wrap break-words text-fg">{part.question}</span>
      </div>
      <div className="flex flex-col" data-unavailable={expired ? true : undefined}>
        <AnimatePresence initial={false}>
          {part.options.map((o, i) => (
            <motion.div key={o} exit={exit} className="overflow-hidden">
              <button
                type="button"
                disabled={!open}
                onClick={() => submit(o)}
                className="gen-q-row flex w-full items-center gap-3 text-start text-copy text-fg"
              >
                <KeyChip>{letter(i)}</KeyChip>
                <span className="min-w-0 flex-1 break-words">{o}</span>
              </button>
            </motion.div>
          ))}
          {open ? (
            <motion.div key="own" exit={exit} className="overflow-hidden">
              <OwnAnswerRow questionId={part.questionId} disabled={!open} inputRef={own} onAnswer={submit} />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
      {expired ? <p className="px-2 pt-1 text-note text-muted">{t('chat.question.expired')}</p> : null}
    </section>
  );
}
