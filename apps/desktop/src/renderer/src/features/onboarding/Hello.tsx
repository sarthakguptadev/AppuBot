import { useEffect, useRef, type CSSProperties } from 'react';
import { Icon, Menu, cn } from '../../components/ui';
import { ChevronDown } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';
import { heapHeight } from './Playground';
import { PRIVACY_URL, TERMS_URL } from '../../lib/links';
import { native } from '../../lib/native';
import type { FirstPlace } from './firstRunFlow';
import { Cta, Headline, QuietButton, RIGHT } from './ui';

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
  /** where the first bot will run */
  place: FirstPlace;
  onPlace: (place: FirstPlace) => void;
  /** on without the sign-in, where that can be */
  onSkip?: (() => void) | undefined;
  /** the window, for the room the words have over the team */
  w?: number;
  h?: number;
}

/** A welcome: its words, and where Appu stands beside them (`team`: with his teammates, in the heap at the window's bottom). Swapping it swaps the first screen, and nothing else. */
export interface WelcomeLook { Words: (p: WelcomeProps) => React.ReactNode; pose: (w: number, h: number) => Pose; team?: boolean }

const at = (ms: number) => ({ '--at': `${ms}ms` }) as CSSProperties;

function LegalLink({ title, url }: { title: string; url: string }) {
  return (
    <button type="button" onClick={() => void native().openExternal(url)} className="ab-press no-drag flex h-8 items-center rounded-full px-2.5 text-note text-muted outline-none hover:text-fg focus-visible:bg-surface-2 focus-visible:text-fg">
      {title}
    </button>
  );
}

/** The place the person starts with, small under the way in: AppuBot Cloud, or this computer. */
function PlacePicker({ place, onPlace }: { place: FirstPlace; onPlace: (place: FirstPlace) => void }) {
  const t = useT();
  const places = [
    { id: 'cloud' as const, label: 'AppuBot Cloud' },
    { id: 'computer' as const, label: t('app.thisComputer') },
  ];
  const now = places.find((p) => p.id === place)!;
  return (
    <Menu
      align="center" className="!z-[95] min-w-[168px]" label={now.label}
      items={places.map((p) => ({ label: p.label, checked: p.id === place, current: p.id === place, onSelect: () => onPlace(p.id) }))}
      trigger={(a) => (
        <button
          type="button" {...a}
          className="ab-press no-drag flex h-7 items-center gap-1 rounded-full px-2.5 text-note text-fg-2 outline-none hover:bg-surface-2 hover:text-fg focus-visible:bg-surface-2 aria-expanded:bg-surface-2 aria-expanded:text-fg"
        >
          {now.label}
          <Icon icon={ChevronDown} size={12} className="text-muted" />
        </button>
      )}
    />
  );
}

/** The line, large, and one way in; under them the team it speaks of (Playground.tsx), which the page leaves the floor to. */
function Words({ shown, phase, busy, error, onStart, onRetry, place, onPlace, onSkip, w = 1040, h = 760 }: WelcomeProps) {
  const t = useT();
  // Enter goes in, from the moment the words are there
  const go = useRef<HTMLDivElement>(null);
  useEffect(() => { if (shown) go.current?.querySelector('button')?.focus({ preventScroll: true }); }, [shown, phase]);
  const said = phase === 'offline' ? t('onboarding.first.offline') : error || (phase === 'browser' ? t('cloud.signIn.waiting') : null);
  return (
    <div className={cn('fr-words pointer-events-none absolute inset-x-0 top-0 z-[1] flex flex-col items-center px-10 pt-6 text-center', shown && 'fr-in')} style={{ height: Math.max(360, h - heapHeight(w, h)) }} inert={!shown}>
      {/* out of the way, in the window's corner */}
      <div className={cn('fr-word pointer-events-auto absolute top-2.5 flex items-center', RIGHT)} style={at(140)}>
        <LegalLink title={t('onboarding.terms')} url={TERMS_URL} />
        <LegalLink title={t('onboarding.privacy')} url={PRIVACY_URL} />
      </div>
      <div className="flex-1" />
      <div className="fr-word fr-line"><Headline className="fr-title max-w-[15em]">{t('onboarding.first.line')}</Headline></div>
      <div className="fr-word pointer-events-auto mt-10 flex flex-col items-center gap-2" style={at(70)}>
        <div ref={go} className="fr-go flex w-[260px] justify-center">
          {phase === 'offline'
            ? <Cta key="go" title={t('onboarding.tryAgain')} loading={busy} onClick={onRetry} />
            : <Cta key="go" title={t(phase === 'browser' ? 'cloud.signIn.openAgain' : 'onboarding.first.start')} loading={busy} onClick={onStart} />}
        </div>
        <PlacePicker place={place} onPlace={onPlace} />
        {/* one line under it, for what there is to say; its room is always there, so nothing moves */}
        <div className="mt-1 flex min-h-6 max-w-[520px] items-center justify-center">
          <p role="status" className={cn('text-copy', error && phase !== 'offline' ? 'selectable text-danger' : 'text-fg-2')}>{said}</p>
        </div>
        {onSkip ? <QuietButton title={t('cloud.signIn.skip')} onClick={onSkip} /> : null}
      </div>
      {/* in the middle of their room, but for a long line, which leaves the top of the heap its own */}
      <div className="min-h-[84px] flex-1" />
    </div>
  );
}

export const HELLO: WelcomeLook = { Words, pose: () => ({ x: 0, y: 0, scale: 1 }), team: true };
