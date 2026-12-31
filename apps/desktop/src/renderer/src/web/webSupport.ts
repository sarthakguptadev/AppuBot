/**
 * The support chat in a browser: Chatwoot's chat page (protocol `chatwootChatUrl`) in a frame of its own site laid over
 * the panel's (features/support/SupportWidget.tsx), as the desktop app lays its own view there
 * (main/electron/supportChat.ts), with the same calls and events. Its script never runs in this page: the two only
 * pass `chatwoot-widget:` messages, heard from that frame and that site alone. The page's security policy names the
 * chat page's address and no more of that site (the backend's `WEB_APP_CSP`). Kept loaded while the panel is closed,
 * so the replies that come meanwhile are counted.
 *
 * The page answers `loaded` once it listens; until then nothing is shown over the panel's spinner, and after
 * LOAD_MS the panel says it didn't load (Try again loads it afresh). The conversation's token is kept in this browser
 * for each account, so the next visit goes on with it and another account on the same browser doesn't.
 */
import {
  CHATWOOT, chatwootChatUrl, chatwootMessage, chatwootSetup, chatwootToken, isChatwootReply, readChatwootMessage, signedSupportUser,
  type SupportUser,
} from '@appubot/protocol';
import type { AppuBotDesktopApi } from '../../../preload/api';
import { t } from '../lib/i18n';
import { supportIdentity } from './webCore';

type Panel = Parameters<AppuBotDesktopApi['supportPanel']>[0];

const SITE = new URL(CHATWOOT.baseUrl).origin;
const LOAD_MS = 20_000;
const tokenKey = (user: SupportUser): string => `appubot:web:support:${user.id ?? ''}`;

/** What the panel hears back (`onSupportToggle`, `onSupportUnread`, `onSupportFailed`). */
export interface SupportTold { close: () => void; unread: (count: number) => void; failed: (failed: boolean) => void }

/** The chat, not loaded until it is first opened: answers `supportPanel`. */
export function webSupport(app: { version: string; platform: string }, tell: SupportTold): (s: Panel) => void {
  let frame: HTMLIFrameElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ready = false;
  let broken = false;
  let open = false;
  let count = 0;
  let user: SupportUser = {};
  let plan: string | undefined;

  const dark = (): boolean => document.documentElement.classList.contains('dark');
  const post = (...messages: string[]): void => { for (const m of messages) frame?.contentWindow?.postMessage(m, SITE); };
  const drop = (): void => { clearTimeout(timer); frame?.remove(); frame = null; ready = false; };
  const show = (): void => {
    if (!frame) return;
    const on = open && ready;
    frame.style.visibility = on ? 'visible' : 'hidden';
    frame.style.pointerEvents = on ? 'auto' : 'none';
  };

  const tellWho = async (): Promise<void> => {
    const of = frame;
    const who = user.id ? signedSupportUser(user, await supportIdentity()) : user;
    if (frame !== of || !ready) return;
    post(...chatwootSetup(who, { app: 'web', app_version: app.version, platform: app.platform, ...(plan ? { plan } : {}) }));
  };

  const load = (): void => {
    drop();
    let conversation: string | undefined;
    try { conversation = localStorage.getItem(tokenKey(user)) ?? undefined; } catch { /* storage off: a new conversation each visit */ }
    const f = document.createElement('iframe');
    f.setAttribute('aria-label', t('support.chatAria'));
    f.src = chatwootChatUrl({ conversation });
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads');
    f.style.cssText = 'position:fixed;border:0;z-index:56;visibility:hidden;pointer-events:none;color-scheme:normal';
    frame = f;
    document.body.append(f);
    timer = setTimeout(() => { drop(); broken = true; tell.failed(true); }, LOAD_MS);
  };

  window.addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow || e.origin !== SITE) return;
    const m = readChatwootMessage(e.data);
    if (!m) return;
    const token = chatwootToken(m);
    if (token) { try { localStorage.setItem(tokenKey(user), token); } catch { /* storage off */ } }
    if (m.event === 'loaded') {
      clearTimeout(timer);
      ready = true;
      post(
        chatwootMessage('config-set', { locale: 'en', position: 'left', hideMessageBubble: true, showPopoutButton: false, widgetStyle: 'standard', darkMode: dark() ? 'dark' : 'light' }),
        chatwootMessage('set-color-scheme', { darkMode: dark() ? 'dark' : 'light' }),
        // its own ✕: Escape pressed in the frame never reaches this page
        chatwootMessage('toggle-close-button', { isMobile: true }),
      );
      if (open) post(chatwootMessage('toggle-open', { isOpen: true }));
      void tellWho();
      show();
    } else if (m.event === 'closeWindow' || m.event === 'toggleBubble') {
      tell.close();
    } else if (isChatwootReply(m) && !open) {
      tell.unread(++count);
    }
  });
  new MutationObserver(() => { if (ready) post(chatwootMessage('set-color-scheme', { darkMode: dark() ? 'dark' : 'light' })); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  return (s) => {
    const was = open;
    open = s.open;
    if (!open) {
      if (was && ready) post(chatwootMessage('toggle-open', { isOpen: false }));
      show();
      return;
    }
    const before = user.id;
    if (s.user) user = s.user;
    if (s.plan !== undefined) plan = s.plan || undefined;
    if (!frame || broken || user.id !== before) {
      broken = false;
      tell.failed(false);
      load();
    } else if (!was && ready) post(chatwootMessage('toggle-open', { isOpen: true }));
    if (frame && s.bounds) {
      const b = s.bounds;
      Object.assign(frame.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.width}px`, height: `${b.height}px`, borderRadius: `${s.radius ?? 0}px` });
    }
    show();
    if (count) { count = 0; tell.unread(count); }
  };
}
