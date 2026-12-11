/**
 * Dev-only: the Library in the browser preview (`?main=library`): two weeks of pictures, clips, songs and documents
 * shared in Appu's and Ledger's chats, by you and by the bots, drawn as small pictures here. `&library=empty` has none,
 * `&library=error` fails to load, `&library=slow` takes a while, `&library=deny` won't delete or save. Appu's and
 * Ledger's files sit in a few folders.
 */
import { ANY_BOT, FolderChangeRefused, LibraryQuerySchema, changeFolders, type LibraryFolder, type LibraryPlacement, type FileAttachment, type LibraryItem, type LibraryKind, type LibraryType } from '@appubot/protocol';
import { libraryType } from '@appubot/chat-core';
import type { Handlers } from './mockHandlers';
import { DAY, HOUR, IDS, MIN, T0 } from './mockIds';
import { GatewayError } from '../lib/gateway';

type LibraryHandlers = Pick<Handlers, 'files.library' | 'files.libraryPlaces' | 'files.picture' | 'files.delete' | 'files.saveToDownloads' | 'files.folders' | 'files.folderChange'>;

const svg = (body: string, w = 800, h = 600) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`)}`;
const grad = (id: string, a: string, b: string, vertical = true) => `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

/** small pictures that read as photos and screenshots */
const PICTURES = {
  beach: svg(`<defs>${grad('s', '#ff9a62', '#ffd3a5')}${grad('w', '#2d7fb8', '#0f4c75')}</defs><rect width="800" height="600" fill="url(#s)"/><circle cx="560" cy="330" r="70" fill="#fff4d6"/><rect y="340" width="800" height="160" fill="url(#w)"/><path d="M0 500 Q200 470 400 495 T800 490 V600 H0Z" fill="#f2d3a2"/><path d="M0 360 H800" stroke="#ffe6c4" stroke-width="3" opacity=".6"/>`),
  hills: svg(`<defs>${grad('s', '#a9d6f5', '#e8f4fb')}</defs><rect width="800" height="600" fill="url(#s)"/><path d="M0 380 L180 220 L330 340 L470 180 L640 330 L800 250 V600 H0Z" fill="#6a8caf"/><path d="M0 450 Q200 360 400 430 T800 410 V600 H0Z" fill="#4f9a6b"/><path d="M0 520 Q250 470 500 515 T800 500 V600 H0Z" fill="#3c7d55"/>`),
  city: svg(`<defs>${grad('s', '#151a3a', '#3b2c63')}</defs><rect width="800" height="600" fill="url(#s)"/><g fill="#0c0f24"><rect x="40" y="300" width="90" height="300"/><rect x="150" y="220" width="70" height="380"/><rect x="240" y="340" width="110" height="260"/><rect x="370" y="180" width="80" height="420"/><rect x="470" y="280" width="120" height="320"/><rect x="610" y="240" width="70" height="360"/><rect x="700" y="330" width="80" height="270"/></g><g fill="#ffd27a" opacity=".85"><rect x="165" y="250" width="8" height="10"/><rect x="190" y="290" width="8" height="10"/><rect x="390" y="210" width="8" height="10"/><rect x="420" y="260" width="8" height="10"/><rect x="500" y="320" width="8" height="10"/><rect x="540" y="360" width="8" height="10"/><rect x="630" y="280" width="8" height="10"/><rect x="60" y="340" width="8" height="10"/></g><circle cx="640" cy="110" r="36" fill="#f3efe0"/>`),
  sheet: svg(`<rect width="800" height="600" fill="#f7f7f5"/><rect width="800" height="44" fill="#e9e9e6"/><circle cx="24" cy="22" r="6" fill="#ff5f57"/><circle cx="44" cy="22" r="6" fill="#febc2e"/><circle cx="64" cy="22" r="6" fill="#28c840"/><rect x="0" y="44" width="800" height="36" fill="#1f8f55"/>${Array.from({ length: 12 }, (_, r) => `<rect x="0" y="${80 + r * 40}" width="800" height="40" fill="${r % 2 ? '#ffffff' : '#f1f5f2'}"/>${[0, 1, 2, 3].map((c) => `<rect x="${24 + c * 190}" y="${94 + r * 40}" width="${c === 0 ? 140 : 90}" height="10" rx="5" fill="${c === 3 && r % 3 === 0 ? '#e0533d' : '#9aa3a0'}"/>`).join('')}`).join('')}`),
  chart: svg(`<rect width="800" height="600" fill="#ffffff"/><rect x="40" y="40" width="200" height="16" rx="8" fill="#2b2b2b"/><rect x="40" y="70" width="120" height="10" rx="5" fill="#b9b9b9"/>${[220, 300, 260, 360, 330, 420, 470, 440, 520].map((h, i) => `<rect x="${70 + i * 76}" y="${560 - h}" width="44" height="${h}" rx="10" fill="${i === 8 ? '#556adc' : '#c9d0f5'}"/>`).join('')}`),
  receipt: svg(`<rect width="800" height="600" fill="#cdb79e"/><g transform="rotate(-6 400 300)"><rect x="270" y="40" width="260" height="520" fill="#fffdf7"/>${Array.from({ length: 14 }, (_, r) => `<rect x="295" y="${90 + r * 30}" width="${r % 4 === 0 ? 120 : 150}" height="8" rx="4" fill="#c4bdb0"/><rect x="465" y="${90 + r * 30}" width="40" height="8" rx="4" fill="#c4bdb0"/>`).join('')}<rect x="295" y="520" width="210" height="12" rx="6" fill="#5e574c"/></g>`),
  cat: svg(`<defs>${grad('s', '#f3e7da', '#e2cdb6')}</defs><rect width="800" height="600" fill="url(#s)"/><ellipse cx="400" cy="420" rx="190" ry="120" fill="#6b5a4b"/><circle cx="400" cy="280" r="110" fill="#7a6857"/><path d="M310 210 L330 120 L380 190Z M490 210 L470 120 L420 190Z" fill="#7a6857"/><circle cx="360" cy="280" r="14" fill="#2c2620"/><circle cx="440" cy="280" r="14" fill="#2c2620"/><path d="M388 318 Q400 330 412 318" stroke="#2c2620" stroke-width="5" fill="none"/>`),
  whiteboard: svg(`<rect width="800" height="600" fill="#e8e9ec"/><rect x="60" y="60" width="680" height="480" rx="10" fill="#ffffff" stroke="#c9ccd3" stroke-width="6"/><rect x="110" y="120" width="160" height="80" rx="14" fill="none" stroke="#556adc" stroke-width="5"/><rect x="330" y="120" width="160" height="80" rx="14" fill="none" stroke="#ee7944" stroke-width="5"/><rect x="550" y="120" width="140" height="80" rx="14" fill="none" stroke="#1f8f55" stroke-width="5"/><path d="M270 160 H330 M490 160 H550" stroke="#444" stroke-width="5"/><path d="M190 200 Q240 380 420 330 T620 420" stroke="#444" stroke-width="5" fill="none" stroke-dasharray="14 10"/>`),
  phone: svg(`<rect width="600" height="1000" fill="#101418"/><rect x="40" y="90" width="520" height="120" rx="28" fill="#1f2a33"/><rect x="70" y="125" width="260" height="18" rx="9" fill="#e9eef2"/><rect x="70" y="160" width="180" height="14" rx="7" fill="#7f8d98"/>${[0, 1, 2, 3, 4].map((r) => `<rect x="40" y="${250 + r * 140}" width="520" height="116" rx="24" fill="${r === 1 ? '#2b6cdf' : '#1a222a'}"/><circle cx="100" cy="${308 + r * 140}" r="26" fill="${r === 1 ? '#ffffff' : '#3a4651'}"/><rect x="146" y="${292 + r * 140}" width="${200 + (r % 3) * 60}" height="14" rx="7" fill="#e9eef2"/><rect x="146" y="${318 + r * 140}" width="140" height="12" rx="6" fill="#7f8d98"/>`).join('')}`, 600, 1000),
  pano: svg(`<defs>${grad('s', '#ffcf9f', '#ff8f70')}</defs><rect width="1200" height="480" fill="url(#s)"/><path d="M0 300 L160 210 L300 280 L470 170 L640 260 L820 190 L1000 270 L1200 220 V480 H0Z" fill="#7a4a6b"/><path d="M0 380 Q300 320 600 370 T1200 360 V480 H0Z" fill="#4b2d4f"/><circle cx="930" cy="150" r="46" fill="#fff1d6"/>`, 1200, 480),
} as const;

/** a picture kept in its message, by item key (`files.picture`) */
const pictureType = (name: string) => (/\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'image/svg+xml');
/** a sample picture of the Library's, as a file */
export const mockPicture = (name: keyof typeof PICTURES, title: string): FileAttachment => file(`f_lib_${name}`, title, pictureType(title), 180_000, PICTURES[name]);
const KEPT: Record<string, keyof typeof PICTURES> = {};

const file = (id: string, name: string, mimeType: string, size: number, url = `/files/${id}`, caption?: string): FileAttachment => ({ id, name, mimeType, size, url, path: `/Users/you/AppuBot/files/${name}`, ...(caption ? { caption } : {}) });

function seed(): LibraryItem[] {
  let n = 0;
  const out: LibraryItem[] = [];
  const add = (at: number, from: 'you' | 'bot', botId: string, threadId: string, kind: LibraryKind, part: Pick<LibraryItem, 'file' | 'picture' | 'link'>, pictureName?: keyof typeof PICTURES) => {
    const messageId = `msg_lib_${n++}`;
    const key = `${messageId}:0`;
    if (pictureName) KEPT[key] = pictureName;
    out.push({ key, threadId, botId, messageId, part: 0, from, kind, createdAt: T0 - at, ...part });
  };
  const pic = (name: keyof typeof PICTURES, title: string, caption?: string) => file(`f_lib_${name}`, title, pictureType(title), 180_000, PICTURES[name], caption);
  const kept = { picture: { mimeType: 'image/svg+xml' } };
  // today
  add(25 * MIN, 'bot', IDS.appu, IDS.main, 'image', { file: pic('sheet', 'numbers-invoices.png', 'Invoices sheet after the update') });
  add(40 * MIN, 'you', IDS.appu, IDS.main, 'image', kept, 'receipt');
  add(2 * HOUR, 'bot', IDS.ledger, IDS.ledgerChat, 'file', { file: file('f_lib_gst', 'GSTR-1 November.pdf', 'application/pdf', 182_400) });
  add(3 * HOUR, 'bot', IDS.appu, IDS.main, 'image', { file: pic('chart', 'signups-week.png') });
  add(3 * HOUR + 20 * MIN, 'bot', IDS.appu, IDS.main, 'file', { file: file('f_lib_py', 'signups.py', 'text/x-python', 2_310) });
  add(3 * HOUR + 40 * MIN, 'you', IDS.appu, IDS.main, 'image', { file: pic('phone', 'Screenshot 2026-12-11.png') });
  add(4 * HOUR, 'you', IDS.ledger, IDS.ledgerChat, 'file', { file: file('f_lib_exp', 'expenses-nov.csv', 'text/csv', 12_840) });
  // yesterday
  add(DAY + 2 * HOUR, 'you', IDS.appu, IDS.appuGoa, 'image', kept, 'beach');
  add(DAY + 2 * HOUR + 4 * MIN, 'you', IDS.appu, IDS.appuGoa, 'image', kept, 'hills');
  add(DAY + 2 * HOUR + 30 * MIN, 'bot', IDS.appu, IDS.appuGoa, 'image', { file: pic('pano', 'Baga panorama.jpg') });
  add(DAY + 3 * HOUR, 'bot', IDS.appu, IDS.appuGoa, 'video', { file: file('f_lib_clip', 'Baga sunset.mp4', 'video/mp4', 8_400_000) });
  add(DAY + 5 * HOUR, 'bot', IDS.appu, IDS.appuGoa, 'file', { file: file('f_lib_itin', 'goa-itinerary.md', 'text/markdown', 3_108) });
  add(DAY + 5 * HOUR + 30 * MIN, 'bot', IDS.appu, IDS.main, 'file', { link: { url: 'https://www.goa-tourism.com/files/goa-travel-guide-2026.pdf', name: 'Goa travel guide' } });
  add(DAY + 6 * HOUR, 'bot', IDS.appu, IDS.main, 'audio', { file: file('f_lib_reply', 'Morning digest.ogg', 'audio/ogg', 44_120) });
  // earlier
  add(3 * DAY, 'you', IDS.appu, IDS.appuScreens, 'image', kept, 'whiteboard');
  add(3 * DAY + HOUR, 'bot', IDS.appu, IDS.appuScreens, 'image', { file: pic('city', 'desktop-wallpaper.png') });
  add(3 * DAY + 2 * HOUR, 'you', IDS.appu, IDS.appuDaily, 'image', kept, 'cat');
  add(6 * DAY, 'bot', IDS.ledger, IDS.ledgerChat, 'file', { file: file('f_lib_inv', 'Invoice-Acme-0042.pdf', 'application/pdf', 48_213) });
  add(6 * DAY + 30 * MIN, 'bot', IDS.ledger, IDS.ledgerChat, 'file', { file: file('f_lib_zip', 'Receipts November.zip', 'application/zip', 2_480_000) });
  add(6 * DAY + HOUR, 'bot', IDS.ledger, IDS.ledgerChat, 'file', { file: file('f_lib_q3', 'Q3 summary.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 96_500) });
  add(9 * DAY, 'you', IDS.appu, IDS.appuDaily, 'image', { file: pic('beach', 'IMG_2041.jpg') });
  add(9 * DAY + HOUR, 'you', IDS.appu, IDS.appuDaily, 'image', { file: pic('hills', 'IMG_2044.jpg') });
  add(9 * DAY + 2 * HOUR, 'bot', IDS.appu, IDS.appuDaily, 'file', { file: file('f_lib_contract', 'Lease renewal 2027.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 64_200) });
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function createLibraryHandlers(mode: string | null): LibraryHandlers {
  let all = mode === 'empty' ? [] : seed();
  const typeOf = (i: LibraryItem): LibraryType => libraryType({ kind: i.kind, name: i.file?.name ?? i.link?.url ?? '', ...(i.file ? { mimeType: i.file.mimeType } : {}) });
  let folders: LibraryFolder[] = [];
  const placed = new Map<string, string>();
  let n = 0;
  let rev = 1;
  const folder = (name: string, of: string, parentId: string | null = null, files: string[] = []): string => {
    const botId = all.find((i) => (i.file?.name ?? i.link?.name) === of)?.botId;
    if (!botId) return '';
    const id = `fld_mock_${++n}`;
    folders.push({ id, botId, parentId, name, createdAt: T0 - n * HOUR });
    for (const name of files) { const i = all.find((x) => (x.file?.name ?? x.link?.name) === name); if (i?.botId === botId) placed.set(i.key, id); }
    return id;
  };
  if (all.length) {
    const goa = folder('Goa trip', 'goa-itinerary.md', null, ['goa-itinerary.md', 'Baga panorama.jpg']);
    if (goa) folder('Beaches', 'goa-itinerary.md', goa, ['Baga sunset.mp4']);
    folder('Signups', 'signups.py', null, ['signups.py', 'signups-week.png']);
    folder('Tax', 'GSTR-1 November.pdf', null, ['GSTR-1 November.pdf', 'expenses-nov.csv']);
  }
  const subtree = (id: string): Set<string> => {
    const out = new Set([id]);
    for (let grew = true; grew;) { grew = false; for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; } }
    return out;
  };
  const withFolder = (i: LibraryItem): LibraryItem => (placed.has(i.key) ? { ...i, folderId: placed.get(i.key)! } : i);
  const listFolders = () => ({
    rev,
    folders,
    stats: Object.fromEntries(folders.map((f) => {
      const ids = subtree(f.id);
      const mine = all.filter((i) => ids.has(placed.get(i.key) ?? ''));
      return [f.id, { count: mine.length, ...(mine.length ? { latest: mine[0]!.createdAt } : {}), peek: mine.slice(0, 3).map(withFolder) }];
    })),
  });
  return {
    'files.library': async (p) => {
      if (mode === 'slow') await new Promise((r) => setTimeout(r, 60_000));
      if (mode === 'error') throw new GatewayError('unavailable', 'The computer could not read its chats');
      const q = LibraryQuerySchema.parse(p ?? {});
      const words = (q.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const inside = q.folderId ? subtree(q.folderId) : null;
      const matched = all.filter((i) => (!q.from || i.from === q.from) && (!q.botId || i.botId === q.botId) && (!q.kinds?.length || q.kinds.includes(i.kind))
        && (!inside || inside.has(placed.get(i.key) ?? '')) && (!q.unsorted || !placed.has(i.key))
        && (q.since === undefined || i.createdAt >= q.since) && (q.until === undefined || i.createdAt < q.until)
        && words.every((w) => `${i.file?.name ?? i.link?.name ?? ''} ${i.file?.caption ?? ''}`.toLowerCase().includes(w)));
      const counts: Partial<Record<LibraryType, number>> = {};
      for (const i of matched) counts[typeOf(i)] = (counts[typeOf(i)] ?? 0) + 1;
      const hits = q.types?.length ? matched.filter((i) => q.types!.includes(typeOf(i))) : matched;
      const start = q.cursor ? Number(q.cursor) : 0;
      const items = hits.slice(start, start + q.limit).map(withFolder);
      return { items, ...(start + q.limit < hits.length ? { cursor: String(start + q.limit) } : {}), indexing: false, ...(q.cursor ? {} : { counts }) };
    },
    'files.libraryPlaces': async (p) => {
      if (mode === 'slow') await new Promise((r) => setTimeout(r, 60_000));
      const bots = new Map<string, { botId: string; count: number; latest: number }>();
      for (const i of all) {
        const b = bots.get(i.botId) ?? { botId: i.botId, count: 0, latest: 0 };
        b.count++;
        b.latest = Math.max(b.latest, i.createdAt);
        bots.set(i.botId, b);
      }
      return { total: all.length, recent: all.filter((i) => i.createdAt >= p.recentSince).length, bots: [...bots.values()].sort((a, b) => b.latest - a.latest), unsorted: all.filter((i) => !placed.has(i.key)).length };
    },
    'files.folders': () => listFolders(),
    'files.folderChange': async (p) => {
      await new Promise((r) => setTimeout(r, 150));
      if (mode === 'deny') throw new GatewayError('forbidden', 'No');
      const c = p.change;
      const bots = new Set([...Object.values(IDS), ...all.map((i) => i.botId)]);
      const before = { folders, placed: Object.fromEntries(placed) };
      let after;
      try {
        after = changeFolders(before, c, { bots, botOf: (k) => { const i = all.find((x) => x.key === k); return i?.workflow ? ANY_BOT : i?.botId; } });
      } catch (e) {
        if (e instanceof FolderChangeRefused) throw new GatewayError(e.why === 'folder' || e.why === 'file' || e.why === 'bot' ? 'not_found' : 'limit', e.message);
        throw e;
      }
      let dropped: LibraryPlacement[] | undefined;
      if (c.type === 'delete') {
        const gone = subtree(c.id);
        dropped = [...placed].filter(([, f]) => gone.has(f)).map(([key, folderId]) => ({ key, folderId }));
      }
      if (after !== before) {
        rev += 1;
        folders = after.folders;
        placed.clear();
        for (const [k, f] of Object.entries(after.placed ?? {})) placed.set(k, f);
      }
      return { ...listFolders(), ...(dropped ? { dropped } : {}) };
    },
    'files.delete': async (p) => {
      await new Promise((r) => setTimeout(r, 250));
      const known = new Set(all.flatMap((i) => (i.file ? [i.file.id] : [])));
      const deleted = p.ids.filter((id) => known.has(id) && mode !== 'deny');
      all = all.filter((i) => !i.file || !deleted.includes(i.file.id));
      return { deleted, failed: p.ids.filter((id) => !deleted.includes(id)) };
    },
    'files.saveToDownloads': async (p) => {
      await new Promise((r) => setTimeout(r, 200));
      const f = all.find((i) => i.file?.id === p.id)?.file;
      if (!f || mode === 'deny') throw new GatewayError('not_found', 'File not found');
      return { path: `/Users/you/Downloads/${f.name}` };
    },
    'files.picture': (p) => {
      const name = KEPT[`${p.messageId}:${p.part}`];
      if (!name) throw new GatewayError('not_found', 'Picture not found');
      return { mimeType: 'image/svg+xml', data: btoa(decodeURIComponent(PICTURES[name].split(',')[1]!)) };
    },
  };
}

/** A one-page PDF with a heading and a few lines (the viewer's preview of the Library's PDFs). */
function samplePdf(title: string, lines: string[]): string {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const text = [`BT /F1 22 Tf 56 760 Td (${esc(title)}) Tj ET`, ...lines.map((l, i) => `BT /F1 12 Tf 56 ${720 - i * 20} Td (${esc(l)}) Tj ET`)].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return `data:application/pdf;base64,${btoa(out)}`;
}

const SAMPLE_PY = `"""Weekly sign-ups from the CSV export, by source."""
import csv
from collections import Counter
from datetime import date, timedelta


def week_of(day: date) -> date:
    return day - timedelta(days=day.weekday())


def signups(path: str) -> dict[date, Counter]:
    weeks: dict[date, Counter] = {}
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            day = date.fromisoformat(row["created_at"][:10])
            weeks.setdefault(week_of(day), Counter())[row["source"]] += 1
    return weeks


if __name__ == "__main__":
    for week, sources in sorted(signups("signups.csv").items()):
        total = sum(sources.values())
        top = ", ".join(f"{s} {n}" for s, n in sources.most_common(3))
        print(f"{week:%d %b}  {total:>4}  {top}")
`;

const SAMPLE_MD = `# Goa, 18 to 21 December

A slow four days: beaches in the north, Panjim's old quarter, a quiet last morning in the south.

## Day 1: North
- Land at Mopa around noon, check in near **Assagao**
- Sunset at Vagator, dinner at Gunpowder

## Day 2: Beaches
- Ashwem and Mandrem in the morning
- Afternoon nap, then the night market in Arpora

## Day 3: Panjim
- Walk Fontainhas, coffee at Café Bodega
- Feni tasting at 5 pm (booked)

## Day 4: South
- Palolem at sunrise
- Fly out 4:40 pm

| Day | Stay | Paid |
|---|---|---|
| 1 to 3 | Assagao villa | Yes |
| 3 to 4 | Palolem huts | On arrival |
`;

const SAMPLE_CSV = `Date,Item,Category,Amount (₹)
2026-11-02,Cloud hosting,Software,4200
2026-11-03,Team lunch,Meals,3150
2026-11-06,Train to Pune,Travel,1890
2026-11-09,Design tool,Software,1650
2026-11-12,Office snacks,Meals,840
2026-11-15,Cab to airport,Travel,1120
2026-11-21,Domain renewal,Software,999
2026-11-27,Client dinner,Meals,5400
`;

/** The Library's sample files' contents for the web preview's viewer (null: the generic placeholder). */
export function librarySample(url: string): string | null {
  const id = url.split('/').pop() ?? '';
  const text = (s: string, type = 'text/plain') => `data:${type};charset=utf-8,${encodeURIComponent(s)}`;
  if (id === 'f_lib_py') return text(SAMPLE_PY);
  if (id === 'f_lib_itin') return text(SAMPLE_MD, 'text/markdown');
  if (id === 'f_lib_exp') return text(SAMPLE_CSV, 'text/csv');
  if (id === 'f_lib_gst') return samplePdf('GSTR-1, November 2026', ['Outward supplies: 42 invoices', 'Taxable value: 18,40,500', 'IGST: 1,12,300   CGST: 1,09,560   SGST: 1,09,560', 'Filed on 11 December 2026']);
  if (id === 'f_lib_inv') return samplePdf('Invoice ACME-0042', ['Acme Traders, Bengaluru', 'Consulting, November: 48,000', 'GST 18%: 8,640', 'Total due: 56,640']);
  return null;
}
