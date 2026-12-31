/**
 * Photon's sign-in for a bot's iMessage, from Settings › Channels. The computer the window shows keeps the PKCE secret
 * and the tokens; where the browser comes back to depends on where that computer is:
 *
 * - this computer: it opens its own browser and its gateway's page finishes it (`messengers.signIn` with no address);
 * - the cloud computer, from the desktop app: the browser comes back to `appubot://imessage/signed-in`, main hands it
 *   here (`onImessageSignedIn`) and it goes to the cloud computer with `messengers.finishSignIn`;
 * - the web app: the browser comes back to the web app's page (`/app/imessage/signed-in`), which hands it to this tab
 *   over a BroadcastChannel and closes.
 */
import { IMESSAGE_SIGNED_IN_LINK, IMESSAGE_SIGNED_IN_PATH, type Messenger } from '@appubot/protocol';
import { cloudGateway, errorMessage, rpc } from '../../lib/gateway';
import { native, ownLink } from '../../lib/native';
import { IS_WEB } from '../../lib/platform';
import { byId, pushToast, setState, upsertBy } from '../../lib/store';
import { t as tr } from '../../lib/i18n';
import { connected, onCloud } from '../apps/cloudApps';

/** the channel the web app's return page posts what came back on */
export const IMESSAGE_CHANNEL = 'appubot-imessage';

type Back = { code?: string; state?: string; error?: string };

const show = (m: Messenger | undefined) => { if (m) setState((s) => ({ messengers: upsertBy(s.messengers, m, byId) })); };

let listening = false;

function listen(finish: (back: Back) => Promise<void>): void {
  if (listening) return;
  listening = true;
  if (IS_WEB) {
    const bc = new BroadcastChannel(IMESSAGE_CHANNEL);
    bc.onmessage = (e: MessageEvent<Back>) => { if (e.data && typeof e.data === 'object') void finish(e.data); };
  } else {
    native().onImessageSignedIn((back) => { void finish(back); });
  }
}

/** what came back goes to the computer that started it */
async function finishOnWeb(back: Back): Promise<void> {
  try {
    const r = await rpc('messengers.finishSignIn', back);
    show(r.messenger);
  } catch (e) {
    pushToast({ title: tr('prefs.channels.imessage.failed'), body: errorMessage(e), level: 'error' });
  }
}

async function finishOnCloud(back: Back): Promise<void> {
  const client = cloudGateway();
  if (!client) return;
  try {
    await connected(client);
    const r = await client.call('messengers.finishSignIn', back);
    if (onCloud()) show(r.messenger);
  } catch (e) {
    pushToast({ title: tr('prefs.channels.imessage.failed'), body: errorMessage(e), level: 'error' });
  }
}

/** Opens Photon's sign-in for channel `id`; the channel's `messenger.updated` says how it went. */
export async function startImessageSignIn(id: string): Promise<void> {
  try {
    if (IS_WEB) {
      listen(finishOnWeb);
      const { url } = await rpc('messengers.signIn', { id, redirectUri: `${location.origin}${(import.meta.env.BASE_URL || '/app/').replace(/\/+$/, '')}${IMESSAGE_SIGNED_IN_PATH}` });
      if (url) await native().openExternal(url);
      return;
    }
    if (onCloud()) {
      listen(finishOnCloud);
      const { url } = await rpc('messengers.signIn', { id, redirectUri: ownLink(IMESSAGE_SIGNED_IN_LINK) });
      if (url) await native().openExternal(url);
      return;
    }
    await rpc('messengers.signIn', { id });
  } catch (e) {
    pushToast({ title: tr('prefs.channels.imessage.failed'), body: errorMessage(e), level: 'error' });
  }
}
