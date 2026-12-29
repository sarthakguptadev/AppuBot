import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
// the app's face, upright and italic (Geist, OFL: latin, latin-ext, cyrillic, vietnamese; other scripts fall back to the system's)
import '@fontsource-variable/geist';
import '@fontsource-variable/geist/wght-italic.css';
import '@fontsource-variable/jetbrains-mono';
import App from './App';
import { TooltipHost } from './components/ui/Tooltip';
import './index.css';
import { markOnce } from './lib/perfMarks';
import { applyLanguage, i18nReady } from './lib/i18n';
import { IS_WEB } from './lib/platform';
import { watchWithin } from './lib/withinMarks';
import { watchMissingParts } from './web/missingPart';
import { endStart } from './web/startScreen';

markOnce('appubot:bundle-evaluated');
// rows and bars that show while a menu inside is open or a control inside has keyboard focus (lib/withinMarks.ts)
watchWithin();

// every bot shape and motion on one page (`?view=avatars`): dev and mock builds only, never the app's own
const AvatarGallery = import.meta.env.DEV || import.meta.env.VITE_APPUBOT_MOCK === '1' ? lazy(() => import('./dev/AvatarGallery')) : null;

// the menu bar's call window only: the main window never loads the call bar
const VoiceBarApp = lazy(() => import('./features/voice/bar/VoiceBarApp').then((m) => ({ default: m.VoiceBarApp })));
// the bar shown while a bot on another computer uses this one (electron/controlBar.ts): `?view=controlbar`
const ControlBarApp = lazy(() => import('./features/desktopControl/ControlBarApp').then((m) => ({ default: m.ControlBarApp })));

// the Dashboard in a window of its own (electron/dashboardWindow.ts): `?view=dashboard`
const DashboardWindowApp = lazy(() => import('./features/dashboard/DashboardWindowApp').then((m) => ({ default: m.DashboardWindowApp })));

// the windows over other apps (features/floating): push to talk, the bots at the top of the screen, the dock
const TalkApp = lazy(() => import('./features/floating/TalkApp').then((m) => ({ default: m.TalkApp })));
const GlanceApp = lazy(() => import('./features/floating/GlanceApp').then((m) => ({ default: m.GlanceApp })));
const DockApp = lazy(() => import('./features/floating/DockApp').then((m) => ({ default: m.DockApp })));
// Hey Appu's drawings over a whole display (electron/drawLayer.ts): `?view=draw&displayId=<id>`
const DrawApp = lazy(() => import('./features/floating/draw/DrawApp').then((m) => ({ default: m.DrawApp })));

// the menu bar's voice call opens this page in a window of its own: `?view=voicebar&bot=<id>`; the windows over
// other apps: `?view=talk`, `?view=glance`, `?view=dock`
const view = new URLSearchParams(window.location.search);
const bar = view.get('view') === 'voicebar' ? view.get('bot') : null;
// a call with one of the account's brain's bots (`&cloud=1`): the page talks to the brain's gateway, not this Mac
const barCloud = view.get('cloud') === '1';
const SIDE_VIEWS = { talk: TalkApp, glance: GlanceApp, dock: DockApp, draw: DrawApp } as const;
const Side = SIDE_VIEWS[view.get('view') as keyof typeof SIDE_VIEWS] ?? null;

const render = () => createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {bar ? <Suspense fallback={null}><VoiceBarApp botId={bar} cloud={barCloud} /></Suspense>
      : view.get('view') === 'controlbar' ? <Suspense fallback={null}><ControlBarApp /></Suspense>
      : view.get('view') === 'dashboard' ? <Suspense fallback={null}><DashboardWindowApp /></Suspense>
      : view.get('view') === 'avatars' && AvatarGallery ? <Suspense fallback={null}><AvatarGallery /></Suspense>
      : Side ? <Suspense fallback={null}><Side /></Suspense> : <App />}
    {/* every window's tooltips, and no system ones: the call bar's and the computer-use bar's too */}
    <TooltipHost />
  </React.StrictMode>,
);
// a language other than English: its strings (a chunk of their own) first, so the window never starts in English
const start = () => { applyLanguage(); if (IS_WEB) watchMissingParts(); if (view.has('view')) endStart(); render(); };
const ready = i18nReady();
if (ready) void ready.then(start); else start();
