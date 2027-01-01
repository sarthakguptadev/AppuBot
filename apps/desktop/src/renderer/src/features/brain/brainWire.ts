/**
 * The account's brain as the window's cloud computer, over the computer's own protocol: where the brain answers it
 * (`CloudAccountView.brainWire`, the backend's gateway at `/v1/brain/gw`), the cloud slot is an ordinary
 * `GatewayClient` (cloudClient.ts `takeClient`), so every screen that works on a computer works on the brain, and
 * what the brain has no part in yet answers `unknown_method` as an older computer does.
 *
 * The socket is plain TLS to the backend, opened with a short-lived ticket (client `brainSocket.ts`). On the desktop
 * the Mac's core holds the session, so the ticket and the gateway's files come through main (`native().brainWire`);
 * in the web app (appu.bot/app) the gateway is on the page's own origin and the session cookie stands in. Files come
 * back as blobs either way, as a cloud computer's do. A shared plan's or a team's brain is reached the same way, named
 * by its account id: the backend lets the person in as themselves.
 *
 * Until it is on, nothing here runs: the brain's own frames (`brainGateway.ts`, `brainStore.ts`) carry the cloud's
 * chats as before.
 */
import { GatewayClient, TicketRefused, brainGatewayBase, brainGatewaySocketUrl, brainPathFor, filePace, refusedResponse, ticketSocket, type WebSocketLike } from '@appubot/client';
import type { DeviceBrowser, DeviceIdentity, FileAttachment, MethodParams } from '@appubot/protocol';
import { onBrain } from '@appubot/chat-core';
import { CLIENT_FEATURES, GatewayError, type GatewayLike } from '../../lib/gateway';
import { native } from '../../lib/native';
import { macName } from '../../lib/macName';
import { IS_WEB } from '../../lib/platform';
import { useCloud } from '../cloud/cloudAccount';
import { packFile, packPicture, packedName } from '../cloud/pictures';

/** the backend's word for a ticket it won't give: the person has to act (sign in, choose a plan), so no retry */
const REFUSALS = new Set(['unauthorized', 'signed_out', 'brain_off', 'free_ended', 'forbidden']);

/** The account's brain answers as a gateway, or is paused by its plan: the cloud slot is it (as the Mac or the tab last read the account). */
export const brainWireOn = (): boolean => onBrain(useCloud.getState().view);
export function useBrainWireOn(): boolean { return useCloud((s) => onBrain(s.view)); }

/** How the window reaches the gateway's ticket and files. */
export interface BrainWireTransport {
  /** the backend's address the gateway sits under */
  base: string;
  /** the socket's whole address with a fresh ticket; `TicketRefused` when the backend said no */
  socketUrl(): Promise<string>;
  /** opens that address (default: the platform's WebSocket) */
  open?: (url: string) => WebSocketLike;
  /** the id this window goes by there, once known */
  deviceId(): string;
  /** what this window is called there, and the browser it is in (the desktop's: this computer's name) */
  describe?(): { name: string; browser?: DeviceBrowser };
  /** one of the gateway's own paths (`/files/<id>`, `/pages/<id>`, `/api/files`) with the session, in its turn (`filePace`) */
  fetch: typeof fetch;
}

/** a fetch that waits its turn among the cloud's files */
const inTurn = (ask: typeof fetch): typeof fetch => (input, init) => filePace.run(() => ask(input, init), refusedResponse);

const pathOf = (input: RequestInfo | URL): string => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  return raw.replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/^\/v1\/brain\/gw/, '');
};

/** The desktop's: the Mac's core asks for the ticket and fetches with its session (main's electron/brainWire.ts). */
export function desktopTransport(account?: string): BrainWireTransport {
  const whose = account ? { account } : {};
  let device = '';
  const ask = native().brainWire;
  if (!ask) throw new Error('This AppuBot needs a restart to reach the cloud.');
  return {
    base: 'brain',
    deviceId: () => device,
    socketUrl: async () => {
      const r = await ask({ op: 'ticket', ...whose });
      if ('error' in r) {
        if (REFUSALS.has(r.error.code)) throw new TicketRefused(r.error.code, r.error.message);
        throw new Error(r.error.message);
      }
      if (!('url' in r)) throw new Error('No ticket');
      device = r.deviceId;
      return r.url;
    },
    fetch: inTurn(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase() === 'POST' ? 'POST' as const : 'GET' as const;
      const headers = new Headers(init?.headers);
      let body: Uint8Array | undefined;
      if (init?.body instanceof Uint8Array) body = init.body;
      else if (init?.body instanceof Blob) body = new Uint8Array(await init.body.arrayBuffer());
      else if (init?.body instanceof ArrayBuffer) body = new Uint8Array(init.body);
      else if (typeof init?.body === 'string') body = new TextEncoder().encode(init.body);
      const type = headers.get('content-type') ?? undefined;
      const range = headers.get('range') ?? undefined;
      const r = await ask({ op: 'fetch', ...whose, path: pathOf(input), method, ...(body ? { body } : {}), ...(type ? { type } : {}), ...(range ? { range } : {}) });
      if ('error' in r) return new Response(JSON.stringify({ error: r.error }), { status: r.error.code === 'too_large' ? 413 : r.error.code === 'bad_path' ? 400 : 502, headers: { 'content-type': 'application/json' } });
      if (!('bytes' in r)) return new Response(null, { status: 502 });
      return new Response(r.bytes.byteLength ? (r.bytes as BlobPart as BodyInit) : null, { status: r.status, headers: { 'content-type': r.type } });
    }),
  };
}

/**
 * The web app's: the gateway is on this origin under the app's base, signed in by the page's own cookie. A page that
 * says whose it is (`person`) opens the socket with that cookie, no ticket first; a socket refused that way goes on
 * with a ticket, whose answer says why.
 */
export function webTransport(o: { origin: string; base: string; header: string; deviceId: () => string; describe?: BrainWireTransport['describe']; account?: string; person?: string | null; fetch?: typeof fetch }): BrainWireTransport {
  const backend = `${o.origin}${o.base}`;
  let own = !!o.person;
  const send = (url: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    headers.set(o.header, '1');
    headers.delete('authorization');
    return (o.fetch ?? fetch)(url, { ...init, headers, credentials: 'same-origin' });
  };
  return {
    base: backend,
    open: (url) => {
      const ws = new WebSocket(url);
      if (own) {
        let up = false;
        ws.addEventListener('open', () => { up = true; });
        ws.addEventListener('close', () => { if (!up) own = false; });
      }
      return ws as unknown as WebSocketLike;
    },
    deviceId: o.deviceId,
    ...(o.describe ? { describe: o.describe } : {}),
    socketUrl: async () => {
      if (own) return `${brainGatewayBase(backend).replace(/^http/, 'ws')}${brainPathFor(`/ws?person=${encodeURIComponent(o.person!)}`, o.account)}`;
      const r = await send(`${backend}/v1/brain/ticket`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o.account ? { account: o.account } : {}) });
      const body = (await r.json().catch(() => null)) as { ticket?: unknown; error?: { code?: unknown; message?: unknown } } | null;
      if (r.ok && typeof body?.ticket === 'string') return brainGatewaySocketUrl(backend, body.ticket);
      const code = typeof body?.error?.code === 'string' ? body.error.code : r.status === 401 ? 'unauthorized' : 'unreachable';
      const message = typeof body?.error?.message === 'string' ? body.error.message : 'The cloud isn’t answering right now. Try again in a moment.';
      if (r.status === 401 || r.status === 403) throw new TicketRefused(code, message);
      throw new Error(message);
    },
    fetch: inTurn((input, init) => send(`${brainGatewayBase(backend)}${brainPathFor(pathOf(input), o.account)}`, init)),
  };
}

/** Whether the web app's gateway answers for the signed-in account (404 while it is off, 403 while the brain is). */
export async function webWireAnswers(o: { origin: string; base: string; header: string }): Promise<boolean | undefined> {
  try {
    const r = await fetch(`${brainGatewayBase(`${o.origin}${o.base}`)}/api/health`, { headers: { [o.header]: '1' }, credentials: 'same-origin' });
    if (r.ok) return ((await r.json().catch(() => null)) as { ok?: unknown } | null)?.ok === true;
    return r.status === 404 || r.status === 403 ? false : undefined;
  } catch { return undefined; }
}

/** one for the person's own brain (`''`) and one for each shared plan's or team's opened */
const made = new Map<string, BrainWireTransport>();
let webMade: ((account?: string) => BrainWireTransport) | null = null;
/** the web build's transport (web/webCore.ts sets it: it knows the page's base and device) */
export function setWebBrainTransport(fn: (account?: string) => BrainWireTransport): void {
  webMade = fn;
  made.clear();
  filePace.share(tabStarts);
}
const STARTS_KEY = 'appubot.fileStarts';
/** the browser's tabs, and a page opened again, count their file requests together: the cloud's limit is for all of them */
const tabStarts = {
  read: (): number[] => {
    try {
      const v = JSON.parse(localStorage.getItem(STARTS_KEY) ?? '[]') as unknown;
      return Array.isArray(v) ? v.filter((x) => typeof x === 'number') : [];
    } catch { return []; }
  },
  write: (starts: number[]): void => { try { localStorage.setItem(STARTS_KEY, JSON.stringify(starts)); } catch { /* no storage: each tab counts its own */ } },
};
export function brainTransport(account?: string): BrainWireTransport {
  const have = made.get(account ?? '');
  if (have) return have;
  if (IS_WEB && !webMade) throw new Error('The web app isn’t ready.');
  const t = IS_WEB ? webMade!(account) : desktopTransport(account);
  made.set(account ?? '', t);
  return t;
}

/** a card's page, or a page a bot shows, as the backend names it: `/dashboard-pages/<id>?v=<its own viewing key>…`, `/pages/…`, and nothing else */
const CARD_PAGE = /^\/(?:dashboard-)?pages\/[\w-]+\?[\w.=&%-]+$/;
/** Such a page at the gateway under `base`, for a sandboxed frame: its viewing key is its own, no session is needed. */
export const cardPageUrl = (base: string, path: string, dark: boolean): string | null =>
  (CARD_PAGE.test(path) ? `${brainGatewayBase(base)}${path}&theme=${dark ? 'dark' : 'light'}` : null);

function fromBase64(data: string): Uint8Array {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** a picture that went up from here, by its file: whoever shows it needn't fetch it (features/cloud/remoteFiles.ts) */
type PictureSent = (account: string | undefined, id: string, bytes: Uint8Array, mimeType: string) => void;
let pictureSent: PictureSent | null = null;
export function onPictureSent(fn: PictureSent): void { pictureSent = fn; }

/** a message's pictures packed one by one, so large photos aren't all open at once */
async function packed(images: MethodParams<'chat.send'>['images']): Promise<{ mimeType: string; data: string; bytes: Uint8Array }[]> {
  const out: { mimeType: string; data: string; bytes: Uint8Array }[] = [];
  for (const x of images ?? []) {
    const bytes = fromBase64(x.data);
    const webp = await packPicture(bytes, x.mimeType);
    const now = webp && new Uint8Array(await webp.arrayBuffer());
    out.push(now ? { mimeType: 'image/webp', data: toBase64(now), bytes: now } : { mimeType: x.mimeType, data: x.data, bytes });
  }
  return out;
}

/** how long the brain may take to say hello: it is always up, but a cold object and a ticket come first */
const CONNECT_TIMEOUT_MS = 20_000;

/**
 * The brain's client: the computer's gateway client over the plain socket, with `fetch` for its files (the
 * window's blobs, cloudClient.ts) and `upload` through `/api/files` as a computer takes one.
 */
export function brainWireClient(t: BrainWireTransport = brainTransport(), o: { appVersion?: string; features?: readonly string[]; account?: string } = {}): GatewayLike & { wireFetch: typeof fetch } & Pick<GatewayClient, 'retell'> {
  const device: DeviceIdentity = {
    id: IS_WEB ? t.deviceId() : 'pending',
    name: IS_WEB ? 'AppuBot on the web' : macName(),
    ...t.describe?.(),
    platform: IS_WEB ? 'web' as const : 'desktop' as const,
    ...(o.appVersion ?? native().version ? { appVersion: o.appVersion ?? native().version } : {}),
  };
  const client = new GatewayClient({
    baseUrl: brainGatewayBase(t.base.startsWith('http') ? t.base : 'https://brain.invalid'),
    token: '',
    device,
    features: o.features ?? CLIENT_FEATURES,
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
    callTimeoutMs: 60_000,
    openSocket: () => ticketSocket({
      url: async () => {
        const url = await t.socketUrl();
        // the id the core pairs this install as (known with its first ticket)
        const id = t.deviceId();
        if (id) device.id = id;
        // what tells some browsers apart is there only once the page has been open a moment
        Object.assign(device, t.describe?.());
        return url;
      },
      ...(t.open ? { open: t.open } : {}),
      ping: true,
    }),
    log: (...args: unknown[]) => console.warn('[brain]', ...args),
  });
  const call = client.call.bind(client) as GatewayLike['call'];
  const sent = (id: string, bytes: Uint8Array, mimeType: string) => { if (mimeType.startsWith('image/')) pictureSent?.(o.account, id, bytes, mimeType); };
  return Object.assign(client, {
    wireFetch: t.fetch,
    // a message's pictures are packed on their way out
    call: (async (method, params, opts) => {
      const p = params as MethodParams<'chat.send'> | undefined;
      if (method !== 'chat.send' || !p?.images?.length) return call(method, params, opts);
      const images = await packed(p.images);
      const r = await call('chat.send', { ...p, images: images.map(({ mimeType, data }) => ({ mimeType, data })) }, opts);
      const ids = r.userMessage.parts.flatMap((x) => (x.type === 'image' ? [/^\/files\/([^/?#]+)/.exec(x.url ?? '')?.[1]] : []));
      if (ids.length === images.length) ids.forEach((id, i) => { if (id) sent(id, images[i]!.bytes, images[i]!.mimeType); });
      return r;
    }) as GatewayLike['call'],
    prepare: (file: Blob) => { if (file.type.startsWith('image/')) void packFile(file); },
    // the web's gateway has an address a frame can load; the desktop's is reached through main only
    ...(t.base.startsWith('http') ? { pageUrl: (path: string, dark: boolean) => cardPageUrl(t.base, path, dark) } : {}),
    upload: async (given: Blob, givenName: string, o: { bundle?: boolean } = {}): Promise<FileAttachment> => {
      const picture = given.type.startsWith('image/');
      const webp = picture ? await packFile(given) : null;
      const file = webp ?? given;
      const name = webp ? packedName(givenName, webp.type) : givenName;
      const form = new FormData();
      form.append('file', file, name);
      const req = new Request('https://brain.invalid/api/files', { method: 'POST', body: form });
      const r = await t.fetch(o.bundle ? '/api/files?bundle=1' : '/api/files', { method: 'POST', body: await req.blob(), headers: { 'content-type': req.headers.get('content-type') ?? 'multipart/form-data' } });
      if (!r.ok) {
        const { error } = (await r.json().catch(() => null) ?? {}) as { error?: { code?: string; message?: string } };
        throw new GatewayError(error?.code ?? 'upload_failed', error?.message ?? `Upload failed (${r.status})`);
      }
      const kept = (await r.json()) as FileAttachment;
      if (picture) sent(kept.id, new Uint8Array(await file.arrayBuffer()), file.type);
      return kept;
    },
  });
}

/** The brain's client is the one given (a wire client, not a computer's). */
export const isBrainWireClient = (c: unknown): c is GatewayLike & { wireFetch: typeof fetch } => !!c && typeof (c as { wireFetch?: unknown }).wireFetch === 'function';
