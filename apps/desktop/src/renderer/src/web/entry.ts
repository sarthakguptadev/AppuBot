// The web build's start (appu.bot/app, vite.web.config.ts): the browser's stand-in for the preload bridge goes in
// before anything reads it, then the same window as the desktop app's.
import { createWebNative } from './webNative';

// Safari has no idle callbacks (the window uses them for work that can wait, after the first paint): a short timer
// stands in
if (typeof window.requestIdleCallback !== 'function') {
  window.requestIdleCallback = (cb, opts) => {
    const start = Date.now();
    return window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => Math.max(0, 50 - (Date.now() - start)) }), Math.min(opts?.timeout ?? 300, 300));
  };
  window.cancelIdleCallback = (id) => window.clearTimeout(id);
}

window.appubot = createWebNative(import.meta.env.VITE_APPUBOT_VERSION ?? '0.0.0');
void import('../main').then(() => import('./openApp')).then((m) => { m.openAppFromAddress(); m.openMarketFromAddress(); });
