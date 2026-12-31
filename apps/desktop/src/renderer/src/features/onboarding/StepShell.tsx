import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { cn } from '../../components/ui';
import { Cta, Headline, Lead, QuietButton, TopBar, rise, type StepAction } from './ui';

/** how wide a step's content is */
const WIDTHS = { sm: 'max-w-[460px]', md: 'max-w-[720px]', lg: 'max-w-[860px]', xl: 'max-w-[1040px]' } as const;

/**
 * One setup step: the top row (Back, the stage dots), the step's picture, a centred headline and one plain line, the
 * step's content, then its one clear action with a quiet second one under it, pinned to the window's bottom so they
 * sit in the same place on every step. The content scrolls when it must (a short window); the actions never do.
 */
export function StepShell({ hero, title, body, children, onBack, primary, secondary, footnote, width = 'md', tight, bare }: {
  /** above the headline (the crew, a bot, a mark) */
  hero?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  children?: ReactNode;
  onBack?: () => void;
  primary?: StepAction;
  /** the quiet action under the main one */
  secondary?: { title: string; onClick: () => void; disabled?: boolean };
  /** a small line under the actions */
  footnote?: ReactNode;
  width?: keyof typeof WIDTHS;
  /** less room between the headline and a tall content (the plan cards) */
  tight?: boolean;
  /** no stage dots at the top */
  bare?: boolean | undefined;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar onBack={onBack} center={bare ? <span /> : undefined} />
      <div className="flex min-h-0 flex-1 overflow-y-auto px-10">
        <div className={cn('m-auto flex w-full flex-col items-center py-4', WIDTHS[width])}>
          {hero ? <motion.div {...rise(0, 12)} className="mb-7 flex justify-center [@media(max-height:760px)]:mb-4">{hero}</motion.div> : null}
          <motion.div {...rise(0.05, 8)} className="flex flex-col items-center gap-3">
            <Headline>{title}</Headline>
            {body ? <Lead>{body}</Lead> : null}
          </motion.div>
          {children ? <motion.div {...rise(0.12, 8)} className={cn('w-full', tight ? 'mt-6 [@media(max-height:760px)]:mt-4' : 'mt-9 [@media(max-height:760px)]:mt-5')}>{children}</motion.div> : null}
        </div>
      </div>
      {primary || secondary || footnote ? (
        <footer className="flex shrink-0 flex-col items-center gap-1 px-10 pt-3 pb-7 [@media(max-height:760px)]:pb-4">
          {primary ? <Cta {...primary} /> : null}
          {secondary ? <QuietButton {...secondary} /> : null}
          {footnote ? <div className={cn('text-center text-ui text-muted', !secondary && 'pt-2')}>{footnote}</div> : null}
        </footer>
      ) : <div className="h-7 shrink-0" />}
    </div>
  );
}
