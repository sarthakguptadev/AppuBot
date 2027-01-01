/**
 * A remote computer's files in this window (your AppuBot computer, a team's: whichever is on screen): thumbnails and
 * players from main's cache, Open (brought here, then opened in its own Mac app) and Download (into Downloads, shown
 * in Finder). The pure part is remoteFileCore.ts; main's cache is electron/remoteFiles.ts (`native().remoteFile`).
 *
 * The bytes come through the computer's end-to-end channel: the same `directSession` the cloud client runs on (one per
 * computer, so no second connection) with its device token, `GET /files/:id` (the phone's way); the account's brain
 * answers the same path on its gateway, with the session (brain/brainWire.ts).
 * A main older than this window (a dev reload) has no cache: the bytes stay here and Open/Download let the browser
 * engine save them.
 */
import { blobUrl, dropBlobUrl, isSmall } from '../../lib/blobUrl';
import { IS_WEB } from '../../lib/platform';
import { create } from 'zustand';
import { useEffect, useMemo, useState } from 'react';
import { GatewayClient, cloudDirectUrl, directSession, relaySession } from '@appubot/client';
import { fromBase64Url, type CloudConnection, type CloudServerConnection, type FileAttachment } from '@appubot/protocol';
import { onBrain } from '@appubot/chat-core';
import { cloudGateway, errorMessage, fileUrl } from '../../lib/gateway';
import { native } from '../../lib/native';
import { t } from '../../lib/i18n';
import { pushToast } from '../../lib/store';
import { brainTransport, onPictureSent } from '../brain/brainWire';
import { cloudClientReady, cloudFileBlob, useCloudLink } from './cloudClient';
import { cloudConnection, useCloud } from './cloudAccount';
import { forgetLegacyPages } from './remotePages';
import { RemoteFileLoader, THUMB_EDGE, computerKey, lostComputers, previewable, refKey, remoteRef, type RemoteFileDeps, type RemoteProgress, type RemoteRef } from './remoteFileCore';
import { forgetShown } from '../../lib/imageCache';
import { markDeleted, saysDeleted, useDeletedFiles } from '../../lib/deletedFiles';
import { cloudWords } from './cloudWords';
import { webKeep } from '../../lib/webKeep';
import { PACK_FROM, smallPicture } from './pictures';

export { progressLabel } from './remoteFileCore';

interface RemoteFilesState {
  /** files on their way, by `refKey` */
  progress: Record<string, RemoteProgress>;
  /** blob: URLs of pictures and clips shown, by `refKey` */
  srcs: Record<string, string>;
  /** pictures and clips that couldn't be had, by `refKey`: how many times running, and when last */
  failed: Record<string, { n: number; at: number }>;
}
export const useRemoteFiles = create<RemoteFilesState>()(() => ({ progress: {}, srcs: {}, failed: {} }));

/** the team behind each cache name (`computerKey` folds a team id into a file-safe name) */
const teams = new Map<string, string | undefined>();
const teamOf = (ref: RemoteRef): string | undefined => teams.get(ref.computer);

/** The remote computer on screen as a cache name (null while this Mac is). */
export function remoteComputer(): string | null {
  const l = useCloudLink.getState();
  if (l.computer !== 'cloud') return null;
  const key = computerKey(l.team);
  teams.set(key, l.team);
  return key;
}
/** The same, as a hook (the cards' Reveal becomes Download on a remote computer). */
export function useRemoteComputer(): string | null {
  const computer = useCloudLink((s) => s.computer);
  const team = useCloudLink((s) => s.team);
  return useMemo(() => {
    if (computer !== 'cloud') return null;
    const key = computerKey(team);
    teams.set(key, team);
    return key;
  }, [computer, team]);
}

/** The dev mock's cloud is a stand-in client with no channel. */
const mock = (): boolean => import.meta.env.VITE_APPUBOT_MOCK === '1';

/** each computer's connection (token, address, key), read from this Mac's core at most once a minute */
const connections = new Map<string, { at: number; info: Promise<CloudConnection | CloudServerConnection | null> }>();
function connectionOf(team: string | undefined): Promise<CloudConnection | CloudServerConnection | null> {
  const k = team ?? '';
  const have = connections.get(k);
  if (have && Date.now() - have.at < 60_000) return have.info;
  const info = cloudConnection(team).catch(() => null);
  connections.set(k, { at: Date.now(), info });
  return info;
}

/** the client on screen is that computer's */
const onScreen = (ref: RemoteRef): boolean => {
  const l = useCloudLink.getState();
  return l.computer === 'cloud' && computerKey(l.team) === ref.computer;
};

/** small copies are made one at a time */
let making: Promise<void> = Promise.resolve();

const deps: Omit<RemoteFileDeps, 'disk'> = {
  connected: () => cloudGateway()?.state === 'connected',
  wake: async () => {
    const l = useCloudLink.getState();
    await cloudClientReady(l.team);
  },
  fetchBytes: async (ref, onProgress) => {
    const client = cloudGateway();
    if (mock() || (client && !(client instanceof GatewayClient))) {
      if (!client) throw new Error(cloudWords('cloud.files.notConnected'));
      return new Uint8Array(await (await cloudFileBlob(client, ref)).arrayBuffer());
    }
    const team = teamOf(ref);
    // the account's brain (its own, a shared plan's) has no channel of its own: its gateway, with the session
    if (onBrain(useCloud.getState().view, team)) {
      const res = await brainTransport(team).fetch(`/files/${encodeURIComponent(ref.id)}?download=1`);
      if (await saysDeleted(res)) markDeleted(ref.computer, [ref.id]);
      if (res.status === 404) throw new Error(t('cloud.files.gone'));
      if (!res.ok) throw new Error(t('cloud.files.downloadFailed', { status: res.status }));
      return new Uint8Array(await res.arrayBuffer());
    }
    const info = await connectionOf(team);
    const macKey = info ? fromBase64Url(info.key) : null;
    if (!info || !macKey || macKey.length !== 32) throw new Error(t('cloud.view.notReady'));
    // a server's files come through its room on AppuBot Connect, a cloud computer's straight from its public port
    const session = 'room' in info ? relaySession({ connectId: info.room, macKey, ...(info.relay ? { relayUrl: info.relay } : {}) }) : directSession({ url: cloudDirectUrl(info.publicUrl), macKey, cloud: true });
    const res = await session.request(
      { method: 'GET', path: `/files/${encodeURIComponent(ref.id)}?download=1`, headers: { authorization: `Bearer ${info.token}` } },
      undefined, { onProgress },
    );
    if (res.status === 404) throw new Error(t('cloud.files.gone'));
    if (res.status !== 200) throw new Error(t('cloud.files.downloadFailed', { status: res.status }));
    return res.body;
  },
  // only the account's brain keeps small copies, and only a browser, with no disk of its own, shows them
  ...(IS_WEB ? {
    fetchShown: async (ref) => {
      const team = teamOf(ref);
      if (mock() || !onBrain(useCloud.getState().view, team)) return null;
      const res = await brainTransport(team).fetch(`/files/${encodeURIComponent(ref.id)}?small=1`);
      if (await saysDeleted(res)) markDeleted(ref.computer, [ref.id]);
      if (res.status === 404) throw new Error(t('cloud.files.gone'));
      if (!res.ok) throw new Error(t('cloud.files.downloadFailed', { status: res.status }));
      const kind = res.headers.get('x-appubot-small');
      const mimeType = res.headers.get('content-type') ?? undefined;
      return { bytes: new Uint8Array(await res.arrayBuffer()), ...(mimeType ? { mimeType } : {}), small: kind === 'yes', none: kind === 'none' };
    },
    kept: {
      read: async (ref) => {
        const f = await webKeep()?.read(ref.computer, ref.id);
        return f && f.data instanceof Uint8Array ? { bytes: f.data, mimeType: f.type } : null;
      },
      save: (ref, bytes, mimeType) => { void webKeep()?.save(ref.computer, ref.id, { data: bytes, type: mimeType, checkedAt: Date.now() }); },
    },
  } satisfies Partial<RemoteFileDeps> : {}),
  giveSmall: (ref, bytes, mimeType) => {
    // the account keeps no small copy of a picture this small
    if (bytes.length <= PACK_FROM) return;
    const team = teamOf(ref);
    making = making.then(async () => {
      if (!onBrain(useCloud.getState().view, team)) return;
      const small = await smallPicture(bytes, mimeType);
      if (small) await brainTransport(team).fetch(`/files/${encodeURIComponent(ref.id)}/small`, { method: 'POST', body: small, headers: { 'content-type': small.type } });
    }).catch((e: unknown) => console.warn('[cloud] small copy', ref.id, errorMessage(e)));
  },
  onProgress: (key, p) => useRemoteFiles.setState((s) => {
    const progress = { ...s.progress };
    if (p) progress[key] = p; else delete progress[key];
    return { progress };
  }),
};

/** main's cache, where this main has one (read on every use: absent until main is restarted after an update) */
function disk(): RemoteFileDeps['disk'] {
  const rf = native().remoteFile;
  if (typeof rf !== 'function') return null;
  return {
    cached: async (ref) => (await rf({ op: 'cached', ref })) as string | null,
    read: async (ref) => {
      const b = await rf({ op: 'read', ref });
      return b instanceof Uint8Array ? b : null;
    },
    save: async (ref, bytes) => (await rf({ op: 'save', ref, bytes })) as string,
  };
}
/**
 * A picture made at most THUMB_EDGE on its long edge (a JPEG stays a JPEG, anything else a WebP, keeping its alpha),
 * its shape noted for the chat's boxes; null when it is that small already (it is its own thumbnail).
 */
async function makeThumb(bytes: Uint8Array, mimeType: string): Promise<Uint8Array | null> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return null;
  const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: mimeType }));
  try {
    const long = Math.max(bmp.width, bmp.height);
    if (long <= THUMB_EDGE && bytes.length <= 600_000) return null;
    const scale = Math.min(1, THUMB_EDGE / long);
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await canvas.convertToBlob({ type: /jpe?g/i.test(mimeType) ? 'image/jpeg' : 'image/webp', quality: 0.85 });
    const out = new Uint8Array(await blob.arrayBuffer());
    return out.length < bytes.length ? out : null;
  } finally {
    bmp.close();
  }
}

const loader = new RemoteFileLoader({ ...deps, makeThumb, get disk() { return disk(); } });
onPictureSent((account, id, bytes, mimeType) => {
  const computer = computerKey(account);
  teams.set(computer, account);
  loader.sent({ computer, id, name: id }, bytes, mimeType);
});

/* ---------- thumbnails and players ---------- */

const SRCS_MAX = 300;
/** previews asked for; one that failed is tried again while it is on screen, less and less often, and when the computer connects */
const previewing = new Set<string>();
const RETRY_MS = [5_000, 30_000, 120_000, 600_000];

function showBytes(key: string, bytes: Uint8Array, mimeType: string, whole?: () => Promise<Blob>): void {
  const url = blobUrl(new Blob([new Uint8Array(bytes)], { type: mimeType }), whole);
  useRemoteFiles.setState((s) => {
    const srcs = { ...s.srcs, [key]: url };
    const keys = Object.keys(srcs);
    const dropped = new Set<string>();
    for (const k of keys.slice(0, Math.max(0, keys.length - SRCS_MAX))) {
      dropBlobUrl(srcs[k]!);
      dropped.add(srcs[k]!);
      delete srcs[k];
    }
    if (dropped.size) forgetShown((src) => dropped.has(src));
    return { srcs };
  });
}

/** the picture a small copy stands for */
async function wholeOf(ref: RemoteRef, mimeType: string): Promise<Blob> {
  const got = await bring(ref);
  if (!got.bytes) throw new Error(t('cloud.files.downloadFailedName', { name: ref.name }));
  return new Blob([new Uint8Array(got.bytes)], { type: mimeType });
}

function loadPreview(ref: RemoteRef, mimeType: string): void {
  const key = refKey(ref);
  if (previewing.has(key) || useRemoteFiles.getState().srcs[key]) return;
  previewing.add(key);
  void loader.show(ref, mimeType)
    .then((p) => { if (p) showBytes(key, p.bytes, p.mimeType, p.thumb && !disk() ? () => wholeOf(ref, mimeType) : undefined); })
    .catch((e: unknown) => {
      useRemoteFiles.setState((s) => ({ failed: { ...s.failed, [key]: { n: (s.failed[key]?.n ?? 0) + 1, at: Date.now() } } }));
      console.warn('[cloud] preview', ref.id, errorMessage(e));
    })
    .finally(() => previewing.delete(key));
}

// a computer coming up (woken, reconnected) tries what couldn't be shown before
useCloudLink.subscribe((s, prev) => { if (s.conn === 'connected' && prev.conn !== 'connected') useRemoteFiles.setState({ failed: {} }); });

/**
 * A file's picture or player source in the chat. This Mac's: its gateway URL as before. A remote computer's: from
 * main's cache, else fetched while the computer is up (never woken for it); '' until then.
 */
export function useFileSrc(file: Partial<Pick<FileAttachment, 'id' | 'name' | 'size'>> & Pick<FileAttachment, 'url' | 'mimeType'>): string {
  const computer = useRemoteComputer();
  const conn = useCloudLink((s) => s.conn);
  const ref = useMemo(() => (computer && !mock() ? remoteRef(computer, file) : null), [computer, file.id, file.url, file.name, file.size]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = ref ? refKey(ref) : null;
  const src = useRemoteFiles((s) => (key ? s.srcs[key] : undefined));
  const failed = useRemoteFiles((s) => (key ? s.failed[key] : undefined));
  const show = !!ref && previewable(file);
  useEffect(() => {
    if (!ref || !show || src) return;
    const wait = failed ? failed.at + RETRY_MS[Math.min(failed.n, RETRY_MS.length) - 1]! - Date.now() : 0;
    if (wait <= 0) { loadPreview(ref, file.mimeType); return; }
    const timer = setTimeout(() => loadPreview(ref, file.mimeType), wait);
    return () => clearTimeout(timer);
  }, [key, show, src, conn, failed]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ref) return /^(data:|blob:|https?:)/.test(file.url) || computer === null || mock() ? fileUrl(file) : '';
  return src ?? '';
}

export interface OpenedFile { src: string; blob: Blob | null; failed: boolean }
const NOT_HERE: OpenedFile = { src: '', blob: null, failed: false };

/**
 * An opened file in the viewer. The person asked for it, so a remote computer's is brought over whatever its kind or
 * size (a sleeping computer is woken), unless the chat shows it already. `bytes`: the viewer reads it rather than plays
 * it, and gets the `blob`, since the window's own rules don't let it fetch a blob: address. `failed`: it couldn't be
 * brought; a new `attempt` tries again.
 */
export function useOpenedFile(file: FileAttachment, o: { on: boolean; bytes: boolean; attempt: number }): OpenedFile {
  const shown = useFileSrc(file);
  const computer = useRemoteComputer();
  const [opened, setOpened] = useState(NOT_HERE);
  // one the chat shows from its small copy is brought whole
  const bringing = o.on && !!computer && !mock() && (o.bytes || !shown || isSmall(shown));
  useEffect(() => {
    if (!bringing) return;
    let alive = true;
    let made = '';
    fileBytes(file).then(
      (bytes) => {
        if (!alive) return;
        const blob = new Blob([new Uint8Array(bytes)], { type: file.mimeType });
        made = blobUrl(blob);
        setOpened({ src: made, blob, failed: false });
      },
      (e: unknown) => {
        console.warn('[cloud] open', file.id, errorMessage(e));
        if (alive) setOpened({ ...NOT_HERE, failed: true });
      },
    );
    return () => {
      alive = false;
      if (made) dropBlobUrl(made);
      setOpened(NOT_HERE);
    };
  }, [bringing, computer, file.id, o.attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  return bringing ? opened : { ...NOT_HERE, src: shown };
}

/** A file's progress while it comes over ("Waking…", "Downloading 45%"), for its card. */
export function useFileProgress(file: Partial<Pick<FileAttachment, 'id' | 'url'>>): RemoteProgress | null {
  const computer = useRemoteComputer();
  const ref = computer ? remoteRef(computer, { ...file, name: '' }) : null;
  return useRemoteFiles((s) => (ref ? s.progress[refKey(ref)] ?? null : null));
}

/* ---------- Open and Download ---------- */

/** The browser engine saves bytes where main can't (it asks where). */
export function browserSave(bytes: Uint8Array, name: string, mimeType?: string): void {
  saveBlob(new Blob([new Uint8Array(bytes)], { type: mimeType ?? '' }), name);
}
export function saveBlob(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

function refFor(file: Partial<Pick<FileAttachment, 'id' | 'url' | 'size'>> & { name: string }): RemoteRef | null {
  const computer = remoteComputer();
  return computer ? remoteRef(computer, file) : null;
}

async function bring(ref: RemoteRef): Promise<{ path?: string; bytes?: Uint8Array }> {
  // the person asked: a sleeping computer on screen is woken for it (another one's channel wakes it by itself)
  return loader.bring(ref, { wake: onScreen(ref) });
}

/** A file's bytes: from this computer's gateway, or brought over from the remote computer on screen. Throws when it can't. */
export async function fileBytes(file: Partial<Pick<FileAttachment, 'id' | 'size'>> & Pick<FileAttachment, 'url' | 'name'>): Promise<Uint8Array> {
  const ref = refFor(file);
  if (!ref) {
    const res = await fetch(fileUrl(file));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
  const got = await bring(ref);
  if (got.bytes) return got.bytes;
  const rf = native().remoteFile;
  const read = typeof rf === 'function' ? await rf({ op: 'read', ref }) : null;
  if (read instanceof Uint8Array) return read;
  throw new Error(t('cloud.files.downloadFailedName', { name: file.name }));
}

/** Open on a remote computer: brought to this Mac (progress on its card), then opened in its own app. */
export async function openRemoteFile(file: Partial<Pick<FileAttachment, 'id' | 'url' | 'size' | 'mimeType'>> & { name: string }): Promise<void> {
  const ref = refFor(file);
  if (!ref) return;
  try {
    const got = await bring(ref);
    const rf = native().remoteFile;
    if (got.path && typeof rf === 'function') await rf({ op: 'open', ref });
    else if (got.bytes) browserSave(got.bytes, ref.name, file.mimeType);
  } catch (e) {
    pushToast({ level: 'error', title: t('cloud.files.openFailed', { name: file.name }), body: errorMessage(e) });
  }
}

/**
 * One of many downloads from a remote computer (the Library's selection): brought here and put in Downloads without
 * showing it; where it went (null where the browser saved it). Throws when it can't.
 */
export async function saveRemoteFile(file: Partial<Pick<FileAttachment, 'id' | 'url' | 'size' | 'mimeType'>> & { name: string }): Promise<string | null> {
  const ref = refFor(file);
  if (!ref) throw new Error(t('cloud.files.downloadFailedName', { name: file.name }));
  const got = await bring(ref);
  const rf = native().remoteFile;
  if (got.path && typeof rf === 'function') return (await rf({ op: 'download', ref, quiet: true })) as string;
  if (got.bytes) browserSave(got.bytes, ref.name, file.mimeType);
  return null;
}

/** Download on a remote computer: brought to this Mac, put in Downloads and shown there in Finder. */
export async function downloadRemoteFile(file: Partial<Pick<FileAttachment, 'id' | 'url' | 'size' | 'mimeType'>> & { name: string }): Promise<void> {
  const ref = refFor(file);
  if (!ref) return;
  try {
    const got = await bring(ref);
    const rf = native().remoteFile;
    if (got.path && typeof rf === 'function') await rf({ op: 'download', ref });
    else if (got.bytes) browserSave(got.bytes, ref.name, file.mimeType);
  } catch (e) {
    pushToast({ level: 'error', title: t('cloud.files.downloadFailedName', { name: file.name }), body: errorMessage(e) });
  }
}

/* ---------- forgetting ---------- */

// deleted files: the window's own copies of them go too
useDeletedFiles.subscribe(({ files }, before) => {
  loader.forget(files);
  for (const k of files) {
    const at = k.lastIndexOf(':');
    if (!before.files.has(k)) void webKeep()?.forget(k.slice(0, at), [k.slice(at + 1)]);
  }
  const dropped = Object.entries(useRemoteFiles.getState().srcs).filter(([k]) => files.has(k)).map(([, src]) => src);
  if (!dropped.length) return;
  useRemoteFiles.setState((s) => ({ srcs: Object.fromEntries(Object.entries(s.srcs).filter(([k]) => !files.has(k))) }));
  for (const src of dropped) dropBlobUrl(src);
  forgetShown((src) => dropped.includes(src));
});

// signed out, or off a team: that computer's copies leave this Mac (and the window's pictures of them)
useCloud.subscribe((s, prev) => {
  const lost = lostComputers(prev.view, s.view);
  if (lost !== 'all' && !lost.length) return;
  const rf = native().remoteFile;
  if (typeof rf === 'function') {
    for (const computer of lost === 'all' ? [undefined] : lost) void rf({ op: 'forget', ...(computer ? { computer } : {}) }).catch(() => undefined);
  }
  if (lost === 'all') connections.clear();
  for (const computer of lost === 'all' ? [undefined] : lost) forgetLegacyPages(computer);
  useRemoteFiles.setState((st) => {
    const srcs = { ...st.srcs };
    for (const k of Object.keys(srcs)) {
      if (lost === 'all' || lost.some((c) => k.startsWith(`${c}:`))) { dropBlobUrl(srcs[k]!); const gone = srcs[k]!; forgetShown((src) => src === gone); delete srcs[k]; }
    }
    return { srcs };
  });
});
