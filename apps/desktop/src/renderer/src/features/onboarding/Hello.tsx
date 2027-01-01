import { useEffect, useRef, type CSSProperties } from 'react';
import { cn } from '../../components/ui';
import { machineParams, useT } from '../../lib/i18n';
import { PRIVACY_URL, TERMS_URL } from '../../lib/links';
import { native } from '../../lib/native';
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
  /** the days a new account is free in the cloud; none: not on offer */
  freeDays?: number | undefined;
}

/** A welcome: its words, and where Appu stands beside them. Swapping it swaps the first screen, and nothing else. */
export interface WelcomeLook { Words: (p: WelcomeProps) => React.ReactNode; pose: (w: number, h: number) => Pose }

const at = (ms: number) => ({ '--at': `${ms}ms` }) as CSSProperties;

function LegalLink({ title, url }: { title: string; url: string }) {
  return (
    <button type="button" onClick={() => void native().openExternal(url)} className="no-drag rounded-[6px] px-1 text-note text-muted underline underline-offset-2 hover:text-fg-2">
      {title}
    </button>
  );
}

/** Appu in the middle, one line under him, one way in, and the quiet one under it. */
function Words({ shown, phase, busy, error, onStart, onRetry, onLocal, freeDays }: WelcomeProps) {
  const t = useT();
  // Enter goes in, from the moment the words are there
  const go = useRef<HTMLDivElement>(null);
  useEffect(() => { if (shown) go.current?.querySelector('button')?.focus({ preventScroll: true }); }, [shown, phase]);
  const said = phase === 'offline' ? t('onboarding.first.offline') : error || (phase === 'browser' ? t('cloud.signIn.waiting') : freeDays ? t('onboarding.first.week', { days: freeDays }) : null);
  return (
    <div className={cn('absolute inset-0', shown && 'fr-in')} inert={!shown}>
      <div className="absolute inset-x-0 top-[calc(50%-14px)] flex flex-col items-center px-10 text-center">
        <div className="fr-word fr-line"><Headline className="max-w-[820px]">{t('onboarding.first.line')}</Headline></div>
        {/* its room is always there, so nothing under it moves when it speaks */}
        <p role="status" className={cn('fr-word mt-3 flex min-h-6 max-w-[520px] items-center text-copy', error && phase !== 'offline' ? 'selectable text-danger' : 'text-fg-2')} style={at(60)}>{said}</p>
        <div className="fr-word mt-7 flex w-full flex-col items-center gap-2" style={at(90)}>
          <div ref={go} className="fr-go flex w-full justify-center">
            {phase === 'offline'
              ? <Cta key="go" title={t('onboarding.tryAgain')} loading={busy} onClick={onRetry} />
              : <Cta key="go" title={t(phase === 'browser' ? 'cloud.signIn.openAgain' : 'onboarding.first.start')} loading={busy} onClick={onStart} />}
          </div>
          {onLocal ? <QuietButton title={t('onboarding.first.local', machineParams())} onClick={onLocal} /> : null}
        </div>
      </div>
      <div className="fr-word absolute inset-x-0 bottom-0 flex justify-center gap-3 pb-6" style={at(130)}>
        <LegalLink title={t('onboarding.terms')} url={TERMS_URL} />
        <LegalLink title={t('onboarding.privacy')} url={PRIVACY_URL} />
      </div>
    </div>
  );
}

export const HELLO: WelcomeLook = { Words, pose: (_w, h) => ({ x: 0, y: -Math.min(128, h * 0.165), scale: 1.55 }) };
