// Settings › Import, step 2: the other assistant's answer, in the same frame as step 1's message. It is pasted into the
// box or dropped on it, chosen as a file, or taken from the clipboard with Paste, and read at once.
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Icon } from '../../../components/ui';
import { AlertTriangle, Check, ClipboardPaste, Upload } from '../../../components/ui/icons';
import { cn } from '../../../components/ui/cn';
import { CodeHeaderButton } from '../../../components/rare/CodeBlock';
import { useT } from '../../../lib/i18n';

const FRAME = 'rare-code flex flex-col overflow-hidden rounded-2xl border border-(--cb-border) bg-(--cb-bg) text-start';
const HEADER = 'flex min-h-10 shrink-0 items-center gap-1 bg-(--cb-header-bg) pe-1.5 ps-3.5';
/** a word beside its icon, in the look of step 1's Copy */
const HEADER_WORD = 'inline-flex w-auto shrink-0 items-center gap-1.5 px-2.5 text-ui font-medium text-(--cb-muted) disabled:pointer-events-none disabled:opacity-40';
/** what the browser calls text that came in one piece, not typed */
const BROUGHT = new Set(['insertFromPaste', 'insertFromDrop']);

export function ImportAnswer({ who, read, problem, disabled, onText, onFile, onPaste, onReplace }: {
  who: string;
  /** what was read, once something was */
  read: string | null;
  problem: string;
  disabled: boolean;
  /** answers whether it could be read; `quiet`: no word about it if it couldn't (someone is still changing it) */
  onText: (text: string, quiet?: boolean) => boolean;
  onFile: (f: File | undefined) => Promise<boolean>;
  /** the clipboard's text, null when the browser doesn't give it */
  onPaste: () => Promise<string | null>;
  onReplace: () => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const [over, setOver] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const again = useRef<HTMLButtonElement>(null);

  // the box folds into its row and back: the focus goes along, where it was in it
  const held = useRef(false);
  useEffect(() => {
    if (!held.current) return;
    held.current = false;
    (read === null ? box : again).current?.focus();
  }, [read]);
  const hold = () => { held.current = !!frame.current?.contains(document.activeElement); };

  const take = (next: string, quiet?: boolean) => {
    setText(next);
    hold();
    if (onText(next, quiet)) setText('');
    else held.current = false;
  };
  const takeFile = async (f: File | undefined) => {
    hold();
    if (await onFile(f)) setText('');
    else held.current = false;
  };
  const paste = async () => {
    const got = await onPaste();
    if (got === null) box.current?.focus();
    else take(got);
  };

  const drag = {
    onDragOver: (e: DragEvent) => {
      if (disabled || read !== null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => { if (!frame.current?.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      if (disabled || read !== null) return;
      const file = e.dataTransfer.files[0];
      if (file) void takeFile(file);
      else if (e.dataTransfer.getData('text/plain')) take(e.dataTransfer.getData('text/plain'));
    },
  };

  return (
    <div
      ref={frame}
      data-import-box=""
      className={cn(FRAME, read === null && 'focus-within:border-[var(--ab-ring)]', over && 'border-[var(--ab-ring)] bg-surface-2')}
      {...drag}
    >
      <input ref={chooser} type="file" accept=".json,.txt,.md,application/json,text/plain" className="hidden" onChange={(e) => { void takeFile(e.target.files?.[0]); e.target.value = ''; }} />
      {read === null ? (
        <>
          <div className={cn(HEADER, 'border-b border-(--cb-border)')}>
            <span className="me-2 min-w-0 flex-1 truncate font-mono text-note text-(--cb-muted) select-none">{t('prefs.import.answerFrom', { who })}</span>
            <CodeHeaderButton disabled={disabled} onClick={() => chooser.current?.click()} className={HEADER_WORD}><Upload className="size-3.5" />{t('prefs.import.choose')}</CodeHeaderButton>
            <CodeHeaderButton disabled={disabled} onClick={() => void paste()} className={HEADER_WORD}><ClipboardPaste className="size-3.5" />{t('menu.paste')}</CodeHeaderButton>
          </div>
          <textarea
            ref={box}
            value={text}
            disabled={disabled}
            aria-label={t('prefs.import.answerFrom', { who })}
            aria-invalid={!!problem}
            aria-describedby={problem ? 'import-problem' : undefined}
            placeholder={t('prefs.import.placeholder')}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => take(e.target.value, !BROUGHT.has((e.nativeEvent as InputEvent).inputType))}
            onBlur={() => { if (text.trim() && !problem) take(text); }}
            className="block max-h-[200px] min-h-[104px] w-full resize-none border-0 bg-transparent px-3.5 py-3 font-mono text-ui leading-6 text-(--cb-plain) outline-none [field-sizing:content] placeholder:text-(--cb-muted)"
          />
          {problem ? (
            <div id="import-problem" role="alert" className="flex items-start gap-2 border-t border-(--cb-border) px-3.5 py-2.5 text-ui text-danger">
              <Icon icon={AlertTriangle} size={15} className="mt-0.5 shrink-0" />
              <span className="min-w-0">{problem}</span>
            </div>
          ) : null}
        </>
      ) : (
        <div className={HEADER}>
          <Icon icon={Check} size={15} className="shrink-0 text-success" />
          <span role="status" title={read} className="mx-1.5 min-w-0 flex-1 truncate text-ui text-(--cb-plain)">{read}</span>
          <CodeHeaderButton ref={again} disabled={disabled} onClick={() => { held.current = true; onReplace(); }} className={HEADER_WORD}>{t('workflows.asset.replace')}</CodeHeaderButton>
        </div>
      )}
    </div>
  );
}
