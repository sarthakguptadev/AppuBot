/**
 * The support chat's page (Chatwoot's chat page in main's view, main's electron/supportChat.ts). It gives the page
 * nothing but the `ReactNativeWebView.postMessage` Chatwoot's widget looks for (with it, the page listens for the
 * `chatwoot-widget:` messages that say who is writing), and passes the page's own `chatwoot-widget:` messages to main:
 * the conversation's token and the team's replies. No Node, no other API.
 */
import { contextBridge, ipcRenderer } from 'electron';

const PREFIX = 'chatwoot-widget:';

function forward(data: unknown): void {
  if (typeof data === 'string' && data.startsWith(PREFIX) && data.length < 200_000) ipcRenderer.send('appubot:supportWidget', data);
}

contextBridge.exposeInMainWorld('ReactNativeWebView', { postMessage: (data: unknown) => forward(data) });
window.addEventListener('message', (e) => { if (e.origin === location.origin) forward(e.data); });
