import { useEffect, useRef, type CSSProperties } from 'react';
import { cn } from '../../components/ui';
import { machineParams, useT } from '../../lib/i18n';
import { heapHeight } from './Playground';
import { Cta, Headline, QuietButton } from './ui';

/** Where Appu stands: from the window's middle, in pixels, and how big (1: the launch's logo). */
export interface Pose { x: number; y: number; scale: number }

export interface WelcomeProps {
  /** its words are on screen */
  shown: boolean;
  /** `browser`: the sign-in is open there; `offline`: AppuBot Cloud didn't answer */
  phase: 'idle' | 'browser' | 'offline';
  busy: boolean;
  /** what went wrong with the last sign-in */
  error?: string | undefined;
  onStart: () => void;
  onRetry: () => void;
  /** absent while the backend asks for a sign-in before anything */
  onLocal?: (() => void) | undefined;
  /** the window, for the room the words have over the team */
  w?: number;
  h?: number;
}

/** A welcome: its words, and where Appu stands beside them (`team`: with his teammates, in the heap at the window's bottom). Swapping it swaps the first screen, and nothing else. */
export interface WelcomeLook { Words: (p: WelcomeProps) => React.ReactNode; pose: (w: number, h: number) => Pose; team?: boolean }

const at = (ms: number) => ({ '--at': `${ms}ms` }) as CSSProperties;

/** The line, large, and one way in; under them the team it speaks of (Playground.tsx), which the page leaves the floor to. */
function Words({ shown, phase, busy, error, onStart, onRetry, onLocal, w = 1040, h = 760 }: WelcomeProps) {
  const t = useT();
  // Enter goes in, from the moment the words are there
  const go = useRef<HTMLDivElement>(null);
  useEffect(() => { if (shown) go.current?.querySelector('button')?.focus({ preventScroll: true }); }, [shown, phase]);
  const said = phase === 'offline' ? t('onboarding.first.offline') : error || (phase === 'browser' ? t('cloud.signIn.waiting') : null);
  return (
    <div className={cn('fr-words pointer-events-none absolute inset-x-0 top-0 z-[1] flex flex-col items-center justify-center px-10 pt-6 text-center', shown && 'fr-in')} style={{ height: Math.max(360, h - heapHeight(w, h)) }} inert={!shown}>
      <div className="fr-word fr-line"><Headline className="fr-title max-w-[15em]">{t('onboarding.first.line')}</Headline></div>
      <div className="fr-word pointer-events-auto mt-10 flex flex-col items-center gap-2" style={at(70)}>
        <div ref={go} className="fr-go flex w-[260px] justify-center">
          {phase === 'offline'
            ? <Cta key="go" title={t('onboarding.tryAgain')} loading={busy} onClick={onRetry} />
            : <Cta key="go" title={t(phase === 'browser' ? 'cloud.signIn.openAgain' : 'onboarding.first.start')} loading={busy} onClick={onStart} />}
        </div>
        {onLocal ? <QuietButton title={t('onboarding.first.local', machineParams())} onClick={onLocal} /> : null}
        {/* its room is always there, so nothing moves when it speaks */}
        <p role="status" className={cn('mt-2 flex min-h-6 max-w-[520px] items-center text-copy', error && phase !== 'offline' ? 'selectable text-danger' : 'text-fg-2')}>{said}</p>
      </div>
    </div>
  );
}

export const HELLO: WelcomeLook = { Words, pose: () => ({ x: 0, y: 0, scale: 1 }), team: true };
