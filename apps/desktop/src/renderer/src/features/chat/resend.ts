// A message of yours sent once more (a failed reply's Try again, Send again under one the bot never read): its words,
// its pictures and the files it carried, as it went the first time.
import type { Message } from '@appubot/protocol';
import type { Attached } from '../../lib/actions';

/** a picture kept on the computer: `/files/<id>` */
const FILE_URL = /^\/files\/([^/?#]+)/;

export interface Resend { text: string; images: { mimeType: string; data: string }[]; attachments: Attached[] }

/** What `msg` carried, ready for `sendMessage`; null when there is nothing in it to send. */
export function resendOf(msg: Pick<Message, 'parts'>): Resend | null {
  const words = msg.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
  // a spoken message: what was heard
  const heard = msg.parts.flatMap((p) => (p.type === 'voice' && p.transcript ? [p.transcript] : [])).join('\n').trim();
  const images: Resend['images'] = [];
  const attachments: Attached[] = [];
  for (const p of msg.parts) {
    if (p.type === 'image') {
      if (p.data) images.push({ mimeType: p.mimeType, data: p.data });
      else {
        const id = p.url ? FILE_URL.exec(p.url)?.[1] : undefined;
        if (id) attachments.push({ id, name: id, mimeType: p.mimeType, size: 0 });
      }
    } else if (p.type === 'file' && p.file.id) attachments.push({ id: p.file.id, name: p.file.name, mimeType: p.file.mimeType, size: p.file.size });
  }
  const text = words || heard;
  return text || images.length || attachments.length ? { text, images, attachments } : null;
}
