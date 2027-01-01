import { useEffect, useLayoutEffect, useRef } from 'react';
import { cloudText, controlNote, controlPill, computerDisplayName, computerOfSlot, serverOfSlot } from '@appubot/chat-core';
import { ui } from '../../lib/store';
import { useSandboxLimit, useSandboxStep } from '../brain/brainSandbox';
import { ownComputerName } from './cloudView';
import { RotateCw } from '../../components/ui/icons';
import { Button, Spinner } from '../../components/ui';
import { cn } from '../../components/ui/cn';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { useCloud } from './cloudAccount';
import { cloudClientIfAny } from './cloudClient';
import {
  giveBack, keepControl, noteInput, placeSurface, refitScreen, releaseScreen, retryScreen, screenCanvas, takeControl, useCloudDesktop, useScreen, wantScreen,
} from './screenSession';
import { ScreenViewerBody, ScreenViewerShell } from './ScreenViewerShell';

/*
 * Open desktop (plan §4.4): your AppuBot computer's screen (a bot's own, where bots have one; or a team's computer's)
 * filling the app window, on one dark surface: only ✕ at the top right (the traffic lights' row stays clear, so the
 * window still drags by its top), the screen centred as large as it fits in its own shape (`fitScreen`: a box of the
 * screen's shape that noVNC's canvas fills, rounded, so no letterbox shows), and right under it, centred, the Watching /
 * Take control pill (chat-core `controlPill`: "👁 Watching" + a white "Take control"; "You’re in control" + Give back,
 * counting down with Keep control near the end of the two idle minutes). Nothing else: the quality follows the link
 * by itself and a dropped connection comes back by itself ("Reconnecting…" over the last picture). The connection is
 * the shared screen session (`screenSession.ts`), which the side panel's Computer tab previews: expanding the preview
 * opens this with the picture already live. Watching keeps the computer awake while it's open (the title's tooltip
 * says so). Esc closes it, except while you're in control (the key is the computer's then; ✕ still closes).
 * Teach mode (`teach`) takes control as soon as the screen is up, and what the user does is mirrored to the
 * computer's gateway (`teach.input`), which is how the bot learns the steps.
 * A bot's screen is reached from that bot (its Computer tab, its chat's Watch), so the viewer shows that one screen
 * and nothing to switch; Take control is that screen's alone.
 */

export { useCloudDesktop } from './screenSession';

/**
 * `team`: a team's shared computer (absent: the person's own); `screen`: a bot's own screen there (its id; absent: the
 * computer's own, where bots have none); `teach`: mirror the input to its teach session;
 * `sandbox`: one of the account's computers on demand (its id);
 * `signIn`: an agent's sign-in runs on its screen (the agent's name): control is taken at once, so its terminal or
 * browser takes your keys straight away; `from`: the preview it grows out of
 */
export function openCloudDesktop(team?: string, o: { screen?: string; sandbox?: string; teach?: boolean; signIn?: string; from?: DOMRect } = {}): void {
  // one of the person's servers has no screen port to open
  if (serverOfSlot(team)) return;
  useCloudDesktop.setState({ open: true, team, screen: o.screen, sandbox: o.sandbox, teach: !!o.teach, signIn: o.signIn, from: o.from });
}
export function closeCloudDesktop(): void { useCloudDesktop.setState({ open: false, screen: undefined, sandbox: undefined, teach: false, signIn: undefined }); }

/** what the viewer mirrors to a teach session on the computer: a click, a key, a wheel turn, at 0..1 of the screen */
export type ViewerInput =
  | { kind: 'click'; x: number; y: number; button: 'left' | 'right'; count: number }
  | { kind: 'key'; key: string; modifiers: string[] }
  | { kind: 'type'; text: string }
  | { kind: 'scroll'; x: number; y: number; dx: number; dy: number };

/** dev: `?desktop=1` opens the viewer, `?desktop=teach` in teach mode (the browser mock: no desktop answers, so it shows its waking and reconnecting states) */
const PREVIEW = import.meta.env.DEV && typeof location !== 'undefined' ? new URLSearchParams(location.search).get('desktop') : null;

/**
 * The screen session's picture, in this place while it's the best one up (the full viewer's wins over the preview's).
 * `active: false` gives it up while still drawn (the full viewer fading out: the preview has it back at once).
 */
export function ScreenSurface({ slot, className, active = true }: { slot: 'preview' | 'full'; className?: string; active?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    placeSurface(slot, ref.current);
    return () => placeSurface(slot, null);
  }, [slot, active]);
  return <div ref={ref} className={cn('relative', className)} />;
}

/** The computer's name: "Sarthak’s Cloud Computer", the team's "Acme Cloud Computer", or the name of one more of the person's own. */
export function useScreenTitle(team: string | undefined): string {
  return useCloud((s) => {
    const extra = computerOfSlot(team) ?? serverOfSlot(team);
    const c = extra ? s.view?.computers?.find((x) => x.id === extra) : undefined;
    if (c) return c.name;
    const t = team ? s.view?.teams?.find((x) => x.team.id === team) : undefined;
    return t ? computerDisplayName({ team: t.team.name }) : ownComputerName(s.view);
  });
}

export function DesktopView() {
  const t = useT();
  const open = useCloudDesktop((s) => s.open);
  useEffect(() => { if (PREVIEW) openCloudDesktop(undefined, { teach: PREVIEW === 'teach' }); }, []);
  const team = useCloudDesktop((s) => s.team);
  const screen = useCloudDesktop((s) => s.screen);
  const sandbox = useCloudDesktop((s) => s.sandbox);
  const teach = useCloudDesktop((s) => s.teach);
  const signIn = useCloudDesktop((s) => s.signIn);
  const from = useCloudDesktop((s) => s.from);
  const title = useScreenTitle(team);

  // the full viewer wants the screen while it's open (closing it lets the preview, if any, carry on paced)
  useEffect(() => {
    if (!open) return;
    wantScreen('viewer', { full: true, team, screen, sandbox, takeControl: teach || !!signIn });
    return () => releaseScreen('viewer');
  }, [open, team, screen, sandbox, teach, signIn]);

  return (
    <ScreenViewerShell open={open} onClose={closeCloudDesktop} from={from} label={teach ? t('cloud.screen.showOn', { name: title }) : title}>
      <Viewer teach={teach} signIn={signIn} />
    </ScreenViewerShell>
  );
}

function Viewer({ teach, signIn }: { teach: boolean; signIn?: string }) {
  const t = useT();
  const team = useCloudDesktop((s) => s.team);
  const bot = useCloudDesktop((s) => s.screen);
  const sandbox = useCloudDesktop((s) => s.sandbox);
  const step = useSandboxStep(sandbox);
  const stopped = useSandboxLimit(sandbox);
  // false while it fades out after closing: the picture goes back to the preview at once
  const open = useCloudDesktop((s) => s.open);
  const phase = useScreen((s) => s.phase);
  const why = useScreen((s) => s.why);
  const control = useScreen((s) => s.control);
  const mine = useScreen((s) => s.mine);
  const deadline = useScreen((s) => s.deadline);
  const fb = useScreen((s) => s.fb);
  const lastFrame = useScreen((s) => s.lastFrame);
  const now = useNow(mine ? 500 : 30_000);
  const close = () => closeCloudDesktop();

  // Esc closes it, unless you're in control: then the key is the computer's (noVNC takes it on its canvas; ✕ still works)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || useScreen.getState().mine) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // teach mode: what the user does on the screen, mirrored to the computer's gateway (it records the steps)
  const mirror = (i: ViewerInput) => {
    const c = cloudClientIfAny();
    if (!c || c.state !== 'connected') return;
    void c.call('teach.input', i).catch(() => undefined);
  };
  const fraction = (e: { clientX: number; clientY: number }): { x: number; y: number } | null => {
    const r = screenCanvas()?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return null;
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const recording = teach && mine;
  // (capture: noVNC stops the events on its canvas)
  const onPointerDown = (e: React.PointerEvent) => {
    noteInput();
    if (!recording) return;
    const p = fraction(e);
    if (p && (e.button === 0 || e.button === 2)) mirror({ kind: 'click', ...p, button: e.button === 2 ? 'right' : 'left', count: Math.min(3, Math.max(1, e.detail || 1)) });
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    noteInput();
    if (!recording) return;
    const modifiers = [e.metaKey ? 'cmd' : '', e.ctrlKey ? 'ctrl' : '', e.altKey ? 'alt' : '', e.shiftKey ? 'shift' : ''].filter(Boolean);
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) mirror({ kind: 'type', text: e.key });
    else mirror({ kind: 'key', key: e.key.toLowerCase(), modifiers });
  };
  const onWheel = (e: React.WheelEvent) => {
    noteInput();
    if (!recording) return;
    const p = fraction(e);
    if (p) mirror({ kind: 'scroll', ...p, dx: e.deltaX, dy: e.deltaY });
  };

  const live = phase === 'connected';
  const pill = controlPill({ control, mine, canControl: live, deadline, now });
  const onPill = () => {
    const kind = pill.action?.kind;
    if (kind === 'take') takeControl();
    else if (kind === 'keep') keepControl();
    else if (kind === 'give') giveBack();
  };
  const busy = phase === 'idle' || phase === 'linking' || phase === 'connecting' || phase === 'waking';
  const limit = phase === 'failed' ? stopped : null;
  const note = [
    controlNote(pill) ?? (live ? t('cloud.screen.takeControl') : undefined),
    teach
      ? t('cloud.screen.teach')
      : signIn
        ? t('cloud.screen.signIn', { name: signIn })
        : t('cloud.screen.awake', { note: cloudText('watchingKeepsAwake') }),
  ].filter(Boolean).join(' ');

  return (
    <ScreenViewerBody
      onClose={close}
      botId={bot}
      fb={fb}
      // noVNC would refit a frame later on its own: fit it before this paints
      onFit={() => refitScreen()}
      roomProps={{ onPointerMoveCapture: () => noteInput(), onPointerDownCapture: onPointerDown, onKeyDownCapture: onKeyDown, onWheelCapture: onWheel }}
      boxClassName={!live && !lastFrame ? 'bg-white/[0.04]' : undefined}
      surface={<ScreenSurface slot="full" active={open} className="absolute inset-0" />}
      overlay={phase === 'reconnecting' ? (
        <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
          <span className="ab-pill squircle flex items-center gap-2 rounded-control border border-white/10 bg-black/70 px-3 py-1.5 text-note text-white/80 backdrop-blur" role="status">
            <Spinner size={12} /> {t('common.reconnecting')}
          </span>
        </div>
      ) : !live ? (
        <div className={cn('absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-copy text-white/70', lastFrame && 'bg-black/55')} role="status">
          {busy ? <Spinner size={18} /> : null}
          <span className="max-w-[420px]">
            {busy && step && !team ? step
              : phase === 'waking' ? t('cloud.screen.wakingUp')
              : busy ? t('cloud.screen.connecting')
                : phase === 'paused' ? t('cloud.screen.paused')
                  : limit?.text || why || t('cloud.screen.didntOpen')}
          </span>
          {limit?.plans ? <Button size="sm" variant="primary" onClick={() => { close(); ui.openPlans(); }}>{t('billing.choosePlan')}</Button> : null}
          {!busy && (!limit || limit.retry) ? <Button size="sm" variant="secondary" icon={RotateCw} className="bg-white/10 text-white hover:bg-white/15 active:bg-white/20" onClick={retryScreen}>{phase === 'paused' ? t('cloud.panel.keepWatching') : t('cloud.tryAgain')}</Button> : null}
        </div>
      ) : null}
      control={live || phase === 'reconnecting' ? { pill, disabled: !live, onAction: onPill, note } : null}
    />
  );
}
