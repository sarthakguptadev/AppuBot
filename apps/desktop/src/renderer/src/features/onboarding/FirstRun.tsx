import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cloudCacheKey } from '@appubot/chat-core';
import { analyticsAgent } from '@appubot/chat-core/analytics';
import { StartDone } from '../../components/layout/StartScreen';
import { SaidHere, useSpot } from '../../components/ui';
import { call } from '../../lib/actions';
import { track } from '../../lib/analytics';
import { activeComputer, localGateway } from '../../lib/gateway';
import { machineParams, useT } from '../../lib/i18n';
import { getState, setState, useStore, type AppState } from '../../lib/store';
import { flightMoves, whenStarted } from '../../web/startScreen';
import { loadBrain, useBrain, weekAhead } from '../brain/brainStore';
import { loadCloud, signInToCloud, useCloud } from '../cloud/cloudAccount';
import { switchComputer, useCloudLink } from '../cloud/cloudClient';
import { staysHere } from '../cloud/signInFirst';
import { markCloudWelcomed } from '../cloud/CloudWelcome';
import { markWhatsNewSeen } from '../whatsNew/WhatsNew';
import { AgentsStep } from './AgentsStep';
import { askHeard, entryOf, newHere, saveFirstPlace, saveFirstStep, savedFirstPlace, savedFirstStep, type FirstPlace, type FirstStep } from './firstRunFlow';
import { HELLO, type Pose, type WelcomeLook } from './Hello';
import { useReducedMotion } from './mocks';
import { Playground } from './Playground';
import './firstRun.css';

/** the first screen: another look goes here */
const WELCOME: WelcomeLook = HELLO;

/** the account not read, or its bots not on screen, this long after a sign-in: it says so */
const ENTER_WAIT_MS = 10_000;
/** the app's bots here, their chat is waited for this long */
const CHAT_WAIT_MS = 2500;
/** the browser may take a while (a new account verifies its email); after that the first button is back */
const BROWSER_MS = 5 * 60_000;
/** the way to his place and the blink as he lands (web/startScreen.ts) */
const FLIGHT_MS = 840;
const FADE_MS = 520;

/** the chat on screen has its messages (or none is, or it can't have them) */
const chatIsIn = (s: AppState): boolean => {
  const c = s.selectedThreadId ? s.convo[s.selectedThreadId] : undefined;
  return !s.selectedThreadId || !!c?.loaded || !!c?.failed || !!c?.ids.length;
};

/** how wide the launch's logo is (web.html `.appu`) */
const LOGO = 78;

const MIDDLE: Pose = { x: 0, y: 0, scale: 1 };
const css = (p: Pose): string => `translate(${p.x}px, ${p.y}px) scale(${p.scale})`;

function useWindowSize(): { w: number; h: number } {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const f = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return size;
}

/**
 * The first run where the bots live in the cloud (firstRunFlow.ts): the welcome, then the browser's sign-in, then the
 * person's bots, with nothing in between. With This computer picked under the button the sign-in comes too, but
 * they can go on without it: then the AI its bots run on and the chat, where what comes with a plan is there and locked (billing/Locked.tsx). It lies over the app until what opens is there; then the welcome's own page draws in to the chat's place while
 * Appu goes to his over the rail, and the app under it takes clicks and keys from that moment.
 */
export function FirstRun({ leaving, onGone, onSetup }: {
  /** the app is under it now: go once its chat is there */
  leaving: boolean;
  onGone: () => void;
  /** an account that needs the setup from before (a computer being made, plans to pick) */
  onSetup: () => void;
}) {
  const t = useT();
  const said = useSpot('page');
  const { w, h } = useWindowSize();
  const reduced = useReducedMotion();
  const view = useCloud((s) => s.view);
  const busy = useCloud((s) => !!s.busy.signIn);
  const [step, setStep] = useState<FirstStep>(savedFirstStep);
  const [place, setPlace] = useState<FirstPlace>(savedFirstPlace);
  // signed in and back from this computer's step: the next press goes on
  const [held, setHeld] = useState(false);
  const [started, setStarted] = useState(false);
  const [asked, setAsked] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [going, setGoing] = useState(false);
  const signedIn = !!view?.signedIn;

  // the launch's Appu hands over to this one in the middle of whatever he is doing
  useEffect(() => whenStarted(() => {
    for (const part of ['.appu-breath', '.appu-body', '.appu-look', '.appu-eye']) {
      const from = document.querySelector(`#start ${part}`)?.getAnimations?.()[0]?.currentTime;
      if (from != null) logo.current?.querySelectorAll(part).forEach((el) => { for (const a of el.getAnimations()) a.currentTime = from; });
    }
    setStarted(true);
  }), []);
  // a new install starts on this version's notes: only later updates are announced
  useEffect(markWhatsNewSeen, []);
  useEffect(() => { if (!leaving) saveFirstStep(step); }, [step, leaving]);
  useEffect(() => {
    if (!asked) return undefined;
    const timer = setTimeout(() => setAsked(false), BROWSER_MS);
    return () => clearTimeout(timer);
  }, [asked]);
  useEffect(() => { if (view?.error) setAsked(false); }, [view?.error]);
  // back online: what couldn't be read is
  useEffect(() => {
    const on = () => { if (!useCloud.getState().view?.catalog) void loadCloud(true); };
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, []);

  /* ---------- in: signed in, onto the person's bots ---------- */
  const signedInAt = useRef(0);
  if (!signedIn) signedInAt.current = 0;
  else if (!signedInAt.current) signedInAt.current = Date.now();
  const local = step === 'local';
  const account = view?.signedIn && !local && !held ? entryOf(view, signedInAt.current) : null;
  const status = useBrain((s) => s.view?.status);
  const stays = place === 'computer' && account?.to === 'open' ? newHere(view, status) : false;
  const entry = stays === false ? account : { to: 'wait' as const };
  useEffect(() => {
    if (stays === null) void loadBrain(true);
    else if (stays && !leaving) toLocal(true);
  }, [stays, leaving]);
  const opening = useRef(false);
  const enter = useCallback(async (team?: string) => {
    if (opening.current) return;
    opening.current = true;
    setFailed(false);
    // its first bot says hello itself: no page explaining it beside this computer's bots
    markCloudWelcomed(cloudCacheKey(team));
    // before the app is under this: its bots list reads it once, as it comes
    askHeard(true);
    await switchComputer('cloud', team);
    opening.current = false;
    if (activeComputer() !== 'cloud') { askHeard(false); setFailed(true); return; }
    track('onboarding_completed', { agent: analyticsAgent(getState().settings?.defaultProviderId), skipped_steps: 0 });
    saveFirstStep(null);
    saveFirstPlace(null);
    void localGateway().call('settings.update', { onboarded: true }).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (leaving || failed || !entry) return undefined;
    if (entry.to === 'open') { void enter(entry.team); return undefined; }
    if (entry.to === 'setup') { onSetup(); return undefined; }
    const timer = setTimeout(() => setFailed(true), ENTER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [entry?.to, entry?.to === 'open' ? entry.team : undefined, leaving, failed, enter, onSetup]);

  const pick = (to: FirstPlace) => { setPlace(to); saveFirstPlace(to); };
  const toLocal = (on: boolean) => { staysHere(on); setStep(on ? 'local' : 'welcome'); };
  const start = async () => {
    if (signedIn) { setHeld(false); return; }
    // no connection: this computer needs none
    if (place === 'computer' && !view?.catalog) { toLocal(true); return; }
    if (await signInToCloud({ signup: true })) setAsked(true);
  };
  const retry = async () => {
    setRetrying(true);
    await loadCloud(true);
    setRetrying(false);
    setFailed(false);
  };

  /* ---------- this computer only ---------- */
  const finishLocal = async () => {
    const s = await call('settings.update', { onboarded: true }, { errorTitle: t('onboarding.saveFailed') });
    if (!s) return;
    track('onboarding_completed', { agent: analyticsAgent(s.defaultProviderId), skipped_steps: 0 });
    askHeard(true);
    saveFirstStep(null);
    saveFirstPlace(null);
    setState({ settings: s });
  };

  /* ---------- out: the app is under it ---------- */
  const here = useCloudLink((s) => s.computer === 'local' || s.ready || s.cached);
  const chat = useStore(chatIsIn);
  // opening the app starts the free week, which says whose bots the list shows
  const inCloud = useCloudLink((s) => s.computer === 'cloud');
  const ahead = useBrain((s) => inCloud && weekAhead(s.view?.status));
  useEffect(() => {
    if (!leaving || going) return undefined;
    if (here && chat && !ahead) { setGoing(true); return undefined; }
    // the app has its own words for a chat or a cloud that takes long
    const timer = setTimeout(() => setGoing(true), here ? CHAT_WAIT_MS : ENTER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [leaving, going, here, chat, ahead]);

  const root = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const logo = useRef<HTMLDivElement>(null);
  const [home, setHome] = useState<Pose | null>(null);
  useLayoutEffect(() => {
    if (!going) return undefined;
    const still = reduced || document.hidden;
    const place = still ? undefined : document.querySelector('.tab-row-logo > *')?.getBoundingClientRect();
    const card = still ? undefined : document.querySelector('.content-card')?.getBoundingClientRect();
    if (place?.width) {
      setHome({ x: place.left + place.width / 2 - window.innerWidth / 2, y: place.top + place.height / 2 - window.innerHeight / 2, scale: place.width / LOGO });
      root.current?.setAttribute('data-home', '');
      if (logo.current) void flightMoves(logo.current);
    }
    if (card?.width && cover.current) {
      const round = getComputedStyle(document.querySelector('.content-card')!).borderTopLeftRadius;
      cover.current.style.clipPath = `inset(${card.top}px ${window.innerWidth - card.right}px ${window.innerHeight - card.bottom}px ${card.left}px round ${round})`;
    }
    // ready to type, unless something in the app has the keys already
    const box = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-composer]')].filter((e) => !e.disabled && e.offsetParent).at(-1);
    const on = document.activeElement;
    if (box && (!on || on === document.body || root.current?.contains(on))) box.focus({ preventScroll: true });
    const timer = setTimeout(onGone, place?.width ? FLIGHT_MS : FADE_MS);
    return () => clearTimeout(timer);
    // once, as it goes
  }, [going]);

  /* ---------- Appu ---------- */
  // this computer needs no connection
  const offline = failed || (place === 'cloud' && !view?.catalog && !signedIn);
  // the sign-in is open in the browser
  const out = !signedIn && (asked || !!view?.signingIn);
  const inside = leaving || (signedIn && !failed && !local && !held);
  const ready = started && !inside && !local;
  // first they fall in, then the page speaks; from then on the words are there at once (back from this computer's step)
  const [landed, setLanded] = useState(!WELCOME.team);
  const onLanded = useCallback(() => setLanded(true), []);
  const words = ready && landed;
  // once he is awake with his team, the heap moves him (Playground.tsx); out of it he goes from where he lay
  const playing = !!WELCOME.team && ready;
  // each time the page is back (from the quiet way, from a sign-in that got nowhere) they come in again
  const played = useRef({ on: false, times: 0 });
  if (playing && !played.current.on) played.current.times += 1;
  played.current.on = playing;
  const pose = home ?? (inside || !started ? MIDDLE : local ? { x: 0, y: -(h / 2 - 34), scale: 0.5 } : WELCOME.pose(w, h));
  const stand = useRef<HTMLDivElement>(null);
  const lead = useMemo(() => ({ el: stand, size: LOGO }), []);
  const stands = css(pose);
  useLayoutEffect(() => {
    const el = stand.current;
    if (!el) return;
    // theirs from where he is at this moment, also halfway to somewhere
    if (playing) el.style.transform = getComputedStyle(el).transform;
    el.toggleAttribute('data-team', playing);
    if (!playing) el.style.transform = stands;
  }, [playing, stands]);
  // the way in is under the pointer: they all hop
  const [hop, setHop] = useState(0);
  const over = (e: ReactPointerEvent) => {
    const on = (x: EventTarget | null, what: string) => x instanceof Element && !!x.closest(what);
    if (on(e.target, '.fr-go button:enabled') && !on(e.relatedTarget, '.fr-go')) setHop((n) => n + 1);
  };
  // his eyes follow the pointer, and what has the keys, and he leans after them; the button under it, he perks up (firstRun.css)
  const gaze = useRef<HTMLElement>(null);
  const lean = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reduced || going) {
      for (const el of [gaze.current, lean.current]) if (el) el.style.transform = '';
      return undefined;
    }
    const look = (x: number, y: number) => {
      const r = logo.current?.getBoundingClientRect();
      if (!r || !gaze.current || !lean.current) return;
      const dx = x - (r.left + r.width / 2);
      const dy = y - (r.top + r.height / 2);
      const far = Math.min(1, Math.hypot(dx, dy) / 260);
      const turn = Math.atan2(dy, dx);
      const [right, down] = [Math.cos(turn) * far, Math.sin(turn) * far];
      gaze.current.style.transform = `translate(${(right * 13).toFixed(2)}%, ${(down * 12).toFixed(2)}%)`;
      lean.current.style.transform = `translate(${(right * 2.5).toFixed(2)}px, ${(down * 2).toFixed(2)}px) rotate(${(right * 5).toFixed(2)}deg)`;
    };
    const move = (e: PointerEvent) => look(e.clientX, e.clientY);
    const focus = (e: FocusEvent) => { if (e.target instanceof HTMLElement && e.target.matches(':focus-visible')) { const r = e.target.getBoundingClientRect(); look(r.left + r.width / 2, r.top + r.height / 2); } };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('focusin', focus);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('focusin', focus); };
  }, [reduced, going]);

  const { Words } = WELCOME;
  return (
    <div ref={root} className="fr" data-going={going || undefined} data-step={local && !leaving ? 'local' : undefined} aria-busy={inside || undefined}>
      {leaving ? null : <StartDone alone />}
      <div ref={cover} className="fr-cover" />
      {going ? null : <div className="drag absolute inset-x-0 top-0 h-12" />}
      {local ? (
        <div className={`absolute inset-0 flex flex-col ${started && !leaving ? 'fr-in' : ''}`} inert={leaving}>
          <div className="fr-word flex min-h-0 flex-1 flex-col">
            <AgentsStep bare body={t('onboarding.first.localOnly', machineParams())} onNext={() => void finishLocal()} onBack={() => { setHeld(signedIn); toLocal(false); }} />
          </div>
        </div>
      ) : (
        <div className="contents" onPointerOver={over}>
          <Words
            shown={words} w={w} h={h} phase={offline ? 'offline' : out ? 'browser' : 'idle'} busy={busy || retrying} error={view?.error}
            onStart={() => void start()} onRetry={() => void retry()}
            place={place} onPlace={pick} onSkip={place === 'computer' && !signedIn && (out || view?.error) ? () => toLocal(true) : undefined}
          />
        </div>
      )}
      {played.current.times ? <Playground key={played.current.times} lead={lead} open={!playing} hop={hop} onLanded={onLanded} /> : null}
      <div ref={stand} className="fr-pose" style={going && !home ? { opacity: 0 } : undefined}>
        <div ref={lean} className="fr-lean">
          <div className="fr-perk">
            <div ref={logo} className="appu" aria-hidden="true">
              <i className="appu-in"><i className="appu-breath"><i className="appu-body"><i className="appu-look"><i ref={gaze} className="fr-gaze">
                <i className="fr-eyes"><i className="appu-eye" /><i className="appu-eye" /></i>
                <svg className="fr-smile" viewBox="0 0 78 78" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"><path d="M25.6 41.5q4.4-8.4 8.8 0M43.6 41.5q4.4-8.4 8.8 0" /></svg>
              </i></i></i></i></i>
            </div>
          </div>
        </div>
      </div>
      {/* a try to open that failed has its own words */}
      {local || failed ? null : <div className="absolute inset-x-0 top-12"><SaidHere spot={said} look="strip" /></div>}
      {inside && !going ? <p role="status" className="sr-only">{t('ui.loading')}</p> : null}
    </div>
  );
}
