/**
 * Usage analytics from the window (chat-core `analytics`, the catalog every AppuBot app shares): what the person does
 * here (bots made, onboarding, channels and apps connected, checkouts) and the features they use, once a day each. In
 * the desktop app main sends them (`native().analytics`, this app's own whichever computer is on screen); in the web
 * build its own client does. Only catalog events and properties leave, never message text, names, files or paths.
 */
import type { AnalyticsEvent, AnalyticsFeature, EventProps, ProfileTraits } from '@appubot/chat-core/analytics';
import { native } from './native';
import { t } from './i18n';
import { pushToast } from './store';

/** the events the window sends; the computer counts the rest itself */
export type WindowEvent = Extract<AnalyticsEvent, 'bot_created' | 'onboarding_completed' | 'channel_connected' | 'app_connected' | 'checkout_started'>;

/** one catalog event */
export function track<E extends WindowEvent>(event: E, props?: EventProps<E>): void {
  try { native().analytics?.track(event, props as Record<string, unknown> | undefined); } catch { /* never in the way */ }
}

const usedOn = new Map<AnalyticsFeature, string>();
/** a feature used: `feature_used`, sent once a day */
export function featureUsed(feature: AnalyticsFeature): void {
  const day = new Date().toISOString().slice(0, 10);
  if (usedOn.get(feature) === day) return;
  usedOn.set(feature, day);
  try { native().analytics?.featureUsed(feature); } catch { /* never in the way */ }
}

/** profile traits (the onboarding's "Where did you hear about AppuBot?") */
export function setTraits(traits: ProfileTraits): void {
  try { native().analytics?.traits(traits as Record<string, unknown>); } catch { /* never in the way */ }
}

/** an error the window caught; scrubbed before it leaves */
export function reportError(e: unknown): void {
  const err = e instanceof Error ? e : new Error(typeof e === 'string' ? e : 'Non-error thrown');
  try { native().analytics?.error({ name: err.name, message: err.message, stack: err.stack ?? '' }); } catch { /* never in the way */ }
}

/** the browser's own word that a size settles in the next frame: nothing broke */
export const harmless = (message: string): boolean => /^ResizeObserver loop /.test(message);
/** a link the OS has no app for, refused to someone who only opened it (`native().openExternal`) */
export const noAppForLink = (e: unknown): boolean => e instanceof Error && /'appubot:openExternal': Error: Failed to open/.test(e.message);

/** the window's uncaught errors and rejections, from now on */
export function watchErrors(): () => void {
  const onError = (e: ErrorEvent) => { if (!harmless(e.message)) reportError(e.error ?? e.message); };
  const onRejection = (e: PromiseRejectionEvent) => {
    if (noAppForLink(e.reason)) { pushToast({ id: 'link-no-app', title: t('app.error.linkNoApp'), level: 'error' }); return; }
    reportError(e.reason);
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => { window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onRejection); };
}
