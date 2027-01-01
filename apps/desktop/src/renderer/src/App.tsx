import { lazy, Suspense, useEffect, useRef } from 'react';
import { watchAuto } from './features/bring/auto';
import { watchBring } from './features/bring/bring';
import { MotionConfig } from 'motion/react';
import { ConnectionOverlay, Splash } from './components/layout/Connection';
import { StartDone } from './components/layout/StartScreen';
import { UpdateRequired } from './components/layout/UpdateRequired';
import { MainLayout } from './components/layout/MainLayout';
import { ModalHost } from './components/layout/ModalHost';
import { ContextMenuHost } from './components/ui/ContextMenu';
import { useGatewayBoot } from './lib/boot';
import { useThemeSync } from './lib/theme';
import { watchThisMac } from './lib/thisMac';
import { watchWindowChrome } from './lib/windowChrome';
import { watchAway } from './lib/away';
import { useQuitPrompt } from './lib/quit';
import { useAppearance } from './lib/appearance';
import { useI18n } from './lib/i18n';
import { getState, isSideView, isVoiceBarView, ui, useStore, type SettingsSection } from './lib/store';
import { openBot } from './lib/actions';
import { rpc } from './lib/gateway';
import { native } from './lib/native';
import { watchPresses } from './lib/said';
import { reopenLastComputer, useCloudLink, whenPlaced } from './features/cloud/cloudClient';
import { startingInCloud } from './features/onboarding/cloudStart';
import { openSettingsHere } from './features/cloud/allComputers';
import { openOnComputer } from './features/cloud/openOn';
import { draftTo } from './features/chat/draftTo';
import { openGroupChat } from './features/groups/groups';
import { watchAttention } from './features/cloud/attention';
import { watchAddedComputer } from './features/cloud/addedComputer';
import { endVoice } from './features/voice/useVoiceConversation';
import { openWorkflow } from './features/workflows/openWorkflow';
import { openMarketApps, openMarketItem } from './features/marketplace/marketplaceStore';
import { followHeld, followWhenReady } from './lib/heldLink';
import { watchAnalytics } from './lib/analyticsWatch';
import { signInGated, useSignInGate } from './features/cloud/signInFirst';
import { useFirstRun } from './features/onboarding/useFirstRun';

// first-run setup only: its code loads when it is shown (the splash stays up meanwhile)
const Onboarding = lazy(() => import('./features/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })));
// the first run where the account's bots live in the cloud itself (features/onboarding/firstRunFlow.ts)
const FirstRun = lazy(() => import('./features/onboarding/FirstRun').then((m) => ({ default: m.FirstRun })));
// the sign-in before anything else, only while the backend asks for it (features/cloud/signInFirst.ts)
const SignInGate = lazy(() => import('./features/cloud/SignInGate').then((m) => ({ default: m.SignInGate })));

watchPresses();

export default function App() {
  const { error } = useGatewayBoot();
  useThemeSync();
  useAppearance(); // after the theme hook: its data-glass default is set first
  useI18n();
  useQuitPrompt();
  // a call opened from the menu bar ends voice mode here (one conversation at a time)
  useEffect(() => native().onEndVoice(() => { if (getState().voiceMode) endVoice(); }), []);
  // the menu bar menu's Settings… and bot items open their place here
  useEffect(() => native().onNavigate(({ to, id, computer, groupId, step, draft }) => {
    // a clicked notification: its chat, on the computer it is on (which comes on screen first)
    if (to === 'chat') { void openOnComputer(computer ?? 'local', { threadId: id, groupId }); return; }
    // mid-setup there are no Settings to open: the browser coming back from a sign-in or a checkout is followed by
    // setup's own screen (and Settings left open behind it would be the first thing seen after)
    // (nor while the sign-in screen is up: what was asked for opens once it is done)
    const ready = () => !signInGated() && (getState().settings?.onboarded || useCloudLink.getState().computer === 'cloud');
    if (to === 'settings') { if (ready() && !(id === 'cloud' && startingInCloud())) openSettingsHere((id as SettingsSection | 'cloud' | undefined) ?? 'general'); }
    // a workflow, an app or a Marketplace item asked for mid-setup opens once setup is done
    else if (to === 'workflow') { if (id) followWhenReady(ready, () => openWorkflow(id, step)); }
    // Open in AppuBot on an app's page at appu.bot: the Marketplace's Apps with that app open, adding it (a link that
    // launched the app waits until the window is on its computer)
    else if (to === 'apps') whenPlaced(() => followWhenReady(ready, () => openMarketApps({ slug: id || undefined, add: true })));
    // Add on a bot's or a skill's page at appu.bot: the Marketplace with it open, added only by its Add
    else if (to === 'marketplace') whenPlaced(() => { if (id) followWhenReady(ready, () => openMarketItem(id)); });
    else if (to === 'newBot') ui.openModal({ kind: 'new-bot' });
    // a room opened from the bots at the top of the screen, on the thread its ask came from
    else if (to === 'group') { if (groupId) { ui.selectGroup(groupId); if (id) void openGroupChat(groupId, id); } }
    // from the Dashboard's own window: the bot is this computer's, whichever is on screen
    else if (id && computer) void openOnComputer(computer, { botId: id }).then(() => { if (draft && getState().selectedBotId === id) draftTo(id, draft); });
    else if (id) openBot(id);
  }), []);
  const hydrated = useStore((s) => s.hydrated);
  const onboarded = useStore((s) => s.settings?.onboarded ?? false);
  // first-run setup is this computer's (its agents, its permissions, a phone for it): a cloud computer on screen is
  // ready as it comes, so the app shows for it, and it is told it is set up, which makes its first bot say hello
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  const cloudReady = useCloudLink((s) => s.computer === 'cloud' && s.ready);
  const cloudKey = useCloudLink((s) => (s.computer === 'cloud' ? `cloud:${s.team ?? ''}` : ''));
  // a launch on its way to a cloud computer shows the splash until it is there, never this computer's bots first
  const placing = useCloudLink((s) => s.placing);
  // while the backend asks everyone to sign in first and nobody is: the sign-in screen, before setup or the app
  const gate = useSignInGate(hydrated, onboarded);
  const setup = hydrated && !placing && gate !== 'wait' && !onboarded && !onCloud;
  const first = useFirstRun(setup);
  const told = useRef(new Set<string>());
  useEffect(() => {
    if (!cloudReady || onboarded || told.current.has(cloudKey)) return;
    told.current.add(cloudKey);
    // quietly: a device that may not change settings (a limited one) just leaves it for another
    void rpc('settings.update', { onboarded: true }).catch(() => undefined);
  }, [cloudReady, onboarded, cloudKey]);
  // this Mac's own settings and system info (the app's update, colour scheme, notifications), whichever computer is on screen
  useEffect(() => (hydrated ? watchThisMac() : undefined), [hydrated]);
  useEffect(() => (isSideView() ? undefined : watchAnalytics()), []);
  useEffect(() => (isSideView() ? undefined : watchWindowChrome()), []);
  useEffect(() => (isSideView() ? undefined : watchAway()), []);
  // a computer off screen with a bot waiting for the person: the rail marks it (from this Mac's first hello on)
  useEffect(() => {
    if (!hydrated || isSideView()) return undefined;
    const off = [watchBring(), watchAuto()];
    return () => { for (const f of off) f(); };
  }, [hydrated]);
  useEffect(() => (hydrated && !isSideView() ? watchAttention() : undefined), [hydrated]);
  useEffect(() => (hydrated && !isSideView() ? watchAddedComputer() : undefined), [hydrated]);
  // typing or clicking here tells main the app is in use, so a downloaded update doesn't restart it under someone
  // working on an AppuBot computer (this Mac's gateway only hears of work done on this Mac); at most every 20 s
  useEffect(() => {
    const used = native().usedApp;
    if (!used) return undefined;
    let last = 0;
    const note = () => { const now = Date.now(); if (now - last > 20_000) { last = now; used(); } };
    window.addEventListener('keydown', note, true);
    window.addEventListener('pointerdown', note, true);
    return () => { window.removeEventListener('keydown', note, true); window.removeEventListener('pointerdown', note, true); };
  }, []);
  // setup done (or a cloud computer on screen): a link held meanwhile is followed now
  useEffect(() => { if (hydrated && gate === 'open' && (onboarded || onCloud)) followHeld(); }, [hydrated, gate, onboarded, onCloud]);
  // the computer used last comes back on screen at launch (the cloud computer, for someone who works there)
  useEffect(() => { if (hydrated && !isVoiceBarView()) void reopenLastComputer(); }, [hydrated]);

  return (
    <MotionConfig reducedMotion="user">
      {!hydrated || placing || gate === 'wait' ? <Splash error={error} />
        : first.on ? null
        : gate === 'sign-in' ? <Suspense fallback={<Splash error={error} />}><SignInGate /><StartDone alone /></Suspense>
          : onboarded || onCloud ? <MainLayout /> : <Suspense fallback={<Splash error={error} />}><Onboarding onBegun={first.keepSetup} /><StartDone alone /></Suspense>}
      {/* over the app it opens until that is there */}
      {first.up ? <Suspense fallback={first.on ? <Splash error={error} /> : null}><FirstRun leaving={!first.on} onGone={first.gone} onSetup={first.toSetup} /></Suspense> : null}
      {hydrated && gate === 'open' ? <ModalHost /> : null}
      {/* a stopped version: over everything but the connection screen */}
      {hydrated ? <UpdateRequired /> : null}
      <ContextMenuHost />
      <ConnectionOverlay />
    </MotionConfig>
  );
}
