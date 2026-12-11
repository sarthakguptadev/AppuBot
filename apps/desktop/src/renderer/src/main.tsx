import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
// the app's face, upright and italic (Geist, OFL: latin, latin-ext, cyrillic, vietnamese; other scripts fall back to the system's)
import '@fontsource-variable/geist';
import '@fontsource-variable/geist/wght-italic.css';
import '@fontsource-variable/jetbrains-mono';
import App from './App';
import './index.css';
import { markOnce } from './lib/perfMarks';
import { applyLanguage, i18nReady } from './lib/i18n';

markOnce('appubot:bundle-evaluated');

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

// the menu bar's voice call opens this page in a window of its own: `?view=voicebar&bot=<id>`; the windows over
// other apps: `?view=talk`, `?view=glance`, `?view=dock`
const view = new URLSearchParams(window.location.search);
const bar = view.get('view') === 'voicebar' ? view.get('bot') : null;
const SIDE_VIEWS = { talk: TalkApp, glance: GlanceApp, dock: DockApp } as const;
const Side = SIDE_VIEWS[view.get('view') as keyof typeof SIDE_VIEWS] ?? null;

const render = () => createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {bar ? <Suspense fallback={null}><VoiceBarApp botId={bar} /></Suspense>
      : view.get('view') === 'controlbar' ? <Suspense fallback={null}><ControlBarApp /></Suspense>
      : view.get('view') === 'dashboard' ? <Suspense fallback={null}><DashboardWindowApp /></Suspense>
      : view.get('view') === 'avatars' && AvatarGallery ? <Suspense fallback={null}><AvatarGallery /></Suspense>
      : Side ? <Suspense fallback={null}><Side /></Suspense> : <App />}
  </React.StrictMode>,
);
// a language other than English: its strings (a chunk of their own) first, so the window never starts in English
const start = () => { applyLanguage(); render(); };
const ready = i18nReady();
if (ready) void ready.then(start); else start();
