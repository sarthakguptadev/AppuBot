// A message of yours the bot hasn't read: one still waiting behind the job in hand can be taken back (Unsend) or taken
// back into the composer (Edit); one a Stop dropped, or taken back, can be sent again.
import { UNSEND_FEATURE, type Message } from '@appubot/protocol';
import { call, sendMessage } from '../../lib/actions';
import { errorMessage, serverHas } from '../../lib/gateway';
import { getState, pushToast } from '../../lib/store';
import { t } from '../../lib/i18n';
import { fileBytes } from '../cloud/remoteFiles';
import { readImage } from './attachments';
import { EDIT_SEND_EVENT, type EditSendRequest } from './editSend';
import { resendOf } from './resend';

/** the computer on screen takes one waiting message back (a computer from before would stop everything instead) */
export const canUnsend = (): boolean => serverHas(UNSEND_FEATURE);

/** Take a waiting message back: true once the computer did (false: it was read meanwhile, or refused). */
export async function unsendWaiting(msg: Pick<Message, 'id' | 'threadId'>): Promise<boolean> {
  const res = await call('chat.cancel', { threadId: msg.threadId, messageId: msg.id }, { errorTitle: t('chat.send.unsendFailed') });
  return !!res?.removed;
}

/** What a message carried that can go back into the composer: its words and pictures (files it carried stay with it). */
export function editable(msg: Pick<Message, 'parts'>): boolean {
  return !msg.parts.some((p) => p.type === 'file' || p.type === 'voice' || (p.type === 'image' && !p.data && !p.url));
}

/** its pictures as the composer holds them; one the computer keeps as a file (`/files/<id>`) is read back from it */
async function picturesOf(msg: Pick<Message, 'parts'>): Promise<EditSendRequest['images']> {
  const out: EditSendRequest['images'] = [];
  for (const p of msg.parts) {
    if (p.type !== 'image') continue;
    if (p.data) { out.push({ mimeType: p.mimeType, data: p.data }); continue; }
    const { mimeType, data } = await readImage(new Blob([new Uint8Array(await fileBytes({ url: p.url!, name: 'picture' }))], { type: p.mimeType }));
    out.push({ mimeType, data });
  }
  return out;
}

/** Edit: taken back, its words and pictures go into the chat's composer. */
export async function editWaiting(msg: Message): Promise<void> {
  const again = resendOf(msg);
  if (!again) return;
  // read first: a picture that can't be read leaves the message where it is
  const images = await picturesOf(msg).catch((e: unknown) => { pushToast({ level: 'error', title: t('chat.media.unavailable'), body: errorMessage(e) }); return null; });
  if (!images || !(await unsendWaiting(msg))) return;
  const detail: EditSendRequest = { threadId: msg.threadId, text: again.text, images, files: [] };
  window.dispatchEvent(new CustomEvent(EDIT_SEND_EVENT, { detail }));
}

/** Send again: the same message, as a new one at the end of the chat. */
export async function sendAgain(msg: Message): Promise<boolean> {
  const again = resendOf(msg);
  const botId = getState().threads.find((x) => x.id === msg.threadId)?.botId;
  if (!again || !botId) return false;
  return sendMessage(botId, msg.threadId, again.text, again.images, { attachments: again.attachments, asMessage: true });
}
