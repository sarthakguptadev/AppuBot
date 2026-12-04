/**
 * What a document is made of, read from the Markdown a bot writes: headings, paragraphs (bold, italic, code, links),
 * lists (nested, with check boxes), quotes, code, tables, pictures by local path, charts (a ```chart fence holding a
 * chart's JSON) and page breaks (`<!-- pagebreak -->` or `\pagebreak` on a line of its own). Every renderer (the
 * preview, PDF, Word, PowerPoint) works from these blocks, so they agree.
 */
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { PhrasingContent, RootContent } from 'mdast';
import { ChartSpecSchema, type ChartSpec } from '@appubot/protocol';

export interface Run { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; link?: string }
export interface ListItem { runs: Run[]; checked?: boolean; children: Block[] }
export type Align = 'left' | 'right' | 'center' | null;
export type Block =
  | { kind: 'heading'; level: number; runs: Run[] }
  | { kind: 'paragraph'; runs: Run[] }
  | { kind: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; align: Align[]; header: Run[][]; rows: Run[][][] }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'chart'; spec: ChartSpec }
  | { kind: 'rule' }
  | { kind: 'pagebreak' };

/** A chart fence the bot got wrong: its message says which one and what is wrong, so the bot can fix it. */
export class DocumentInputError extends Error {}

const PAGEBREAK = /^\s*(<!--\s*page-?break\s*-->|\\pagebreak|\\newpage)\s*$/i;

type Style = Omit<Run, 'text'>;

function runsOf(nodes: PhrasingContent[], style: Style = {}, images?: Block[]): Run[] {
  const out: Run[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case 'text': out.push({ ...style, text: n.value }); break;
      case 'inlineCode': out.push({ ...style, code: true, text: n.value }); break;
      case 'strong': out.push(...runsOf(n.children, { ...style, bold: true }, images)); break;
      case 'emphasis': out.push(...runsOf(n.children, { ...style, italic: true }, images)); break;
      case 'delete': out.push(...runsOf(n.children, { ...style, strike: true }, images)); break;
      case 'link': out.push(...runsOf(n.children, { ...style, link: n.url }, images)); break;
      case 'break': out.push({ ...style, text: '\n' }); break;
      case 'image': images?.push({ kind: 'image', src: n.url, alt: n.alt ?? '' }); break;
      default: break;
    }
  }
  // neighbours in the same style become one run
  const merged: Run[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.code === !!r.code && !!last.strike === !!r.strike && last.link === r.link) last.text += r.text;
    else merged.push({ ...r });
  }
  return merged;
}

export const plain = (runs: Run[]): string => runs.map((r) => r.text).join('');

function chart(text: string, n: number): ChartSpec {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { throw new DocumentInputError(`Chart ${n} isn't valid JSON: ${(e as Error).message}`); }
  const r = ChartSpecSchema.safeParse(raw);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new DocumentInputError(`Chart ${n}: ${issue ? `${issue.path.join('.') || 'chart'}: ${issue.message}` : 'not a chart'}`);
  }
  return r.data;
}

function blocksOf(nodes: RootContent[], counter: { charts: number }): Block[] {
  const out: Block[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case 'heading': out.push({ kind: 'heading', level: n.depth, runs: runsOf(n.children) }); break;
      case 'paragraph': {
        const text = n.children.length === 1 && n.children[0]!.type === 'text' ? n.children[0]!.value : null;
        if (text !== null && PAGEBREAK.test(text)) { out.push({ kind: 'pagebreak' }); break; }
        const images: Block[] = [];
        const runs = runsOf(n.children, {}, images);
        if (plain(runs).trim()) out.push({ kind: 'paragraph', runs });
        out.push(...images);
        break;
      }
      case 'html': if (PAGEBREAK.test(n.value)) out.push({ kind: 'pagebreak' }); break;
      case 'thematicBreak': out.push({ kind: 'rule' }); break;
      case 'blockquote': out.push({ kind: 'quote', blocks: blocksOf(n.children, counter) }); break;
      case 'code':
        if ((n.lang ?? '').toLowerCase() === 'chart') out.push({ kind: 'chart', spec: chart(n.value, ++counter.charts) });
        else out.push({ kind: 'code', text: n.value });
        break;
      case 'list':
        out.push({
          kind: 'list', ordered: !!n.ordered, start: n.start ?? 1,
          items: n.children.map((li) => {
            const [first, ...rest] = li.children;
            const lead = first?.type === 'paragraph' ? runsOf(first.children) : [];
            const children = blocksOf(first?.type === 'paragraph' ? rest : li.children, counter);
            return { runs: lead, ...(typeof li.checked === 'boolean' ? { checked: li.checked } : {}), children };
          }),
        });
        break;
      case 'table': {
        const [head, ...body] = n.children;
        const cells = (row: typeof head) => (row ? row.children.map((c) => runsOf(c.children)) : []);
        out.push({ kind: 'table', align: (n.align ?? []).map((a) => a ?? null), header: cells(head), rows: body.map(cells) });
        break;
      }
      default: break;
    }
  }
  return out;
}

/** A Windows path in a picture's link keeps its backslashes (Markdown would read `\.config` as an escaped dot). */
const WIN_IMAGE = /(!\[[^\]]*\]\(\s*<?)([A-Za-z]:\\[^)>\n]*|\\\\[^)>\n]*)/g;

export function parseMarkdown(md: string): Block[] {
  const tree = fromMarkdown(md.replace(WIN_IMAGE, (_, head: string, path: string) => head + path.replace(/\\/g, '/')), { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  return blocksOf(tree.children, { charts: 0 });
}

/** Every picture a document names, in order (each once). */
export function imageSources(blocks: Block[]): string[] {
  const out = new Set<string>();
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.kind === 'image') out.add(b.src);
      else if (b.kind === 'quote') walk(b.blocks);
      else if (b.kind === 'list') for (const it of b.items) walk(it.children);
    }
  };
  walk(blocks);
  return [...out];
}

/** A picture read from disk, with its size in pixels. */
export interface LoadedImage { data: Uint8Array; mime: string; width: number; height: number }
export type ImageMap = ReadonlyMap<string, LoadedImage>;
