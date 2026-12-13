/**
 * Opening and closing parts of the transcript (a turn's working, a tool's details, a list of changed files). A fold
 * grows to its content's height while the content fades in and settles 4px down; closing plays it back and then lets
 * the content go. Its content isn't rendered until the first time it opens, and a closed fold can't be focused or read
 * out. Reduce Motion skips the movement.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Icon, cn } from '../../components/ui';
import { ChevronRight } from '../../components/ui/icons';

/** How long opening or closing takes. */
export const FOLD_MS = 220;
/** How long after closing the content is let go: once the closing has played out, with a little room. */
export const FOLD_RELEASE_MS = FOLD_MS + 40;

/** The arrow beside a fold's heading: points right when closed, down when open. */
export function FoldChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <Icon
      icon={ChevronRight}
      size={14}
      className={cn('size-3.5 shrink-0 text-muted transition-transform duration-[220ms] ease-out motion-reduce:transition-none', open ? 'rotate-90' : 'rotate-0', className)}
    />
  );
}

type Stage = 'gone' | 'shut' | 'open';

/** Where a fold is: not rendered, rendered but shut (about to open, or closing), or open. */
function useStage(open: boolean): Stage {
  const [stage, setStage] = useState<Stage>(open ? 'open' : 'gone');
  useEffect(() => {
    if (open) {
      // rendered shut first, so the opening has a frame to start from
      setStage((s) => (s === 'gone' ? 'shut' : s));
      const frame = requestAnimationFrame(() => setStage('open'));
      return () => cancelAnimationFrame(frame);
    }
    setStage((s) => (s === 'gone' ? s : 'shut'));
    const release = setTimeout(() => setStage('gone'), FOLD_RELEASE_MS);
    return () => clearTimeout(release);
  }, [open]);
  return stage;
}

export function FoldRegion({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  const stage = useStage(open);
  if (stage === 'gone') return null;
  const shown = stage === 'open';
  // the height eases between 0 and the content's own (interpolate-size lets a transition reach `auto`)
  return (
    <div
      data-fold={shown ? 'open' : 'shut'}
      aria-hidden={open ? undefined : true}
      inert={!open}
      className={cn(
        'overflow-hidden [interpolate-size:allow-keywords] transition-[height,opacity] duration-[220ms] ease-out motion-reduce:transition-none',
        shown ? 'h-auto opacity-100' : 'h-0 opacity-0',
      )}
    >
      <div className={cn('transition-[opacity,translate] duration-[220ms] ease-out motion-reduce:transition-none', shown ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-1 opacity-0', className)}>
        {children}
      </div>
    </div>
  );
}
