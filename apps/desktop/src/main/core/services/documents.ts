/**
 * Documents and data for the bots (`create_document`, `query_data`, `show_dashboard`): real PDF, Word, Excel and
 * PowerPoint files saved in the bot's `outbox/` and handed to the user with a preview of how they look (a page the
 * chat draws, kept apart from the Files list), SQL over the user's data files, and dashboards drawn in the chat.
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DashboardParams, DataQueryParams, DocumentParams, MethodResult } from '@appubot/protocol';
import type { AgentContext } from '../auth';
import type { CoreCtx } from '../context';
import { RpcError } from '../util';
import { userFilesOf } from '../userFiles';
import { dashboardHtml, TILE_ROWS, TileError } from '../documents/dashboard';
import { DataSession, resultText } from '../documents/data';
import { writeDocx } from '../documents/docx';
import { documentPreviewHtml, printHtml, sheetName, sheetsPreviewHtml, slidesPreviewHtml, type SheetView } from '../documents/html';
import { DocumentInputError, imageSources, parseMarkdown, type Block, type LoadedImage } from '../documents/model';
import { writePptx } from '../documents/pptx';
import type { SlideModel } from '../documents/slides';
import { writeXlsx } from '../documents/xlsx';
import { safeName, uniquePath } from './files';

/** a picture bigger than this stays out of a document */
const IMAGE_MAX = 25 * 1024 * 1024;
/** rows a sheet made from a query takes at most */
const SHEET_ROWS = 200_000;

const invalid = (message: string) => new RpcError('invalid_params', message);

/** A PNG's, JPEG's, GIF's or WebP's size from its first bytes, or null when it is none of those. */
export function imageSize(b: Buffer): { width: number; height: number; mime: string } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), mime: 'image/png' };
  if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8), mime: 'image/gif' };
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3), mime: 'image/webp' };
    if (kind === 'VP8L') { const bits = b.readUInt32LE(21); return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff), mime: 'image/webp' }; }
    if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff, mime: 'image/webp' };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5), mime: 'image/jpeg' };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

export class DocumentsService {
  constructor(private ctx: CoreCtx) {}

  /** The pictures a document names, read from this computer (home or temp folder); what can't be is listed in `skipped`. */
  private images(sources: string[], skipped: string[]): Map<string, LoadedImage> {
    const out = new Map<string, LoadedImage>();
    for (const src of sources) {
      try {
        if (/^(https?:|data:)/i.test(src)) throw new Error('only pictures on this computer');
        const path = this.ctx.s.files.checkDeliverablePath(src.startsWith('file://') ? decodeURIComponent(src.slice(7)) : src);
        if (statSync(path).size > IMAGE_MAX) throw new Error('larger than 25 MB');
        const data = userFilesOf(this.ctx.deps).readSync(path);
        const size = imageSize(data);
        if (!size) throw new Error('not a PNG, JPEG, GIF or WebP picture');
        out.set(src, { data, ...size });
      } catch (e) {
        skipped.push(`${src} (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    return out;
  }

  private async session<T>(sources: DataQueryParams['data'], use: (s: DataSession) => Promise<T>): Promise<T> {
    const s = await DataSession.open(sources, (p) => this.ctx.s.files.checkDeliverablePath(p), userFilesOf(this.ctx.deps));
    try { return await use(s); } finally { s.close(); }
  }

  async create(a: AgentContext, p: DocumentParams): Promise<MethodResult<'agent.createDocument'>> {
    const { files, threads, bots } = this.ctx.s;
    threads.require(a.threadId);
    const bot = bots.require(a.botId);
    const title = p.title.trim();
    const landscape = !!p.landscape;
    const skipped: string[] = [];
    let bytes: Buffer;
    let preview: string;
    try {
      if (p.format === 'pdf' || p.format === 'docx') {
        if (!p.content?.trim()) throw invalid('A PDF or Word file needs `content`: the document as Markdown.');
        const blocks = parseMarkdown(p.content);
        const images = this.images(imageSources(blocks), skipped);
        if (p.format === 'pdf') {
          const print = this.ctx.deps.printPdf;
          if (!print) throw new RpcError('unavailable', 'PDF files can\'t be made on this computer yet: make a Word file (docx) instead.');
          const font = this.ctx.deps.pageFont?.() ?? null;
          bytes = Buffer.from(await print(printHtml(title, blocks, images, { font, landscape }), { landscape }));
          preview = documentPreviewHtml(title, blocks, images, { font, landscape, office: false });
        } else {
          bytes = await writeDocx(title, blocks, images, { landscape, ...(this.ctx.deps.svgToPng ? { svgToPng: this.ctx.deps.svgToPng } : {}) });
          preview = documentPreviewHtml(title, blocks, images, { font: null, landscape, office: true });
        }
      } else if (p.format === 'pptx') {
        if (!p.slides?.length) throw invalid('A PowerPoint file needs `slides`.');
        const slides: SlideModel[] = p.slides.map((s) => ({ ...(s.title ? { title: s.title } : {}), blocks: s.content ? parseMarkdown(s.content) : [], ...(s.notes ? { notes: s.notes } : {}) }));
        const images = this.images(imageSources(slides.flatMap((s): Block[] => s.blocks)), skipped);
        bytes = await writePptx(title, slides, images);
        preview = slidesPreviewHtml(slides, images);
      } else {
        if (!p.sheets?.length) throw invalid('An Excel file needs `sheets`.');
        const sheets = p.sheets;
        const fromData = sheets.some((s) => s.sql);
        if (fromData && !p.data) throw invalid('A sheet made from `sql` needs `data`: the files its query reads.');
        const views = fromData
          ? await this.session(p.data!, (session) => Promise.all(sheets.map(async (s, i) => this.sheetView(s, i, session))))
          : await Promise.all(sheets.map((s, i) => this.sheetView(s, i, null)));
        bytes = await writeXlsx(views);
        preview = sheetsPreviewHtml(views);
      }
    } catch (e) {
      if (e instanceof DocumentInputError) throw invalid(e.message);
      throw e;
    }
    const dir = join(bot.workspace, 'outbox');
    mkdirSync(dir, { recursive: true });
    const stem = (p.name?.trim() || title).replace(/\.(pdf|docx|xlsx|pptx)$/i, '');
    const path = uniquePath(dir, safeName(`${stem}.${p.format}`));
    writeFileSync(path, bytes);
    const page = files.storePage(title, preview, a.threadId, { hidden: true });
    const file = files.sendToDevices(path, undefined, a.threadId, { preview: page.id });
    return { file, path, ...(skipped.length ? { skipped } : {}) };
  }

  private async sheetView(s: NonNullable<DocumentParams['sheets']>[number], i: number, session: DataSession | null): Promise<SheetView> {
    const name = sheetName(s, i);
    if (s.sql && session) {
      const r = await session.query(s.sql, SHEET_ROWS).catch((e: Error) => { throw invalid(`Sheet "${name}": ${e.message}`); });
      return { name, columns: r.columns.map((c) => c.name), rows: r.rows, total: r.rows.length };
    }
    const rows = s.rows ?? [];
    return { name, columns: s.columns ?? [], rows, total: rows.length };
  }

  /** SQL over data files, as text a bot reads; without `sql`, what is in each file. */
  async query(a: AgentContext, p: DataQueryParams): Promise<MethodResult<'agent.queryData'>> {
    this.ctx.s.threads.require(a.threadId);
    return this.session(p.data, async (s) => ({ text: p.sql ? resultText(await s.query(p.sql, p.limit)) : await s.describe() }));
  }

  /** A dashboard drawn in the chat as a page (a `page` part, like `show_page`'s), kept in Files. */
  async dashboard(a: AgentContext, p: DashboardParams): Promise<MethodResult<'agent.showDashboard'>> {
    this.ctx.s.threads.require(a.threadId);
    const title = p.title.trim();
    const html = await this.session(p.data, async (s) => {
      const tiles = [];
      for (const tile of p.tiles) {
        try {
          const kind = tile.show === 'number' || tile.show === 'table' ? tile.show : 'chart';
          const result = await s.query(tile.sql, TILE_ROWS[kind]);
          tiles.push({ tile, result });
        } catch (e) {
          throw invalid(`Tile "${tile.title}": ${(e as Error).message}`);
        }
      }
      try {
        return dashboardHtml(title, tiles);
      } catch (e) {
        if (e instanceof TileError) throw invalid(e.message);
        throw e;
      }
    });
    const file = this.ctx.s.files.storePage(title, html, a.threadId);
    const { messageId } = this.ctx.s.chat.appendPart(a.threadId, { type: 'page', title, file });
    this.ctx.s.channels.fileSent(messageId, file);
    return { ok: true, bytes: file.size };
  }
}
