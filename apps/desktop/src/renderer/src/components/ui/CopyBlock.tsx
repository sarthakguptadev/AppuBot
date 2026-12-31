import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from './cn';

/** The block a dialog's step holds its one thing in: a command, a code, what went wrong. */
// (as high as a command of two lines, three in a window as narrow as a phone's)
export const STEP_BLOCK = 'squircle flex min-h-[68px] max-sm:min-h-[88px] items-center rounded-form px-4 py-3.5';

/**
 * Something to copy (a command, a code, a key) across the dialog. Each of its `parts` keeps to one line, so an address,
 * an option or a code never breaks; where the dialog is too narrow for the longest the block scrolls sideways under a
 * soft end. A click copies it, unless it ends a selection. `action`: its Copy, where that isn't the dialog's own button.
 */
export function CopyBlock({ text, parts = [text], onCopy, action, off, className, codeClassName }: {
  text: string; parts?: readonly string[]; onCopy?: () => void; action?: ReactNode; off?: boolean; className?: string; codeClassName?: string;
}) {
  const scroller = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  const look = () => { const el = scroller.current; if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1); };
  useLayoutEffect(() => {
    look();
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    if (scroller.current) seen?.observe(scroller.current);
    return () => seen?.disconnect();
  }, [text]);
  return (
    <div
      className={cn(STEP_BLOCK, 'gap-3 bg-surface-2', off ? 'opacity-50' : onCopy && 'cursor-pointer hover:bg-surface-3', className)}
      onClick={() => { if (!getSelection()?.toString()) onCopy?.(); }}
    >
      <code
        ref={scroller}
        dir="ltr"
        onScroll={look}
        className={cn(
          'min-w-0 flex-1 overflow-x-auto font-mono text-note leading-5 text-fg [font-variant-ligatures:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          more && '[mask-image:linear-gradient(to_left,transparent,#000_28px)]',
          !off && 'selectable', !off && onCopy && 'cursor-pointer',
          codeClassName,
        )}
      >
        {parts.flatMap((part, i): ReactNode[] => [i ? ' ' : '', <span key={part} className="whitespace-nowrap">{part}</span>])}
      </code>
      {action ? <div className="shrink-0" onClick={(e) => e.stopPropagation()}>{action}</div> : null}
    </div>
  );
}
