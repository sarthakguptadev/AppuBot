/**
 * A page a bot made (`show_page`), on the web: as the bot wrote it, kept in this browser (lib/webKeep.ts) and drawn from
 * there at once, whether the cloud answers or not. One not kept yet is read while the cloud is connected; a kept one is
 * read again behind it when its last check is older than `RECHECK_MS`, once a visit, and changed only if it did.
 *
 * It is drawn in an empty document of the backend's (`/pages/frame`: the page's own policy, the app's look, nothing of
 * anyone's), which takes the page by postMessage: a document this window made itself would be under the window's policy,
 * where no page's script runs. A backend without it answers 404, and pages load from their own address as before.
 */
import { create } from 'zustand';
import { cloudGateway } from '../../lib/gateway';
import { webKeep } from '../../lib/webKeep';
import { cloudFileBlob } from './cloudClient';
import { RECHECK_MS } from './remotePages';

/** the backend has no `/pages/frame` */
export const useNoPageFrame = create<{ missing: boolean }>()(() => ({ missing: false }));

const checked = new Set<string>();
const flights = new Map<string, Promise<string>>();

async function bring(computer: string, file: { id: string; name: string }): Promise<string> {
  const key = `${computer}:${file.id}`;
  const going = flights.get(key);
  if (going) return going;
  const client = cloudGateway();
  if (!client) throw new Error('not connected');
  checked.add(key);
  const flight = cloudFileBlob(client, file).then((b) => b.text()).then((html) => {
    void webKeep()?.save(computer, file.id, { data: html, type: 'text/html', checkedAt: Date.now() });
    return html;
  }).finally(() => flights.delete(key));
  flights.set(key, flight);
  return flight;
}

/** The page's HTML; null when it isn't kept and `fetch` is false (the cloud isn't connected). `onChanged`: a newer one came. */
export async function webPage(computer: string, file: { id: string; name: string }, o: { fetch: boolean; onChanged: (html: string) => void }): Promise<string | null> {
  const kept = await webKeep()?.read(computer, file.id);
  if (typeof kept?.data !== 'string') return o.fetch ? bring(computer, file) : null;
  const was = kept.data;
  if (o.fetch && !checked.has(`${computer}:${file.id}`) && Date.now() - kept.checkedAt > RECHECK_MS) {
    bring(computer, file).then((html) => { if (html !== was) o.onChanged(html); }, () => undefined);
  }
  return was;
}

/** a short name for what a page says, so a changed one is another page to its frame */
function mark(html: string): string {
  let h = 5381;
  for (let i = 0; i < html.length; i++) h = ((h * 33) ^ html.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** The frame's address for a page: the same document for all, told apart after the `#` (never sent). */
export const webPageSrc = (id: string, html: string, dark: boolean): string => `${webKeep()?.frameUrl(dark) ?? ''}#${id}.${mark(html)}`;

/** A page's address for its still preview (a tile in the Files tab). */
export const stillSrc = (src: string): string => src.replace(/(?=#|$)/, '&still=1');

/** the document's asking may be heard only after its `load` (Safari) */
export const ASK_WAIT_MS = 1500;

/** Gives a frame its page once its document asks; one that loads without asking is a backend with no `/pages/frame`. */
export function fillFrame(frame: HTMLIFrameElement, page: { id: string; html: string }): () => void {
  let late: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => { clearTimeout(late); window.removeEventListener('message', onAsk); frame.removeEventListener('load', onLoad); };
  const onAsk = (e: MessageEvent): void => {
    // gone before it was ever drawn (scrolled by, another chat)
    if (!frame.isConnected) { stop(); return; }
    if (e.source !== frame.contentWindow || (e.data as { appubotFrame?: unknown } | null)?.appubotFrame !== 'ready') return;
    stop();
    // its origin is opaque (sandboxed), so there is none to name
    frame.contentWindow?.postMessage({ appubotPage: page.id, html: page.html }, '*');
  };
  const onLoad = (): void => { late ??= setTimeout(() => { stop(); if (frame.isConnected) useNoPageFrame.setState({ missing: true }); }, ASK_WAIT_MS); };
  window.addEventListener('message', onAsk);
  frame.addEventListener('load', onLoad);
  return stop;
}
