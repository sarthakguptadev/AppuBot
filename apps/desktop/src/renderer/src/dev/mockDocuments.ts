/**
 * The dev mock's documents and dashboard (`?thread=docs`): drawn by the same code the computer draws them with
 * (core/documents), framed like the gateway's pages (core/pageDocument), from in-memory pages (blob: URLs).
 */
import { dashboardHtml } from '../../../main/core/documents/dashboard';
import { documentPreviewHtml, sheetsPreviewHtml, slidesPreviewHtml } from '../../../main/core/documents/html';
import { parseMarkdown } from '../../../main/core/documents/model';
import type { Column, QueryResult } from '../../../main/core/documents/result';
import { pageDocument } from '../../../main/core/pageDocument';
import { dashboardPageHtml } from './mockDashboard';

export const MOCK_DOCS = {
  dashboard: 'f_docs_dash',
  pdf: 'f_docs_pdf', pdfView: 'f_docs_pdf_view',
  deck: 'f_docs_deck', deckView: 'f_docs_deck_view',
  book: 'f_docs_book', bookView: 'f_docs_book_view',
} as const;

const MONTHS = ['Jul', 'Aug', 'Sep'];
const REGIONS: Record<string, number[]> = { North: [612000, 655000, 701000], South: [488000, 502000, 566000], West: [402000, 431000, 463000] };
const col = (name: string, numeric: boolean, type = numeric ? 'DOUBLE' : 'VARCHAR'): Column => ({ name, type, numeric });
const result = (columns: Column[], rows: unknown[][]): QueryResult => ({ columns, rows, more: false });

const total = Object.values(REGIONS).flat().reduce((a, b) => a + b, 0);
const PRODUCTS = [['Cold brew, 1 L', 2140, 963000], ['Filter coffee, 500 g', 1870, 748000], ['Gift box', 640, 512000], ['Pour-over kit', 412, 371000], ['Mugs, set of 2', 690, 228000]];

function dashboard(): string {
  return dashboardHtml('Q3 sales', [
    { tile: { title: 'Revenue', sql: '', show: 'number', format: 'INR' }, result: result([col('revenue', true)], [[total]]) },
    { tile: { title: 'Orders', sql: '', show: 'number' }, result: result([col('orders', true, 'BIGINT')], [[5752]]) },
    { tile: { title: 'Average order', sql: '', show: 'number', format: 'INR' }, result: result([col('avg', true)], [[Math.round(total / 5752)]]) },
    {
      tile: { title: 'Revenue by month', sql: '', show: 'bar', stacked: true, format: 'INR' },
      result: result([col('month', false), col('region', false), col('revenue', true)], MONTHS.flatMap((m, i) => Object.entries(REGIONS).map(([r, v]) => [m, r, v[i]]))),
    },
    { tile: { title: 'Top products', sql: '', show: 'table', width: 'half', format: 'INR' }, result: result([col('Product', false), col('Orders', true, 'BIGINT'), col('Revenue', true)], PRODUCTS) },
    { tile: { title: 'By region', sql: '', show: 'donut', width: 'half', format: 'INR' }, result: result([col('region', false), col('revenue', true)], Object.entries(REGIONS).map(([r, v]) => [r, v.reduce((a, b) => a + b, 0)])) },
  ]);
}

const REPORT = [
  'Revenue for July to September came to **₹48.2 lakh**, up 14% on the quarter before. Every region grew, and September was the best month of the year so far.',
  '## Highlights',
  '- North stayed the biggest region, at 41% of revenue',
  '- South grew fastest in September (+13%)',
  '- Cold brew passed filter coffee as the best seller',
  '## Revenue by month',
  '```chart',
  JSON.stringify({ type: 'bar', labels: MONTHS, series: Object.entries(REGIONS).map(([name, values]) => ({ name, values })), format: 'INR' }),
  '```',
  '## Top products',
  '| Product | Orders | Revenue |',
  '| --- | ---: | ---: |',
  ...PRODUCTS.map(([p, o, r]) => `| ${p} | ${o} | ₹${(r as number).toLocaleString('en-IN')} |`),
  '## Next quarter',
  '1. Launch the festive gift box in October',
  '2. Restock pour-over kits before Diwali',
  '3. Open wholesale to two cafés in Pune',
].join('\n');

const SLIDES = [
  { title: 'Q3 sales review', content: 'Northwind Coffee · October 2026' },
  { title: 'Highlights', content: '- Revenue ₹48.2 lakh, up 14%\n- Every region grew\n- September: best month of the year\n- Cold brew is the new best seller' },
  { title: 'Revenue by month', content: 'North leads; South grew fastest in September.\n\n```chart\n' + JSON.stringify({ type: 'bar', labels: MONTHS, series: Object.entries(REGIONS).map(([name, values]) => ({ name, values })), stacked: true, format: 'INR' }) + '\n```' },
  { title: 'Next quarter', content: '1. Festive gift box in October\n2. Restock pour-over kits\n3. Wholesale to two cafés in Pune' },
];

const ORDERS = Array.from({ length: 40 }, (_, i) => {
  const [product, , revenue] = PRODUCTS[i % PRODUCTS.length]!;
  const region = Object.keys(REGIONS)[i % 3]!;
  return [`NW-${(10421 + i).toString()}`, new Date(Date.UTC(2026, 6 + Math.floor(i / 14), 1 + ((i * 3) % 28))), region, product, 1 + (i % 4), Math.round(((revenue as number) / 900) * (1 + (i % 4)))];
});

const PAGES: Record<string, () => string> = {
  [MOCK_DOCS.dashboard]: dashboard,
  [MOCK_DOCS.pdfView]: () => documentPreviewHtml('Q3 sales report', parseMarkdown(REPORT), new Map(), { font: null, landscape: false, office: false }),
  [MOCK_DOCS.deckView]: () => slidesPreviewHtml(SLIDES.map((s) => ({ title: s.title, blocks: parseMarkdown(s.content) })), new Map()),
  [MOCK_DOCS.bookView]: () => sheetsPreviewHtml([
    { name: 'Orders', columns: ['Order', 'Date', 'Region', 'Product', 'Qty', 'Total'], rows: ORDERS, total: ORDERS.length },
    { name: 'By region', columns: ['Region', 'Jul', 'Aug', 'Sep'], rows: Object.entries(REGIONS).map(([r, v]) => [r, ...v]), total: 3 },
  ]),
};

const urls = new Map<string, string>();

/** A mock page's frame URL (`files.pageView`'s path), or null for a page the mock has no drawing of. */
export function mockPageUrl(path: string, dark: boolean): string | null {
  const card = /^\/dashboard-pages\/([^?/]+)/.exec(path)?.[1];
  if (card) {
    const key = `${path}:${dark}`;
    const made = urls.get(key);
    if (made) return made;
    const html = dashboardPageHtml(card);
    if (html === null) return null;
    const url = URL.createObjectURL(new Blob([pageDocument(html, { id: `dashboard:${card}`, theme: dark ? 'dark' : 'light', beat: true })], { type: 'text/html' }));
    urls.set(key, url);
    return url;
  }
  const id = /^\/pages\/([^?/]+)/.exec(path)?.[1];
  const make = id ? PAGES[id] : undefined;
  if (!id || !make) return null;
  const key = `${id}:${dark}`;
  let url = urls.get(key);
  if (!url) {
    url = URL.createObjectURL(new Blob([pageDocument(make(), { id, theme: dark ? 'dark' : 'light' })], { type: 'text/html' }));
    urls.set(key, url);
  }
  return url;
}
