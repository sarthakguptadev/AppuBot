import { lazy, Suspense, useEffect, useRef } from 'react';
import { MotionConfig } from 'motion/react';
import { ConnectionOverlay, Splash } from './components/layout/Connection';
import { UpdateRequired } from './components/layout/UpdateRequired';
import { MainLayout } from './components/layout/MainLayout';
import { ModalHost } from './components/layout/ModalHost';
import { Toaster } from './features/notifications/Toaster';
import { TooltipHost } from './components/ui/Tooltip';
import { ContextMenuHost } from './components/ui/ContextMenu';
import { useGatewayBoot } from './lib/boot';
import { useThemeSync } from './lib/theme';
import { watchThisMac } from './lib/thisMac';
import { useQuitPrompt } from './lib/quit';
import { useAppearance } from './lib/appearance';
import { t, useI18n } from './lib/i18n';
import { getState, isSideView, isVoiceBarView, ui, useStore, type SettingsSection } from './lib/store';
import { openBot } from './lib/actions';
import { rpc } from './lib/gateway';
import { native } from './lib/native';
import { reopenLastComputer, useCloudLink, whenPlaced } from './features/cloud/cloudClient';
import { openOnComputer } from './features/cloud/openOn';
import { watchAttention } from './features/cloud/attention';
import { watchAddedComputer } from './features/cloud/addedComputer';
import { endVoice } from './features/voice/useVoiceConversation';
import { openWorkflow } from './features/workflows/madeToast';
import { useBotFilePreview } from './features/bots/botFileActions';

// first-run setup only: its code loads when it is shown (the splash stays up meanwhile)
const Onboarding = lazy(() => import('./features/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })));

export default function App() {
  const { error } = useGatewayBoot();
  useThemeSync();
  useAppearance(); // after the theme hook: its data-glass default is set first
  useI18n();
  useQuitPrompt();
  // a call opened from the menu bar ends voice mode here (one conversation at a time)
  useEffect(() => native().onEndVoice(() => { if (getState().voiceMode) endVoice(); }), []);
  // the menu bar menu's Settings… and bot items open their place here
  useEffect(() => native().onNavigate(({ to, id, computer, groupId }) => {
    // a clicked notification: its chat, on the computer it is on (which comes on screen first)
    if (to === 'chat') { void openOnComputer(computer ?? 'local', { threadId: id, groupId }); return; }
    // mid-setup there are no Settings to open: the browser coming back from a sign-in or a checkout is followed by
    // setup's own screen (and Settings left open behind it would be the first thing seen after)
    const ready = () => getState().settings?.onboarded || useCloudLink.getState().computer === 'cloud';
    if (to === 'settings') { if (ready()) ui.openSettings((id as SettingsSection | 'cloud' | undefined) ?? 'general'); }
    else if (to === 'workflow') { if (id && ready()) openWorkflow(id); }
    // Open in AppuBot on an app's page at appu.bot: Connect apps on that app, adding it (a link that launched the app
    // waits until the window is on its computer: getting there closes the dialog)
    else if (to === 'apps') whenPlaced(() => { if (ready()) ui.openApps('browse', id, true); });
    else if (to === 'newBot') ui.openModal({ kind: 'new-bot' });
    else if (id) openBot(id);
  }), []);
  // Add to AppuBot on a directory page (`appubot://directory/add`): New bot on that bot's preview, its file as main
  // fetched and checked it; nothing is added before Add
  useEffect(() => native().onBotFile?.(({ slug, file, failed }) => {
    const shown = useBotFilePreview.getState().preview;
    // a later answer for a preview the person already left changes nothing
    if ((file || failed) && shown?.slug !== slug) return;
    useBotFilePreview.setState({ preview: file ? { slug, file } : failed ? { slug, error: t('bots.import.fetchFailed') } : { slug, loading: true } });
    if (getState().modal?.kind !== 'new-bot') ui.openModal({ kind: 'new-bot' });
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
  const told = useRef(new Set<string>());
  useEffect(() => {
    if (!cloudReady || onboarded || told.current.has(cloudKey)) return;
    told.current.add(cloudKey);
    // quietly: a device that may not change settings (a limited one) just leaves it for another
    void rpc('settings.update', { onboarded: true }).catch(() => undefined);
  }, [cloudReady, onboarded, cloudKey]);
  // this Mac's own settings and system info (the app's update, colour scheme, notifications), whichever computer is on screen
  useEffect(() => (hydrated ? watchThisMac() : undefined), [hydrated]);
  // a computer off screen with a bot waiting for the person: the rail marks it (from this Mac's first hello on)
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
  // the computer used last comes back on screen at launch (the cloud computer, for someone who works there)
  useEffect(() => { if (hydrated && !isVoiceBarView()) void reopenLastComputer(); }, [hydrated]);

  return (
    <MotionConfig reducedMotion="user">
      {!hydrated || placing ? <Splash error={error} /> : onboarded || onCloud ? <MainLayout /> : <Suspense fallback={<Splash error={error} />}><Onboarding /></Suspense>}
      {hydrated ? <ModalHost /> : null}
      {/* a stopped version: over everything but the connection screen */}
      {hydrated ? <UpdateRequired /> : null}
      <Toaster />
      <TooltipHost />
      <ContextMenuHost />
      <ConnectionOverlay />
    </MotionConfig>
  );
}
