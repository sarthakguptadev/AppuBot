// The web build's start (appu.bot/app, vite.web.config.ts): the browser's stand-in for the preload bridge goes in
// before anything reads it, then the same window as the desktop app's.
import { createWebNative } from './webNative';

window.appubot = createWebNative(import.meta.env.VITE_APPUBOT_VERSION ?? '0.0.0');
void import('../main').then(() => import('./openApp')).then((m) => m.openAppFromAddress());
