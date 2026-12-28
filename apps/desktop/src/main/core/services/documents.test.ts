/**
 * Documents and data for the bots: real files in the bot's outbox, handed over with a preview the Files list leaves
 * out; SQL over data files in a database that can't reach anything else; dashboards drawn in the chat as pages.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { strFromU8, unzipSync } from 'fflate';
import readXlsxFile from 'read-excel-file/node';
import type { Bot, Thread } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { chartSvg, niceTicks, PAGE_PALETTE } from '../documents/chart';
import { parseMarkdown } from '../documents/model';
import { slideLayout } from '../documents/slides';

let core: Core;
let root: string;
let bot: Bot;
let thread: Thread;
let printed: string[] = [];
const a = () => ({ threadId: thread.id, botId: bot.id });

const unzip = (path: string): Record<string, string> => {
  const files = unzipSync(new Uint8Array(readFileSync(path)));
  return Object.fromEntries(Object.entries(files).filter(([n]) => n.endsWith('.xml')).map(([n, b]) => [n, strFromU8(b)]));
};

beforeAll(async () => {
  // under the home folder: documents read pictures and data from there or the temp folder only
  root = mkdtempSync(join(homedir(), '.appubot-documents-test-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    printPdf: async (html) => { printed.push(html); return new TextEncoder().encode('%PDF-1.7 test'); },
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
  });
  await core.start();
  bot = core.services.bots.create({ name: 'Clerk', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
  thread = core.services.threads.chatFor(bot.id);
  mkdirSync(join(root, 'in'), { recursive: true });
  writeFileSync(join(root, 'in', 'sales.csv'), 'month,region,amount\n2026-01-01,North,120.5\n2026-01-01,South,80\n2026-02-01,North,140\n2026-02-01,South,95\n2026-03-01,North,160\n');
  writeFileSync(join(root, 'in', 'people.json'), JSON.stringify([{ name: 'Asha', team: 'North' }, { name: 'Ben', team: 'South' }]));
  // a 1×1 PNG
  writeFileSync(join(root, 'in', 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const lastParts = () => core.services.threads.messages(thread.id, { limit: 50 }).flatMap((m) => m.parts);

describe('documents', () => {
  const md = [
    '# Quarterly report',
    'Revenue grew **12%** with *steady* demand. See [the site](https://example.com).',
    '## Highlights',
    '- North led every month',
    '  - South caught up in March',
    '- [x] Budget approved',
    '| Region | Amount |',
    '| --- | ---: |',
    '| North | 420 |',
    '| South | 175 |',
    '```chart',
    JSON.stringify({ type: 'bar', title: 'By month', labels: ['Jan', 'Feb'], series: [{ name: 'North', values: [120, 140] }, { name: 'South', values: [80, 95] }] }),
    '```',
    '<!-- pagebreak -->',
    '> A quote on page two',
    `![dot](${'DOT'})`,
  ].join('\n');

  it('makes a Word file in the outbox and hands it over with a preview the Files list leaves out', async () => {
    const r = await core.services.documents.create(a(), { format: 'docx', title: 'Quarterly report', content: md.replace('DOT', join(root, 'in', 'dot.png')) });
    expect(r.path).toBe(join(bot.workspace, 'outbox', 'Quarterly report.docx'));
    expect(existsSync(r.path)).toBe(true);
    expect(r.file.preview).toBeTruthy();
    expect(r.skipped).toBeUndefined();
    const xml = unzip(r.path)['word/document.xml']!;
    expect(xml).toContain('Quarterly report');
    expect(xml).toContain('North led every month');
    expect(xml).toContain('A quote on page two');
    expect(xml).toContain('w:br w:type="page"');
    // no picture of a chart can be drawn here: its numbers go in as a table
    expect(xml).toContain('By month');
    const part = lastParts().at(-1);
    expect(part?.type === 'file' && part.file.preview).toBe(r.file.preview);
    const listed = core.services.files.list({ threadId: thread.id });
    expect(listed.map((f) => f.id)).toContain(r.file.id);
    expect(listed.map((f) => f.id)).not.toContain(r.file.preview);
    // a line height with no rule of its own cuts a picture to one line in LibreOffice
    const heights = unzip(r.path)['word/styles.xml']!.match(/<w:spacing [^>]*w:line=[^>]*>/g)!;
    expect(heights.filter((x) => !x.includes('w:lineRule="auto"'))).toEqual([]);
    // the preview is a page the chat can frame: paper the page's frame keeps as it is
    const preview = readFileSync(core.services.files.record(r.file.preview!)!.storedPath, 'utf8');
    expect(preview).toContain('data-appubot-keep');
    expect(preview).toContain('class="sheet"');
    expect(core.services.files.pageView(r.file.preview!).path).toMatch(/^\/pages\//);
  });

  it('prints a PDF from the same blocks, the chart drawn in, and names a second file apart from the first', async () => {
    printed = [];
    const r1 = await core.services.documents.create(a(), { format: 'pdf', title: 'Brief', content: 'Hello\n\n' + md.split('\n').slice(10, 13).join('\n') });
    const r2 = await core.services.documents.create(a(), { format: 'pdf', title: 'Brief', content: 'Again' });
    expect(r1.file.name).toBe('Brief.pdf');
    expect(r2.path.endsWith('Brief (2).pdf')).toBe(true);
    expect(readFileSync(r1.path, 'utf8')).toBe('%PDF-1.7 test');
    expect(printed[0]).toContain('<h1>Brief</h1>');
    expect(printed[0]).toContain('<svg');
    expect(printed[0]).not.toContain('<script');
  });

  it('lists the pictures it couldn\'t read and turns down a chart it can\'t read', async () => {
    const r = await core.services.documents.create(a(), { format: 'docx', title: 'Pics', content: '![x](/etc/hosts)\n\n![y](https://example.com/a.png)' });
    expect(r.skipped?.length).toBe(2);
    await expect(core.services.documents.create(a(), { format: 'pdf', title: 'Bad', content: '```chart\n{"type":"bar","labels":[]}\n```' })).rejects.toThrow(/Chart 1: series/);
    await expect(core.services.documents.create(a(), { format: 'pptx', title: 'No slides' })).rejects.toThrow(/slides/);
  });

  it('makes a PowerPoint deck: a title slide, text beside a chart, PowerPoint\'s own chart and notes', async () => {
    const r = await core.services.documents.create(a(), {
      format: 'pptx', title: 'Plan',
      slides: [
        { title: 'Plan for 2027', content: 'Growth and focus' },
        { title: 'Where we stand', content: '- Revenue up\n- Costs flat\n\n' + md.split('\n').slice(10, 13).join('\n'), notes: 'Say the number slowly' },
      ],
    });
    const files = unzip(r.path);
    expect(files['ppt/slides/slide1.xml']).toContain('Plan for 2027');
    expect(files['ppt/slides/slide2.xml']).toContain('Costs flat');
    expect(Object.keys(files).some((n) => n.startsWith('ppt/charts/chart'))).toBe(true);
    expect(Object.values(files).some((x) => x.includes('Say the number slowly'))).toBe(true);
    const preview = readFileSync(core.services.files.record(r.file.preview!)!.storedPath, 'utf8');
    expect(preview.match(/class="slide"/g)?.length).toBe(2);
  });

  it('makes an Excel workbook from rows and from a query over a file', async () => {
    const r = await core.services.documents.create(a(), {
      format: 'xlsx', title: 'Numbers',
      sheets: [
        { name: 'Typed', columns: ['Item', 'Qty', 'Total'], rows: [['Pens', 3, '=B2*2'], ['Ink', 5, null]] },
        { name: 'By region', sql: 'SELECT region, sum(amount) AS total FROM sales GROUP BY 1 ORDER BY 1' },
      ],
      data: { sales: join(root, 'in', 'sales.csv') },
    });
    const sheets = await readXlsxFile(r.path);
    expect(sheets.map((s) => s.sheet)).toEqual(['Typed', 'By region']);
    expect(sheets[0]!.data[1]!.slice(0, 2)).toEqual(['Pens', 3]);
    expect(sheets[1]!.data).toEqual([['region', 'total'], ['North', 420.5], ['South', 175]]);
    await expect(core.services.documents.create(a(), { format: 'xlsx', title: 'X', sheets: [{ name: 'Q', sql: 'SELECT 1' }] })).rejects.toThrow(/data/);
  });
});

describe('data', () => {
  const data = () => ({ sales: join(root, 'in', 'sales.csv'), people: join(root, 'in', 'people.json') });

  it('describes the files, then answers SQL over them', async () => {
    const d = await core.services.documents.query(a(), { data: data(), limit: 100 });
    expect(d.text).toContain('sales: 5 rows');
    expect(d.text).toContain('amount DOUBLE');
    expect(d.text).toContain('people: 2 rows');
    const q = await core.services.documents.query(a(), { data: data(), sql: 'SELECT region, count(*) AS n FROM sales GROUP BY 1 ORDER BY 1', limit: 100 });
    expect(q.text).toBe('region | n\nNorth | 3\nSouth | 2');
    const cut = await core.services.documents.query(a(), { data: data(), sql: 'SELECT * FROM range(10)', limit: 3 });
    expect(cut.text).toContain('(first 3 rows shown)');
  });

  it('reaches no other file once the tables are in', async () => {
    await expect(core.services.documents.query(a(), { data: data(), sql: "SELECT * FROM read_csv_auto('/etc/hosts')", limit: 10 })).rejects.toThrow(/disabled|Permission/i);
    await expect(core.services.documents.query(a(), { data: data(), sql: 'SET enable_external_access = true', limit: 10 })).rejects.toThrow(/locked/i);
    await expect(core.services.documents.query(a(), { data: { x: process.platform === 'win32' ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts' }, limit: 10 })).rejects.toThrow(/outside your home/);
  });

  it('keeps a print chart\'s font list inside its style attribute', async () => {
    const { chartSvg, PRINT_PALETTE } = await import('../documents/chart');
    const svg = chartSvg({ type: 'bar', labels: ['a'], series: [{ name: 'x', values: [1] }] } as never, { width: 200, height: 100, palette: PRINT_PALETTE });
    expect(svg.match(/style="[^"]*"/)?.[0]).toContain('font-size');
  });

  it('draws a dashboard in the chat as a page', async () => {
    const r = await core.services.documents.dashboard(a(), {
      title: 'Sales',
      data: data(),
      tiles: [
        { title: 'Total', sql: 'SELECT sum(amount) FROM sales', show: 'number', format: 'USD' },
        { title: 'By month', sql: 'SELECT month, region, sum(amount) FROM sales GROUP BY 1, 2 ORDER BY 1', show: 'line' },
        { title: 'Rows', sql: 'SELECT * FROM sales', show: 'table', width: 'half' },
      ],
    });
    expect(r.ok).toBe(true);
    const part = lastParts().at(-1);
    expect(part?.type).toBe('page');
    const html = readFileSync(core.services.files.record((part as { file: { id: string } }).file.id)!.storedPath, 'utf8');
    expect(html).toContain('$595.50');
    expect(html).toContain('<svg');
    expect(html).toContain('North');
    await expect(core.services.documents.dashboard(a(), { title: 'Bad', data: data(), tiles: [{ title: 'Oops', sql: 'SELECT region FROM sales', show: 'bar' }] })).rejects.toThrow(/Tile "Oops"/);
  });
});

describe('pieces', () => {
  it('reads Markdown into blocks', () => {
    const b = parseMarkdown('# T\n\npara **b**\n\n\\pagebreak\n\n- [ ] todo');
    expect(b.map((x) => x.kind)).toEqual(['heading', 'paragraph', 'pagebreak', 'list']);
  });

  it('steps an axis at round numbers', () => {
    expect(niceTicks(0, 95)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(-3, 7)).toEqual([-4, -2, 0, 2, 4, 6, 8]);
  });

  it('draws charts in the theme\'s colours, each mark with its tooltip', () => {
    for (const type of ['bar', 'line', 'area', 'pie', 'donut', 'scatter'] as const) {
      const svg = chartSvg({ type, labels: [1, 2, 3], series: [{ name: 'A', values: [1, null, 3] }, { name: 'B', values: [2, 2, 2] }] }, { width: 400, height: 200, palette: PAGE_PALETTE });
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('var(--c1)');
      expect(svg).toContain('<title>');
      expect(svg).not.toContain('NaN');
    }
  });

  it('lays a slide out: a title slide, text beside a picture', () => {
    expect(slideLayout({ title: 'Hi', blocks: parseMarkdown('A line') }).kind).toBe('title');
    const l = slideLayout({ blocks: parseMarkdown('# Numbers\n\n- one\n\n| a | b |\n|---|---|\n| 1 | 2 |') });
    expect(l.title?.text).toBe('Numbers');
    expect(l.text!.box.x + l.text!.box.w).toBeLessThan(l.visuals[0]!.box.x);
  });
});
