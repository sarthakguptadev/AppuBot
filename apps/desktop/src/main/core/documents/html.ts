/**
 * Documents as HTML: the page a PDF is printed from, and the previews the chat shows of every file AppuBot makes (a
 * document's pages, a deck's slides, a workbook's sheets), drawn as the file looks: white paper in either theme.
 */
import type { SheetSpec } from '@appubot/protocol';
import { chartSvg, PRINT_FONT, PRINT_PALETTE } from './chart';
import { base64, cellText, esc } from './format';
import type { Block, ImageMap, Run } from './model';
import { slideLayout, SLIDE_W, type Box, type SlideModel } from './slides';

export const MONO = '"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
/** Word and PowerPoint files are set in a face every computer has */
export const OFFICE_FONT = 'Arial';
export const OFFICE_STACK = 'Arial,"Helvetica Neue",Helvetica,sans-serif';
export const INK = '#1c1c1c';
export const LINK = '#c4531d';

/** A4 at 96 dots an inch, the width a page is drawn at (zoomed to fit the chat) */
const PAGE_W = { portrait: 794, landscape: 1123 } as const;
const PAGE_RATIO = 297 / 210;
/** the page's margins: 20 mm top, 18 mm sides, 22 mm bottom */
const MARGIN = { top: 76, side: 68, bottom: 83 } as const;

export interface DocFont { family: string; woff2: string }

function runHtml(r: Run): string {
  let h = esc(r.text).replace(/\n/g, '<br>');
  if (r.code) h = `<code>${h}</code>`;
  if (r.bold) h = `<strong>${h}</strong>`;
  if (r.italic) h = `<em>${h}</em>`;
  if (r.strike) h = `<s>${h}</s>`;
  if (r.link && /^(https?:|mailto:)/i.test(r.link)) h = `<a href="${esc(r.link)}">${h}</a>`;
  return h;
}
export const runsHtml = (runs: Run[]): string => runs.map(runHtml).join('');

/** One block as HTML; `chartW`/`chartH`: the chart's drawing size there. */
export function blockHtml(b: Block, images: ImageMap, chart = { w: 640, h: 280 }): string {
  switch (b.kind) {
    case 'heading': return `<h${Math.min(6, b.level)}>${runsHtml(b.runs)}</h${Math.min(6, b.level)}>`;
    case 'paragraph': return `<p>${runsHtml(b.runs)}</p>`;
    case 'rule': return '<hr>';
    case 'pagebreak': return '';
    case 'code': return `<pre>${esc(b.text)}</pre>`;
    case 'quote': return `<blockquote>${b.blocks.map((x) => blockHtml(x, images, chart)).join('')}</blockquote>`;
    case 'list': {
      const tag = b.ordered ? 'ol' : 'ul';
      const items = b.items.map((it) => {
        const box = it.checked === undefined ? '' : `<span class="box">${it.checked ? '☑' : '☐'}</span> `;
        return `<li${it.checked === undefined ? '' : ' class="task"'}>${box}${runsHtml(it.runs)}${it.children.map((x) => blockHtml(x, images, chart)).join('')}</li>`;
      }).join('');
      return `<${tag}${b.ordered && b.start !== 1 ? ` start="${b.start}"` : ''}>${items}</${tag}>`;
    }
    case 'table': {
      const al = (i: number) => (b.align[i] ? ` style="text-align:${b.align[i]}"` : '');
      const head = b.header.map((c, i) => `<th${al(i)}>${runsHtml(c)}</th>`).join('');
      const rows = b.rows.map((r) => `<tr>${r.map((c, i) => `<td${al(i)}>${runsHtml(c)}</td>`).join('')}</tr>`).join('');
      return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    case 'image': {
      const img = images.get(b.src);
      if (!img) return '';
      return `<figure><img src="data:${img.mime};base64,${base64(img.data)}" alt="${esc(b.alt)}"></figure>`;
    }
    case 'chart':
      return `<figure class="chart">${b.spec.title ? `<div class="chart-title">${esc(b.spec.title)}</div>` : ''}${chartSvg(b.spec, { width: chart.w, height: chart.h, palette: PRINT_PALETTE })}</figure>`;
  }
}

/** The document's blocks between page breaks, the title on top unless it opens with a heading of its own. */
export function documentPages(title: string, blocks: Block[]): Block[][] {
  const all: Block[] = blocks[0]?.kind === 'heading' && blocks[0].level === 1 ? blocks : [{ kind: 'heading', level: 1, runs: [{ text: title }] }, ...blocks];
  const pages: Block[][] = [[]];
  for (const b of all) {
    if (b.kind === 'pagebreak') pages.push([]);
    else pages[pages.length - 1]!.push(b);
  }
  return pages.filter((p, i) => p.length || i === 0);
}

function fontFace(font: DocFont | null): string {
  return font ? `@font-face{font-family:"${font.family}";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${font.woff2}) format("woff2");}` : '';
}

/** the look of a document's text: one sheet of it */
function docCss(face: string): string {
  return [
    `.doc{color:${INK};font-family:${face};font-size:10.5pt;line-height:1.55;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums;}`,
    '.doc>:first-child{margin-top:0}',
    '.doc h1{font-size:21pt;font-weight:650;letter-spacing:-.015em;line-height:1.2;margin:0 0 12pt}',
    '.doc h2{font-size:14pt;font-weight:600;letter-spacing:-.01em;line-height:1.3;margin:18pt 0 6pt}',
    '.doc h3{font-size:11.5pt;font-weight:600;margin:14pt 0 4pt}',
    '.doc h4,.doc h5,.doc h6{font-size:10.5pt;font-weight:600;margin:12pt 0 4pt}',
    '.doc h1,.doc h2,.doc h3,.doc h4{break-after:avoid}',
    '.doc p{margin:0 0 8pt}',
    '.doc ul,.doc ol{margin:0 0 8pt;padding-left:17pt}.doc li{margin:2pt 0}.doc li>ul,.doc li>ol{margin:2pt 0 0}',
    '.doc li.task{list-style:none;margin-left:-15pt}.doc .box{display:inline-block;width:13pt}',
    '.doc blockquote{margin:0 0 8pt;padding:1pt 0 1pt 11pt;border-left:2.5pt solid #e0e0e0;color:#555}',
    `.doc pre{font-family:${MONO};font-size:8.8pt;line-height:1.5;background:#f5f5f5;border-radius:5pt;padding:8pt 10pt;margin:0 0 9pt;white-space:pre-wrap;word-break:break-word}`,
    `.doc code{font-family:${MONO};font-size:.88em;background:#f2f2f2;border-radius:3pt;padding:.5pt 3pt}.doc pre code{background:none;padding:0}`,
    '.doc table{border-collapse:collapse;width:100%;margin:2pt 0 10pt;font-size:9.5pt}',
    '.doc th{text-align:left;font-weight:600;padding:5pt 8pt;border-bottom:1pt solid #cdcdcd}',
    '.doc td{padding:5pt 8pt;border-bottom:.6pt solid #e6e6e6;vertical-align:top}.doc tr{break-inside:avoid}',
    '.doc figure{margin:6pt 0 12pt;break-inside:avoid}.doc figure img{display:block;max-width:100%;max-height:220mm;border-radius:3pt}',
    '.doc .chart-title{font-weight:600;font-size:10pt;margin:0 0 6pt}',
    '.doc hr{border:0;border-top:.75pt solid #e0e0e0;margin:14pt 0}',
    `.doc a{color:${LINK};text-decoration:none}`,
  ].join('');
}

/** The HTML a PDF is printed from (no scripts). */
export function printHtml(title: string, blocks: Block[], images: ImageMap, o: { font: DocFont | null; landscape: boolean }): string {
  const face = o.font ? `"${o.font.family}",${PRINT_FONT}` : PRINT_FONT;
  const pages = documentPages(title, blocks).map((p) => `<div class="doc">${p.map((b) => blockHtml(b, images)).join('')}</div>`).join('<div class="pb"></div>');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${fontFace(o.font)}@page{size:A4 ${o.landscape ? 'landscape' : 'portrait'};margin:20mm 18mm 22mm}html,body{margin:0;background:#fff}.pb{break-after:page}${docCss(face)}</style></head><body>${pages}</body></html>`;
}

/** a frame's content drawn at `width` and zoomed to fit the chat's card (never larger than itself) */
function fitScript(width: number): string {
  return `<script>(()=>{const W=${width};const fit=()=>{const r=document.querySelector('.fit');if(r)r.style.zoom=String(Math.min(1,Math.max(.2,(document.documentElement.clientWidth-32)/W)));};fit();addEventListener('resize',fit);})();</script>`;
}

/** the preview's ground: transparent (the chat's card), the sheets white with a hairline */
const PREVIEW_CSS = 'body{padding:16px}.fit{display:flex;flex-direction:column;gap:14px}.sheet{background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 1px 3px rgba(0,0,0,.06);border-radius:3px;box-sizing:border-box;overflow:hidden}';

/** A PDF's or Word file's preview: its pages on paper, in the face the file uses. */
export function documentPreviewHtml(title: string, blocks: Block[], images: ImageMap, o: { font: DocFont | null; landscape: boolean; office: boolean }): string {
  const width = PAGE_W[o.landscape ? 'landscape' : 'portrait'];
  const height = Math.round(o.landscape ? width / PAGE_RATIO : width * PAGE_RATIO);
  const face = o.office ? OFFICE_STACK : o.font ? `"${o.font.family}",${PRINT_FONT}` : PRINT_FONT;
  const sheets = documentPages(title, blocks).map((p) => `<div class="sheet" style="width:${width}px;min-height:${height}px;padding:${MARGIN.top}px ${MARGIN.side}px ${MARGIN.bottom}px"><div class="doc">${p.map((b) => blockHtml(b, images)).join('')}</div></div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${o.office ? '' : fontFace(o.font)}${PREVIEW_CSS}${docCss(face)}</style></head><body data-appubot-keep><div class="fit">${sheets}</div>${fitScript(width + 2)}</body></html>`;
}

/* ---------------------------------------------------------------- slides */

/** inches on a slide → its drawing's pixels (a 13.33 × 7.5 in slide is 960 × 540, so a point is a pixel) */
const PX = SLIDE_W > 0 ? 960 / SLIDE_W : 72;
const box = (b: Box): string => `left:${(b.x * PX).toFixed(1)}px;top:${(b.y * PX).toFixed(1)}px;width:${(b.w * PX).toFixed(1)}px;height:${(b.h * PX).toFixed(1)}px`;

const SLIDE_CSS = [
  `.slide{position:relative;width:960px;height:540px;font-family:${OFFICE_STACK};color:${INK};-webkit-font-smoothing:antialiased}`,
  '.slide>*{position:absolute;box-sizing:border-box;margin:0;overflow:hidden}',
  '.slide .t{font-size:28px;font-weight:700;line-height:1.15;letter-spacing:-.01em;display:flex;align-items:flex-end}',
  '.slide .tt{font-size:44px;font-weight:700;line-height:1.1;letter-spacing:-.02em;display:flex;align-items:flex-end}',
  '.slide .sub{font-size:20px;color:#666;line-height:1.35}',
  '.slide .body{font-size:18px;line-height:1.35}',
  '.slide .body p{margin:0 0 10px}.slide .body ul,.slide .body ol{margin:0 0 10px;padding-left:24px}.slide .body li{margin:0 0 6px}',
  '.slide .body h1,.slide .body h2,.slide .body h3,.slide .body h4{font-size:20px;font-weight:700;margin:0 0 8px}',
  `.slide .body pre{font-family:${MONO};font-size:13px;background:#f5f5f5;border-radius:6px;padding:10px 12px;white-space:pre-wrap;margin:0 0 10px}`,
  `.slide .body code{font-family:${MONO};font-size:.85em}.slide .body blockquote{margin:0 0 10px;padding-left:14px;border-left:3px solid #e0e0e0;color:#555}`,
  `.slide .body a{color:${LINK};text-decoration:none}.slide .body li.task{list-style:none;margin-left:-20px}.slide .body .box{display:inline-block;width:20px}`,
  '.slide .v{display:flex;align-items:center;justify-content:center}',
  '.slide .v img{max-width:100%;max-height:100%;object-fit:contain}',
  '.slide .v table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums;align-self:flex-start}',
  '.slide .v th{text-align:left;font-weight:700;padding:6px 10px;border-bottom:1.5px solid #cdcdcd}.slide .v td{padding:6px 10px;border-bottom:1px solid #e6e6e6}',
  '.slide .v .chart{width:100%;height:100%;display:flex;flex-direction:column}.slide .v .chart-title{font-size:15px;font-weight:700;margin:0 0 6px}.slide .v .chart svg{flex:1;height:100%!important;font-size:13px!important}',
].join('');

function visualHtml(b: Block, images: ImageMap, w: number, h: number): string {
  if (b.kind === 'chart') {
    const head = b.spec.title ? 22 : 0;
    return `<div class="chart">${b.spec.title ? `<div class="chart-title">${esc(b.spec.title)}</div>` : ''}${chartSvg(b.spec, { width: Math.round(w), height: Math.round(h - head), palette: PRINT_PALETTE })}</div>`;
  }
  if (b.kind === 'image') {
    const img = images.get(b.src);
    return img ? `<img src="data:${img.mime};base64,${base64(img.data)}" alt="${esc(b.alt)}">` : '';
  }
  return blockHtml(b, images);
}

/** One slide drawn as it is laid out in the PowerPoint file. */
export function slideHtml(s: SlideModel, images: ImageMap): string {
  const l = slideLayout(s);
  const parts: string[] = [];
  if (l.title) parts.push(`<div class="${l.kind === 'title' ? 'tt' : 't'}" style="${box(l.title.box)}"><span>${esc(l.title.text)}</span></div>`);
  if (l.text) parts.push(`<div class="${l.kind === 'title' ? 'sub' : 'body'}" style="${box(l.text.box)}">${l.text.blocks.map((b) => blockHtml(b, images)).join('')}</div>`);
  for (const v of l.visuals) parts.push(`<div class="v" style="${box(v.box)}">${visualHtml(v.block, images, v.box.w * PX, v.box.h * PX)}</div>`);
  return `<div class="slide">${parts.join('')}</div>`;
}

export function slidesPreviewHtml(slides: SlideModel[], images: ImageMap): string {
  const sheets = slides.map((s) => `<div class="sheet" style="width:960px;height:540px">${slideHtml(s, images)}</div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${PREVIEW_CSS}.fit{gap:18px}${SLIDE_CSS}</style></head><body data-appubot-keep><div class="fit">${sheets}</div>${fitScript(962)}</body></html>`;
}

/* ---------------------------------------------------------------- sheets */

/** a workbook's sheet as the preview shows it: the header row, then its rows */
export interface SheetView { name: string; columns: string[]; rows: unknown[][]; total: number }

/** rows and columns of a sheet the preview draws (the file has them all) */
export const PREVIEW_ROWS = 300;
const PREVIEW_COLS = 40;

const colName = (i: number): string => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** A workbook's preview: its sheets as a grid (column letters, row numbers), a tab for each along the bottom. */
export function sheetsPreviewHtml(sheets: SheetView[]): string {
  const grids = sheets.map((s, k) => {
    const cols = s.columns.slice(0, PREVIEW_COLS);
    const width = Math.max(cols.length, ...s.rows.slice(0, PREVIEW_ROWS).map((r) => Math.min(r.length, PREVIEW_COLS)));
    const letters = Array.from({ length: width }, (_, i) => `<th>${colName(i)}</th>`).join('');
    const head = cols.length ? `<tr><td class="n">1</td>${Array.from({ length: width }, (_, i) => `<td class="h">${esc(cols[i] ?? '')}</td>`).join('')}</tr>` : '';
    const first = cols.length ? 2 : 1;
    const body = s.rows.slice(0, PREVIEW_ROWS).map((r, i) => `<tr><td class="n">${i + first}</td>${Array.from({ length: width }, (_, j) => {
      const v = r[j];
      const num = typeof v === 'number';
      const text = typeof v === 'string' && v.startsWith('=') ? v : cellText(v);
      return `<td${num ? ' class="r"' : ''}>${esc(text)}</td>`;
    }).join('')}</tr>`).join('');
    return `<div class="grid"${k ? ' hidden' : ''}><table><thead><tr><th class="n"></th>${letters}</tr></thead><tbody>${head}${body}</tbody></table></div>`;
  }).join('');
  const tabs = sheets.length > 1
    ? `<div class="tabs">${sheets.map((s, k) => `<button type="button" data-k="${k}"${k ? '' : ' class="on"'}>${esc(s.name)}</button>`).join('')}</div>`
    : '';
  const css = [
    'body{padding:16px}.book{background:#fff;border-radius:3px;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 1px 3px rgba(0,0,0,.06);overflow:hidden;color:#1c1c1c}',
    '.grid{overflow:auto;max-height:356px}.grid[hidden]{display:none}',
    `table{border-collapse:separate;border-spacing:0;font:12px/1.3 ${OFFICE_STACK};font-variant-numeric:tabular-nums;width:max-content;min-width:100%}`,
    'th{position:sticky;top:0;z-index:1;background:#f4f4f4;color:#777;font-weight:400;font-size:11px;padding:3px 8px;border-right:1px solid #e3e3e3;border-bottom:1px solid #d9d9d9;text-align:center}',
    'td{padding:3px 8px;border-right:1px solid #ececec;border-bottom:1px solid #ececec;white-space:nowrap;max-width:280px;overflow:hidden;text-overflow:ellipsis;color:#1c1c1c}',
    'td.n,th.n{position:sticky;left:0;background:#f4f4f4;color:#777;font-size:11px;text-align:center;min-width:24px;border-right:1px solid #d9d9d9;z-index:2}',
    'td.h{font-weight:700}td.r{text-align:right}',
    '.tabs{display:flex;gap:2px;padding:4px;border-top:1px solid #e3e3e3;background:#f7f7f7;overflow-x:auto}',
    '.tabs button{border:0;border-radius:6px;background:transparent;color:#555;font:500 12px ' + OFFICE_STACK + ';padding:4px 10px;cursor:pointer;white-space:nowrap}',
    '.tabs button:hover{background:rgba(0,0,0,.05)}.tabs button.on{background:rgba(0,0,0,.1);color:#1c1c1c}',
  ].join('');
  const script = sheets.length > 1
    ? `<script>document.querySelector('.tabs').addEventListener('click',(e)=>{const b=e.target.closest('button');if(!b)return;const k=+b.dataset.k;document.querySelectorAll('.tabs button').forEach((x,i)=>x.classList.toggle('on',i===k));document.querySelectorAll('.grid').forEach((g,i)=>{g.hidden=i!==k;});});</script>`
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body data-appubot-keep><div class="book">${grids}${tabs}</div>${script}</body></html>`;
}

export const sheetName = (s: Pick<SheetSpec, 'name'>, i: number): string => s.name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`;
