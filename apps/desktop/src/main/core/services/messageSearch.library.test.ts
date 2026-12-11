/**
 * The Library (`files.library`): every picture, clip and file the chats carry, from the message index. Chats already on
 * disk go in with their archived messages, a page ends where the next one starts, filters narrow it, and files the
 * computer no longer keeps or a deleted chat's are left out. A picture kept in its message comes back by itself.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LibraryQuerySchema, WORKFLOW_CHAT_RUN, type Bot, type FileAttachment, type LibraryItem, type LibraryQuery, type Message, type Part } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { linkedFiles, sharedParts } from './messageSearch';

let core: Core;
let root: string;
let ada: Bot;
let ben: Bot;

const T0 = 1_700_000_000_000;
const PNG = Buffer.from('iVBORw0KGgo=', 'base64').toString('base64');

const message = (threadId: string, n: number, role: Message['role'], parts: Part[], extra: Partial<Message> = {}): Message => ({
  id: `msg_${threadId}_${n}`, threadId, role, parts, status: 'complete', via: 'desktop', createdAt: T0 + n * 1000, updatedAt: T0 + n * 1000, ...extra,
});
const upload = (name: string, mime: string, threadId: string): FileAttachment => core.services.files.upload(new Uint8Array([1, 2, 3]), name, mime, threadId);
const library = (q: LibraryQuery = {}) => core.services.search.library(LibraryQuerySchema.parse(q));
/** every page of a query, one after another */
function everything(q: LibraryQuery = {}): LibraryItem[] {
  const out: LibraryItem[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 100; i++) {
    const page = library({ ...q, cursor });
    out.push(...page.items);
    if (!page.cursor) return out;
    cursor = page.cursor;
  }
  throw new Error('no end');
}

let adaChat: string;
let benChat: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-library-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    version: '0.0.0-test', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null, downloadsDir: () => join(root, 'Downloads'),
  });
  await core.start();
  ada = core.services.bots.create({ name: 'Ada', providerId: 'claude-code' });
  ben = core.services.bots.create({ name: 'Ben', providerId: 'claude-code' });

  // Ada's chat is long: its first messages end up archived
  adaChat = core.services.threads.create({ botId: ada.id, title: 'Trip' }).id;
  const receipt = upload('Hotel receipt.pdf', 'application/pdf', adaChat);
  const beach = upload('beach.jpg', 'image/jpeg', adaChat);
  const clip = upload('surf.mp4', 'video/mp4', adaChat);
  const filler = Array.from({ length: 700 }, (_, n) => message(adaChat, n + 10, n % 2 ? 'agent' : 'user', [{ type: 'text', text: `line ${n}` }]));
  core.ctx.store.threads.setMessages(adaChat, [
    message(adaChat, 1, 'user', [{ type: 'text', text: 'The receipt from Lisbon' }, { type: 'file', file: receipt }]),
    message(adaChat, 2, 'user', [{ type: 'image', mimeType: 'image/png', data: PNG }]),
    message(adaChat, 3, 'agent', [{ type: 'text', text: 'Here is the beach' }, { type: 'image', mimeType: 'image/jpeg', url: beach.url }, { type: 'file', file: clip }]),
    ...filler,
  ]);
  core.ctx.store.threads.flushThread(adaChat);

  benChat = core.services.threads.create({ botId: ben.id, title: 'Music' }).id;
  const song = upload('demo.mp3', 'audio/mpeg', benChat);
  const notes = upload('notes.txt', 'text/plain', benChat);
  core.ctx.store.threads.setMessages(benChat, [
    message(benChat, 800, 'agent', [{ type: 'file', file: song }]),
    // a message another bot wrote into Ben's chat is a bot's
    message(benChat, 801, 'user', [{ type: 'file', file: notes }], { via: 'bot', from: { botId: ada.id, name: 'Ada' } }),
    // a reply read aloud is not a shared file
    message(benChat, 802, 'agent', [{ type: 'voice', file: notes, durationMs: 1000, kind: 'reply' }]),
  ]);
  core.ctx.store.threads.flushThread(benChat);
  await core.services.search.indexAll();
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('the Library', () => {
  it('lists every shared file across the chats, newest first, archived messages included', () => {
    expect(core.ctx.store.threads.archiveRefs(adaChat).length).toBeGreaterThan(0);
    const r = library();
    expect(r.indexing).toBe(false);
    expect(r.cursor).toBeUndefined();
    expect(r.items.map((i) => [i.file?.name ?? 'picture', i.from, i.kind])).toEqual([
      ['notes.txt', 'bot', 'file'],
      ['demo.mp3', 'bot', 'audio'],
      ['surf.mp4', 'bot', 'video'],
      ['beach.jpg', 'bot', 'image'],
      ['picture', 'you', 'image'],
      ['Hotel receipt.pdf', 'you', 'file'],
    ]);
    const beach = r.items[3]!;
    expect(beach).toMatchObject({ threadId: adaChat, botId: ada.id, messageId: `msg_${adaChat}_3`, part: 1, key: `msg_${adaChat}_3:1` });
    expect(beach.file?.url).toMatch(/^\/files\//);
  });

  it('pages without a gap or a repeat', () => {
    const all = library().items.map((i) => i.key);
    for (const limit of [1, 2, 4]) {
      const paged = everything({ limit }).map((i) => i.key);
      expect(paged).toEqual(all);
    }
  });

  it('narrows by who, bot, kind, time and words', () => {
    const names = (q: LibraryQuery) => everything(q).map((i) => i.file?.name ?? 'picture');
    expect(names({ from: 'you' })).toEqual(['picture', 'Hotel receipt.pdf']);
    expect(names({ botId: ben.id })).toEqual(['notes.txt', 'demo.mp3']);
    expect(names({ kinds: ['image', 'video'] })).toEqual(['surf.mp4', 'beach.jpg', 'picture']);
    expect(names({ since: T0 + 2000, until: T0 + 800_000 })).toEqual(['surf.mp4', 'beach.jpg', 'picture']);
    // a file's name, its caption or its message's words, each word
    expect(names({ query: 'LISBON receipt' })).toEqual(['Hotel receipt.pdf']);
    expect(names({ query: 'beach' })).toEqual(['surf.mp4', 'beach.jpg']);
    expect(names({ query: 'beach mp4' })).toEqual(['surf.mp4']);
    expect(names({ query: 'nowhere' })).toEqual([]);
  });

  it('narrows by type, and counts each type the other filters match on the first page', () => {
    const names = (q: LibraryQuery) => everything(q).map((i) => i.file?.name ?? 'picture');
    expect(names({ types: ['document'] })).toEqual(['notes.txt', 'Hotel receipt.pdf']);
    expect(names({ types: ['media'] })).toEqual(['demo.mp3', 'surf.mp4']);
    expect(library().counts).toEqual({ document: 2, media: 2, image: 2 });
    // the type itself doesn't narrow the counts, the rest does
    expect(library({ types: ['image'], query: 'beach' }).counts).toEqual({ media: 1, image: 1 });
    const first = library({ limit: 1 });
    expect(first.cursor).toBeDefined();
    expect(library({ limit: 1, cursor: first.cursor }).counts).toBeUndefined();
  });

  it('counts every file, the recent ones and each bot\'s, newest bot first', () => {
    expect(core.services.search.libraryPlaces(T0 + 2500)).toEqual({
      total: 6,
      recent: 4,
      bots: [
        { botId: ben.id, count: 2, latest: T0 + 801_000 },
        { botId: ada.id, count: 4, latest: T0 + 3000 },
      ],
      unsorted: 6,
    });
  });

  it('gives back a picture kept in its message, even from the archive', () => {
    const pic = library({ from: 'you', kinds: ['image'] }).items[0]!;
    expect(pic.picture).toEqual({ mimeType: 'image/png' });
    expect(pic.file).toBeUndefined();
    expect(core.services.search.picture(pic.messageId, pic.part)).toEqual({ mimeType: 'image/png', data: PNG });
    expect(() => core.services.search.picture(pic.messageId, 1)).toThrow();
    expect(() => core.services.search.picture('msg_nope', 0)).toThrow();
  });

  it('follows new messages, and leaves out removed files and deleted chats', async () => {
    const t = core.services.threads.create({ botId: ben.id, title: 'Later' });
    const sheet = upload('budget.xlsx', 'application/vnd.ms-excel', t.id);
    core.services.threads.addMessage(message(t.id, 900, 'user', [{ type: 'file', file: sheet }]));
    expect(library({ limit: 1 }).items[0]?.file?.name).toBe('budget.xlsx');

    core.ctx.store.files.update((l) => l.filter((f) => f.id !== sheet.id));
    expect(library().items.map((i) => i.file?.name)).not.toContain('budget.xlsx');

    await core.services.threads.delete(benChat);
    expect(library({ botId: ben.id }).items).toEqual([]);
  });

  it('reads a long history a page at a time', async () => {
    const t = core.services.threads.create({ botId: ada.id, title: 'Screens' });
    const shot = upload('screen.png', 'image/png', t.id);
    const many = Array.from({ length: 5000 }, (_, n) => message(t.id, 1000 + n, 'agent', [{ type: 'image', mimeType: 'image/png', url: shot.url }]));
    core.ctx.store.threads.setMessages(t.id, many);
    core.ctx.store.threads.flushThread(t.id);
    await core.services.search.indexAll();
    const started = performance.now();
    const first = library({ limit: 60 });
    const elapsed = performance.now() - started;
    expect(first.items).toHaveLength(60);
    expect(first.items[0]!.messageId).toBe(`msg_${t.id}_5999`);
    const second = library({ limit: 60, cursor: first.cursor });
    expect(second.items[0]!.messageId).toBe(`msg_${t.id}_5939`);
    // only one page's rows are read, not the history: well under a second even on a slow runner
    expect(elapsed).toBeLessThan(1000);
    expect(library({ kinds: ['file'], botId: ada.id }).items.map((i) => i.file?.name)).toEqual(['Hotel receipt.pdf']);
  });

  it('leaves out a file gone from disk', () => {
    const t = core.services.threads.create({ botId: ada.id, title: 'Gone' });
    const notes = upload('notes.txt', 'text/plain', t.id);
    core.services.threads.addMessage(message(t.id, 950, 'user', [{ type: 'file', file: notes }]));
    rmSync(core.services.files.getRecord(notes.id)!.storedPath);
    expect(everything().map((i) => i.file?.name)).not.toContain('notes.txt');
  });

  it('deletes files: the Library forgets them, the messages stay, and an unknown one fails', async () => {
    const t = core.services.threads.create({ botId: ada.id, title: 'Tidy' });
    const a = upload('draft-a.txt', 'text/plain', t.id);
    const b = upload('draft-b.txt', 'text/plain', t.id);
    core.services.threads.addMessage(message(t.id, 960, 'user', [{ type: 'file', file: a }, { type: 'file', file: b }]));
    const stored = core.services.files.getRecord(a.id)!.storedPath;
    expect(await core.services.files.remove([a.id, 'file_nope'])).toEqual({ deleted: [a.id], failed: ['file_nope'] });
    expect(existsSync(stored)).toBe(false);
    const names = everything().map((i) => i.file?.name);
    expect(names).toContain('draft-b.txt');
    expect(names).not.toContain('draft-a.txt');
    expect(core.services.threads.messages(t.id).at(-1)?.parts).toHaveLength(2);
  });

  it('saves a copy of a file to Downloads under a free name', () => {
    const t = core.services.threads.create({ botId: ada.id, title: 'Save' });
    const f = upload('plan.txt', 'text/plain', t.id);
    const first = core.services.files.saveToDownloads(f.id).path;
    const second = core.services.files.saveToDownloads(f.id).path;
    expect(first).toBe(join(root, 'Downloads', 'plan.txt'));
    expect(second).toBe(join(root, 'Downloads', 'plan (2).txt'));
    expect(readFileSync(second)).toEqual(Buffer.from([1, 2, 3]));
    expect(() => core.services.files.saveToDownloads('file_nope')).toThrow();
  });
});

describe('a chat whose files are links and a voice message', () => {
  // the dev profile from the bug: a bot's answers linking PDFs on the web, search results with pictures inside its
  // tools, and the person's voice message; no attachment at all. The Library showed "Nothing shared yet".
  it('lists the files the replies link to and the voice message, and not what the tools read', async () => {
    const t = core.services.threads.create({ botId: ada.id, title: 'Cars' });
    const voice = core.services.files.upload(new Uint8Array([1, 2, 3]), 'voice-2026-12-07.webm', 'audio/webm');
    core.ctx.store.threads.setMessages(t.id, [
      message(t.id, 10000, 'user', [{ type: 'voice', file: voice, durationMs: 1696, kind: 'recording', transcript: 'Compare the A6 and the X1' }]),
      message(t.id, 10001, 'agent', [
        { type: 'tool_call', toolCallId: 'tc1', title: 'websearch', kind: 'search', status: 'completed', locations: [], content: [{ type: 'text', text: 'https://img.example.com/a6-front.jpg https://img.example.com/x1.png' }] },
        { type: 'text', text: 'From the [Audi specs](https://uploads.audi-mediacenter.com/files/eTD-Audi-A6-Avant-e-tron_241029.pdf) and the crash test https://assets.adac.de/image/upload/PDF/ct0936.pdf, plus [the review](https://www.autocar.co.uk/car-review/audi/a6).' },
      ]),
    ]);
    core.ctx.store.threads.flushThread(t.id);
    // asked before the background pass: it starts it, and the next ask has them
    const before = library({ botId: ada.id, since: T0 + 9_999_000 });
    await core.services.search.indexAll();
    const r = library({ botId: ada.id, since: T0 + 9_999_000 });
    expect(r.indexing).toBe(false);
    expect(before.items.length).toBeLessThanOrEqual(r.items.length);
    expect(r.items.map((i) => [i.from, i.kind, i.file?.name ?? i.link?.name])).toEqual([
      ['bot', 'file', 'ct0936.pdf'],
      ['bot', 'file', 'Audi specs'],
      ['you', 'audio', 'voice-2026-12-07.webm'],
    ]);
    expect(r.items[0]!.link?.url).toBe('https://assets.adac.de/image/upload/PDF/ct0936.pdf');
    expect(new Set(r.items.map((i) => i.key)).size).toBe(3);
    expect(library({ query: 'adac', botId: ada.id }).items.map((i) => i.link?.name)).toEqual(['ct0936.pdf', 'Audi specs']);
  });

  it('reads links to files in any form, each once, and leaves pages and other addresses out', () => {
    expect(linkedFiles('See ![chart](https://x.io/c/chart.PNG), [the deck](https://x.io/d/Q3%20deck.pptx?dl=1) and https://x.io/a.pdf. Again: https://x.io/a.pdf; also https://x.io/page.html, ftp://x.io/b.pdf and https://x.io/report')).toEqual([
      { url: 'https://x.io/c/chart.PNG', name: 'chart', kind: 'image' },
      { url: 'https://x.io/d/Q3%20deck.pptx?dl=1', name: 'the deck', kind: 'file' },
      { url: 'https://x.io/a.pdf', name: 'a.pdf', kind: 'file' },
    ]);
    expect(linkedFiles('[https://x.io/v/clip.mp4](https://x.io/v/clip.mp4)')).toEqual([{ url: 'https://x.io/v/clip.mp4', name: 'clip.mp4', kind: 'video' }]);
  });
});

describe('what counts as shared', () => {
  it('takes attachments and pictures, never a read-aloud reply or a page', () => {
    const f = (name: string, mimeType: string): FileAttachment => ({ id: `file_${name}`, name, mimeType, size: 1, url: `/files/file_${name}` });
    const m = message('t', 1, 'agent', [
      { type: 'text', text: 'Here you go' },
      { type: 'file', file: f('chart.html', 'text/html') },
      { type: 'image', mimeType: 'image/png', url: '/files/file_x?still=1' },
      { type: 'image', mimeType: 'image/png', url: 'https://example.com/a.png' },
      { type: 'image', mimeType: 'image/png', data: '' },
      { type: 'voice', file: f('v.ogg', 'audio/ogg'), durationMs: 1, kind: 'reply' },
      { type: 'page', title: 'Chart', file: f('p.html', 'text/html') },
    ]);
    expect(sharedParts(m).map(({ n, kind, fileId, words }) => ({ n, kind, fileId, words }))).toEqual([
      { n: 1, kind: 'file', fileId: 'file_chart.html', words: 'chart.html here you go' },
      { n: 2, kind: 'image', fileId: 'file_x', words: 'here you go' },
    ]);
  });
});

describe("the Library's folders", () => {
  const folder = (id: string, botId: string, name: string, parentId: string | null = null) => ({ id, botId, parentId, name, createdAt: T0 });

  it("puts files in nested folders: a folder shows its own and its subfolders', counted up, newest on top", () => {
    const t = core.services.threads.create({ botId: ada.id, title: 'Reports' });
    const a = upload('q3.pdf', 'application/pdf', t.id);
    const b = upload('q4.pdf', 'application/pdf', t.id);
    const c = upload('loose.txt', 'text/plain', t.id);
    core.services.threads.addMessage(message(t.id, 970, 'user', [{ type: 'file', file: a }, { type: 'file', file: b }, { type: 'file', file: c }]));
    const folders = core.services.libraryFolders;
    const key = (f: FileAttachment) => everything({ botId: ada.id }).find((i) => i.file?.id === f.id)!.key;
    folders.change({ type: 'create', folder: folder('fld_reports', ada.id, 'Reports'), keys: [key(a)] });
    const made = folders.change({ type: 'create', folder: folder('fld_2026', ada.id, '2026', 'fld_reports') });
    expect(made.rev).toBe(2);
    folders.change({ type: 'place', keys: [key(b)], folderId: 'fld_2026' });
    expect(everything({ folderId: 'fld_reports' }).map((i) => i.file?.name).sort()).toEqual(['q3.pdf', 'q4.pdf']);
    expect(everything({ folderId: 'fld_2026' }).map((i) => i.file?.name)).toEqual(['q4.pdf']);
    expect(everything({ unsorted: true }).map((i) => i.file?.name)).toContain('loose.txt');
    expect(everything({ unsorted: true }).map((i) => i.file?.name)).not.toContain('q3.pdf');
    expect(everything({ botId: ada.id }).find((i) => i.file?.id === b.id)?.folderId).toBe('fld_2026');
    const listed = folders.list();
    expect(listed.folders.map((f) => f.id)).toEqual(['fld_reports', 'fld_2026']);
    expect(listed.stats.fld_reports).toMatchObject({ count: 2 });
    expect(listed.stats.fld_reports?.peek.map((i) => i.file?.name)).toEqual(['q4.pdf', 'q3.pdf']);
    expect(listed.stats.fld_2026).toMatchObject({ count: 1 });
    const places = core.services.search.libraryPlaces(0);
    expect(places.unsorted).toBe(places.total - 2);
    // a file goes only in its own bot's folders, and an unknown file nowhere
    const song = everything({ botId: ben.id })[0]!;
    expect(() => folders.change({ type: 'place', keys: [song.key], folderId: 'fld_reports' })).toThrow();
    expect(() => folders.change({ type: 'place', keys: ['msg_nope:0'], folderId: 'fld_reports' })).toThrow();
    // out of any folder
    folders.change({ type: 'place', keys: [key(a)], folderId: null });
    expect(everything({ folderId: 'fld_reports' }).map((i) => i.file?.name)).toEqual(['q4.pdf']);
  });

  it('deletes a folder with its subfolders, the files staying with the bot, and puts it all back', () => {
    const t = core.services.threads.create({ botId: ben.id, title: 'Mixes' });
    const a = upload('mix.mp3', 'audio/mpeg', t.id);
    core.services.threads.addMessage(message(t.id, 980, 'user', [{ type: 'file', file: a }]));
    const folders = core.services.libraryFolders;
    const key = everything({ botId: ben.id }).find((i) => i.file?.id === a.id)!.key;
    folders.change({ type: 'create', folder: folder('fld_mixes', ben.id, 'Mixes') });
    folders.change({ type: 'create', folder: folder('fld_old', ben.id, 'Old', 'fld_mixes'), keys: [key] });
    const at = folders.list().folders.findIndex((f) => f.id === 'fld_mixes');
    const gone = folders.change({ type: 'delete', id: 'fld_mixes' });
    expect(gone.dropped).toEqual([{ key, folderId: 'fld_old' }]);
    expect(gone.folders.some((f) => f.id === 'fld_mixes' || f.id === 'fld_old')).toBe(false);
    expect(everything({ botId: ben.id }).find((i) => i.key === key)?.folderId).toBeUndefined();
    const back = folders.change({ type: 'restore', folders: [{ folder: folder('fld_mixes', ben.id, 'Mixes'), at }, { folder: folder('fld_old', ben.id, 'Old', 'fld_mixes'), at: at + 1 }], placed: gone.dropped! });
    expect(back.folders.findIndex((f) => f.id === 'fld_mixes')).toBe(at);
    expect(everything({ folderId: 'fld_mixes' }).map((i) => i.key)).toEqual([key]);
  });

  it('nests five deep at most, and leaves out a removed bot\'s folders', async () => {
    const folders = core.services.libraryFolders;
    let parentId: string | null = null;
    for (let n = 1; n <= 5; n++) { folders.change({ type: 'create', folder: folder(`fld_l${n}`, ben.id, `Level ${n}`, parentId) }); parentId = `fld_l${n}`; }
    expect(() => folders.change({ type: 'create', folder: folder('fld_l6', ben.id, 'Level 6', parentId) })).toThrow();
    const gone = core.services.bots.create({ name: 'Gone', providerId: 'claude-code' });
    folders.change({ type: 'create', folder: folder('fld_gone', gone.id, 'Old') });
    await core.services.bots.delete(gone.id, false);
    expect(folders.list().folders.some((f) => f.id === 'fld_gone')).toBe(false);
  });
});

describe("a bot's Library folder tools", () => {
  it('lists its own folders by path and organizes them by path and file key, never reaching another bot\'s', () => {
    const cleo = core.services.bots.create({ name: 'Cleo', providerId: 'claude-code' });
    const t = core.services.threads.create({ botId: cleo.id, title: 'Trip' });
    const a = upload('beach.png', 'image/png', t.id);
    const b = upload('plan.md', 'text/markdown', t.id);
    core.services.threads.addMessage(message(t.id, 990, 'user', [{ type: 'file', file: a }, { type: 'file', file: b }]));
    const me = { botId: cleo.id, threadId: t.id };
    const tools = core.services.libraryTools;
    const key = (f: FileAttachment) => everything({ botId: cleo.id }).find((i) => i.file?.id === f.id)!.key;
    expect(tools.folders(me, {}).text).toContain('You have no Library folders yet.');
    expect(tools.organize(me, { action: 'create', folder: 'Trips/Goa', files: [key(a)] }).text).toBe('Made Trips/Goa, and put 1 file in it.');
    const listed = tools.folders(me, {}).text;
    expect(listed).toContain('Trips/Goa/');
    expect(listed).toContain(`${key(a)}: beach.png`);
    expect(listed).toContain(`${key(b)}: plan.md`);
    expect(tools.organize(me, { action: 'place', to: 'trips/goa', files: [key(b)] }).text).toBe('Put 1 file in Trips/Goa.');
    expect(tools.organize(me, { action: 'rename', folder: 'Trips/Goa', name: 'Goa 2026' }).text).toBe('Renamed Trips/Goa to Trips/Goa 2026.');
    expect(tools.organize(me, { action: 'move', folder: 'Trips/Goa 2026' }).text).toBe('Moved Goa 2026 to the top.');
    expect(tools.organize(me, { action: 'delete', folder: 'Trips' }).text).toBe('Deleted Trips. 0 files now in no folder; nothing changed on disk.');
    expect(tools.organize(me, { action: 'delete', folder: 'Goa 2026' }).text).toBe('Deleted Goa 2026. 2 files now in no folder; nothing changed on disk.');
    expect(() => tools.organize(me, { action: 'rename', folder: 'Nowhere', name: 'X' })).toThrow(/No folder "Nowhere"/);
    // another bot's files and folders stay out of reach
    const song = everything({ botId: ben.id })[0]!;
    expect(() => tools.organize(me, { action: 'place', to: 'Music', files: [song.key] })).toThrow('Only your own files go in your folders.');
    expect(() => tools.organize(me, { action: 'place', to: 'Music', files: ['msg_nope:0'] })).toThrow('A file key is not in the Library');
    expect(tools.folders(me, {}).text).not.toContain('Music');
    expect(tools.folders(me, {}).text).not.toContain('Mixes');
  });
});

describe("a workflow's outputs", () => {
  it('list apart, count for a bot only once in its folder, and leave the workflow\'s own chat out', () => {
    const w = core.services.workflows.create({ name: 'Morning brief', nodes: [], edges: [] });
    const run = core.services.threads.create({ botId: ada.id, title: 'Morning brief', workflow: { id: w.id, runId: 'wfr_1' } } as never);
    const old = core.services.threads.create({ botId: ada.id, title: 'Gone flow', workflow: { id: 'wf_gone', runId: 'wfr_2' } } as never);
    const builder = core.services.threads.create({ botId: ada.id, title: 'Morning brief', workflow: { id: w.id, runId: WORKFLOW_CHAT_RUN } } as never);
    const a = upload('brief.pdf', 'application/pdf', run.id);
    const b = upload('old.txt', 'text/plain', old.id);
    const c = upload('draft.md', 'text/markdown', builder.id);
    core.services.threads.addMessage(message(run.id, 1000, 'agent', [{ type: 'file', file: a }]));
    core.services.threads.addMessage(message(old.id, 1001, 'agent', [{ type: 'file', file: b }]));
    core.services.threads.addMessage(message(builder.id, 1002, 'agent', [{ type: 'file', file: c }]));
    const names = (q: LibraryQuery) => everything(q).map((i) => i.file?.name);
    const brief = everything({}).find((i) => i.file?.id === a.id)!;
    expect(brief.workflow).toEqual({ id: w.id, name: 'Morning brief' });
    expect(everything({}).find((i) => i.file?.id === b.id)?.workflow).toEqual({ id: 'wf_gone', name: 'Gone flow' });
    expect(everything({}).find((i) => i.file?.id === c.id)?.workflow).toBeUndefined();
    expect(names({ workflowId: w.id })).toEqual(['brief.pdf']);
    // not the bot's, not in Recent's held files, not in no folder
    expect(names({ botId: ada.id })).not.toContain('brief.pdf');
    expect(names({ botId: ada.id })).toContain('draft.md');
    expect(names({ held: true })).not.toContain('brief.pdf');
    expect(names({ unsorted: true })).not.toContain('brief.pdf');
    const before = core.services.search.libraryPlaces(0);
    expect(before.workflows).toEqual(expect.arrayContaining([{ workflowId: w.id, name: 'Morning brief', count: 1 }, { workflowId: 'wf_gone', name: 'Gone flow', count: 1 }]));
    // in one of the bot's folders it counts as the bot's
    core.services.libraryFolders.change({ type: 'create', folder: { id: 'fld_briefs', botId: ada.id, parentId: null, name: 'Briefs', createdAt: T0 }, keys: [brief.key] });
    expect(names({ botId: ada.id })).toContain('brief.pdf');
    expect(names({ held: true })).toContain('brief.pdf');
    expect(names({ folderId: 'fld_briefs' })).toEqual(['brief.pdf']);
    expect(names({ workflowId: w.id })).toEqual(['brief.pdf']);
    const after = core.services.search.libraryPlaces(0);
    expect(after.bots.find((x) => x.botId === ada.id)!.count).toBe(before.bots.find((x) => x.botId === ada.id)!.count + 1);
    expect(after.unsorted).toBe(before.unsorted);
    expect(after.total).toBe(before.total);
  });

  it("go in any bot's folders, and a bot's tools reach one only once it is in that bot's folder", () => {
    const w = core.services.workflows.create({ name: 'Digest', nodes: [], edges: [] });
    const run = core.services.threads.create({ botId: ada.id, title: 'Digest', workflow: { id: w.id, runId: 'wfr_9' } } as never);
    const a = upload('digest.md', 'text/markdown', run.id);
    core.services.threads.addMessage(message(run.id, 1010, 'agent', [{ type: 'file', file: a }]));
    const key = everything({ workflowId: w.id })[0]!.key;
    const folders = core.services.libraryFolders;
    folders.change({ type: 'create', folder: { id: 'fld_ben_reads', botId: ben.id, parentId: null, name: 'Reads', createdAt: T0 } });
    const me = { botId: ben.id, threadId: run.id };
    expect(() => core.services.libraryTools.organize(me, { action: 'place', to: 'Reads', files: [key] })).toThrow('Only your own files go in your folders.');
    folders.change({ type: 'place', keys: [key], folderId: 'fld_ben_reads' });
    expect(everything({ botId: ben.id }).map((i) => i.file?.name)).toContain('digest.md');
    expect(everything({ botId: ada.id }).map((i) => i.file?.name)).not.toContain('digest.md');
    expect(core.services.search.libraryPlaces(0).bots.find((x) => x.botId === ben.id)!.count).toBeGreaterThan(0);
    expect(core.services.libraryTools.organize(me, { action: 'place', to: 'Reads/Later', files: [key] }).text).toBe('Put 1 file in Reads/Later.');
    const ada2 = { botId: ada.id, threadId: run.id };
    expect(() => core.services.libraryTools.organize(ada2, { action: 'create', folder: 'Mine', files: [key] })).toThrow('Only your own files go in your folders.');
  });
});
