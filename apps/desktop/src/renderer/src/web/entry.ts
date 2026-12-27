// The web build's start (appu.bot/app, vite.web.config.ts): the browser's stand-in for the preload bridge goes in
// before anything reads it, then the same window as the desktop app's.
import { readAhead } from './kept';
import { claimStorage } from './ownStorage';
import { createWebNative, kvSet } from './webNative';

// Safari has no idle callbacks (the window uses them for work that can wait, after the first paint): a short timer
// stands in
if (typeof window.requestIdleCallback !== 'function') {
  window.requestIdleCallback = (cb, opts) => {
    const start = Date.now();
    return window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => Math.max(0, 50 - (Date.now() - start)) }), Math.min(opts?.timeout ?? 300, 300));
  };
  window.cancelIdleCallback = (id) => window.clearTimeout(id);
}

// what the person before this one left goes before anything reads it, their own picture behind the chat too
if (claimStorage()) void kvSet('chatPicture', undefined).catch(() => undefined);
window.appubot = createWebNative(import.meta.env.VITE_APPUBOT_VERSION ?? '0.0.0');
// what this browser keeps is read while the app's code loads
readAhead();
void import('../main').then(() => import('./openApp')).then((m) => { m.openAppFromAddress(); m.openMarketFromAddress(); });
