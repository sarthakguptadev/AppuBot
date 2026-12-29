/** A Word file (.docx) from a document's blocks: Word's own headings, lists, tables and page breaks. */
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, ImageRun, LevelFormat, LineRuleType, Packer, PageBreak, PageOrientation,
  Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType, type IParagraphOptions, type ParagraphChild,
} from 'docx';
import type { ChartSpec } from '@appubot/protocol';
import { chartSvg, PRINT_PALETTE } from './chart';
import { formatValue } from './format';
import { documentPages, INK, LINK, OFFICE_FONT } from './html';
import type { Block, ImageMap, Run } from './model';

/** draws an SVG (a chart) as a PNG, when this computer can */
export type SvgToPng = (svg: string, width: number, height: number) => Promise<Uint8Array>;

const COLOR = INK.slice(1);
/** the text column's width in pixels (A4, 18 mm margins) */
const TEXT_W = 642;
const CHART = { w: 640, h: 280 };
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6] as const;
const IMAGE_TYPES: Record<string, 'png' | 'jpg' | 'gif'> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' };
const MONO_FACE = 'Courier New';

function textRuns(r: Run): TextRun[] {
  return r.text.split('\n').map((text, i) => new TextRun({
    text, ...(i ? { break: 1 } : {}),
    ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italics: true } : {}), ...(r.strike ? { strike: true } : {}),
    ...(r.code ? { font: MONO_FACE, shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F2F2F2' } } : {}),
    ...(r.link ? { color: LINK.slice(1) } : {}),
  }));
}

function children(runs: Run[]): ParagraphChild[] {
  return runs.flatMap((r): ParagraphChild[] => (r.link && /^(https?:|mailto:)/i.test(r.link) ? [new ExternalHyperlink({ link: r.link, children: textRuns(r) })] : textRuns(r)));
}

const hairline = { style: BorderStyle.SINGLE, size: 4, color: 'E6E6E6' } as const;
const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } as const;

function table(b: Extract<Block, { kind: 'table' }>): Table {
  const align = (i: number) => (b.align[i] === 'right' ? AlignmentType.RIGHT : b.align[i] === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT);
  const row = (cells: Run[][], head: boolean) => new TableRow({
    tableHeader: head, cantSplit: true,
    children: cells.map((c, i) => new TableCell({
      margins: { top: 70, bottom: 70, left: 110, right: 110 },
      borders: { top: none, left: none, right: none, bottom: head ? { style: BorderStyle.SINGLE, size: 8, color: 'CDCDCD' } : hairline },
      children: [new Paragraph({ alignment: align(i), spacing: { after: 0 }, children: children(head ? c.map((r) => ({ ...r, bold: true })) : c) })],
    })),
  });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
    rows: [row(b.header, true), ...b.rows.map((r) => row(r, false))],
  });
}

/** a chart where no picture of it can be drawn: its numbers as a table */
function chartTable(s: ChartSpec): Table {
  const header: Run[][] = [[{ text: '' }], ...s.series.map((x) => [{ text: x.name }])];
  const rows: Run[][][] = s.labels.map((l, i) => [[{ text: String(l) }], ...s.series.map((x) => [{ text: x.values[i] === null || x.values[i] === undefined ? '' : formatValue(x.values[i]!, s.format) }])]);
  return table({ kind: 'table', align: [null, ...s.series.map(() => 'right' as const)], header, rows });
}

type Out = Paragraph | Table;

interface Ctx { images: ImageMap; svgToPng: SvgToPng | undefined; lists: number }

/** a quote's paragraphs are set in from a line on the left */
const QUOTE: IParagraphOptions = { indent: { left: 300 }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'E0E0E0', space: 10 } } };

async function blocks(bs: Block[], ctx: Ctx, level = 0, quote = false): Promise<Out[]> {
  const out: Out[] = [];
  const P = (o: IParagraphOptions) => new Paragraph(quote ? { ...o, ...QUOTE } : o);
  const { images, svgToPng } = ctx;
  for (const b of bs) {
    switch (b.kind) {
      case 'heading': out.push(P({ heading: HEADINGS[Math.min(6, b.level) - 1], children: children(b.runs) })); break;
      case 'paragraph': out.push(P({ children: children(b.runs) })); break;
      case 'rule': out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'E0E0E0', space: 1 } }, spacing: { after: 200 } })); break;
      case 'pagebreak': out.push(new Paragraph({ children: [new PageBreak()] })); break;
      case 'code':
        out.push(P({
          shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F5F5F5' }, spacing: { after: 160 },
          children: b.text.split('\n').map((line, i) => new TextRun({ text: line, font: MONO_FACE, size: 17, ...(i ? { break: 1 } : {}) })),
        }));
        break;
      case 'quote': out.push(...await blocks(b.blocks, ctx, level, true)); break;
      case 'list': {
        const ref = b.ordered ? 'numbers' : 'bullets';
        const instance = ++ctx.lists;
        for (const it of b.items) {
          const mark: Run[] = it.checked === undefined ? [] : [{ text: it.checked ? '☑ ' : '☐ ' }];
          const opts: IParagraphOptions = it.checked === undefined
            ? { numbering: { reference: ref, level: Math.min(8, level), instance }, spacing: { after: 60 }, children: children([...mark, ...it.runs]) }
            : { indent: { left: 360 * (level + 1) }, spacing: { after: 60 }, children: children([...mark, ...it.runs]) };
          out.push(P(opts));
          out.push(...await blocks(it.children, ctx, level + 1, quote));
        }
        break;
      }
      case 'table': out.push(table(b), new Paragraph({ spacing: { after: 120 } })); break;
      case 'image': {
        const img = images.get(b.src);
        const type = img ? IMAGE_TYPES[img.mime] : undefined;
        if (!img || !type) break;
        const k = Math.min(1, TEXT_W / img.width, 860 / img.height);
        out.push(new Paragraph({ spacing: { after: 200 }, children: [new ImageRun({ type, data: img.data, transformation: { width: Math.round(img.width * k), height: Math.round(img.height * k) }, altText: { name: b.alt || 'Picture', description: b.alt, title: b.alt } })] }));
        break;
      }
      case 'chart': {
        if (b.spec.title) out.push(new Paragraph({ keepNext: true, spacing: { after: 80 }, children: [new TextRun({ text: b.spec.title, bold: true })] }));
        let png: Uint8Array | null = null;
        if (svgToPng) {
          try { png = await svgToPng(chartSvg(b.spec, { width: CHART.w, height: CHART.h, palette: PRINT_PALETTE }), CHART.w, CHART.h); } catch { png = null; }
        }
        if (png) out.push(new Paragraph({ spacing: { after: 200 }, children: [new ImageRun({ type: 'png', data: png, transformation: { width: CHART.w, height: CHART.h }, altText: { name: b.spec.title ?? 'Chart', description: b.spec.title ?? 'Chart', title: b.spec.title ?? 'Chart' } })] }));
        else out.push(chartTable(b.spec), new Paragraph({ spacing: { after: 120 } }));
        break;
      }
    }
  }
  return out;
}

const levels = (ordered: boolean) => Array.from({ length: 9 }, (_, level) => ({
  level,
  format: ordered ? [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3]! : LevelFormat.BULLET,
  text: ordered ? `%${level + 1}.` : ['•', '◦', '▪'][level % 3]!,
  alignment: AlignmentType.LEFT,
  style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 260 } } },
}));

export async function writeDocx(title: string, blocks_: Block[], images: ImageMap, o: { landscape: boolean; svgToPng?: SvgToPng }): Promise<Buffer> {
  const pages = documentPages(title, blocks_);
  const all: Block[] = pages.flatMap((p, i) => (i ? [{ kind: 'pagebreak' } as Block, ...p] : p));
  const body = await blocks(all, { images, svgToPng: o.svgToPng, lists: 0 });
  const heading = (size: number, before: number, after: number) => ({ run: { font: OFFICE_FONT, size, bold: true, color: COLOR }, paragraph: { spacing: { before, after }, keepNext: true } });
  const doc = new Document({
    title, creator: 'AppuBot',
    styles: {
      default: {
        document: { run: { font: OFFICE_FONT, size: 21, color: COLOR }, paragraph: { spacing: { after: 160, line: 300, lineRule: LineRuleType.AUTO } } },
        heading1: heading(42, 0, 240), heading2: heading(28, 360, 120), heading3: heading(23, 280, 80),
        heading4: heading(21, 240, 80), heading5: heading(21, 240, 80), heading6: heading(21, 240, 80),
        hyperlink: { run: { color: LINK.slice(1), underline: {} } },
      },
    },
    numbering: { config: [{ reference: 'bullets', levels: levels(false) }, { reference: 'numbers', levels: levels(true) }] },
    sections: [{
      properties: {
        page: {
          size: { orientation: o.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT, width: 11906, height: 16838 },
          margin: { top: 1134, bottom: 1247, left: 1020, right: 1020 },
        },
      },
      children: body,
    }],
  });
  return Packer.toBuffer(doc);
}
