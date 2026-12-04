/** A PowerPoint file (.pptx) from slides, laid out like the preview (slides.ts): its tables and charts are PowerPoint's own. */
import PptxGenJS from 'pptxgenjs';
import { PRINT_SERIES } from './chart';
import { base64 } from './format';
import { INK, LINK, OFFICE_FONT } from './html';
import { plain, type Block, type ImageMap, type Run } from './model';
import { fitBox, slideLayout, type Box, type SlideModel } from './slides';

type TextProps = PptxGenJS.TextProps;
type TextOpts = NonNullable<TextProps['options']>;

const hex = (c: string): string => c.replace('#', '').toUpperCase();
const COLOURS = PRINT_SERIES.map(hex);

function runs(rs: Run[], base: TextOpts): TextProps[] {
  return rs.flatMap((r) => r.text.split('\n').map((text, i, all) => ({
    text,
    options: {
      ...base,
      ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}), ...(r.strike ? { strike: 'sngStrike' as const } : {}),
      ...(r.code ? { fontFace: 'Courier New' } : {}),
      ...(r.link && /^(https?:|mailto:)/i.test(r.link) ? { hyperlink: { url: r.link }, color: hex(LINK) } : {}),
      ...(i < all.length - 1 ? { breakLine: true } : {}),
    },
  })));
}

/** a paragraph's runs, ended so the next starts on a line of its own */
function para(rs: Run[], base: TextOpts): TextProps[] {
  const out = runs(rs.length ? rs : [{ text: '' }], base);
  out[out.length - 1]!.options = { ...out[out.length - 1]!.options, breakLine: true };
  return out;
}

function textOf(blocks: Block[], size: number, level = 0): TextProps[] {
  const base: TextOpts = { fontSize: size, color: hex(INK), paraSpaceAfter: Math.round(size * 0.45) };
  return blocks.flatMap((b): TextProps[] => {
    switch (b.kind) {
      case 'heading': return para(b.runs, { ...base, bold: true, fontSize: size + 2 });
      case 'paragraph': return para(b.runs, base);
      case 'quote': return textOf(b.blocks, size, level).map((t) => ({ ...t, options: { ...t.options, italic: true, color: '555555' } }));
      case 'code': return para([{ text: b.text, code: true }], { ...base, fontSize: Math.max(10, size - 4) });
      case 'list': return b.items.flatMap((it, i) => {
        const mark = it.checked === undefined ? '' : it.checked ? '☑ ' : '☐ ';
        const bullet: TextOpts['bullet'] = it.checked !== undefined ? false : b.ordered ? { type: 'number', ...(i === 0 && b.start !== 1 ? { numberStartAt: b.start } : {}) } : true;
        return [
          ...para([{ text: mark }, ...it.runs], { ...base, bullet, indentLevel: level, paraSpaceAfter: Math.round(size * 0.3) }),
          ...textOf(it.children, size, level + 1),
        ];
      });
      default: return [];
    }
  });
}

function chart(pptx: PptxGenJS, slide: PptxGenJS.Slide, b: Extract<Block, { kind: 'chart' }>, at: Box): void {
  const s = b.spec;
  const labels = s.labels.map(String);
  const type = ({ bar: 'bar', line: 'line', area: 'area', pie: 'pie', donut: 'doughnut', scatter: 'scatter' } as const satisfies Record<typeof s.type, PptxGenJS.CHART_NAME>)[s.type];
  const data = s.type === 'scatter'
    ? [{ name: 'X', values: s.labels.map(Number) }, ...s.series.map((x) => ({ name: x.name, values: x.values.map((v) => v ?? 0) }))]
    : (s.type === 'pie' || s.type === 'donut' ? s.series.slice(0, 1) : s.series).map((x) => ({ name: x.name, labels, values: x.values.map((v) => v ?? 0) }));
  const round = s.type === 'pie' || s.type === 'donut';
  slide.addChart(type, data, {
    ...at,
    chartColors: COLOURS, fontFace: OFFICE_FONT,
    showTitle: !!s.title, ...(s.title ? { title: s.title, titleFontSize: 14, titleColor: hex(INK), titleFontFace: OFFICE_FONT } : {}),
    showLegend: round || s.series.length > 1, legendPos: round ? 'r' : 't', legendFontSize: 11, legendFontFace: OFFICE_FONT,
    catAxisLabelColor: '6E6E6E', valAxisLabelColor: '6E6E6E', catAxisLabelFontSize: 11, valAxisLabelFontSize: 11,
    valGridLine: { color: 'E4E4E4', size: 0.75 }, catGridLine: { style: 'none' },
    ...(s.type === 'bar' ? { barDir: s.horizontal ? 'bar' : 'col', barGrouping: s.stacked ? 'stacked' : 'clustered', barGapWidthPct: 60 } : {}),
    ...(s.type === 'area' && s.stacked ? { barGrouping: 'stacked' } : {}),
    ...(s.type === 'line' ? { lineSize: 2, lineDataSymbol: s.labels.length <= 16 ? 'circle' : 'none', lineDataSymbolSize: 6 } : {}),
    ...(s.type === 'scatter' ? { lineSize: 0, lineDataSymbolSize: 7 } : {}),
    ...(s.type === 'donut' ? { holeSize: 62 } : {}),
    ...(round ? { showPercent: true, dataLabelColor: 'FFFFFF', dataLabelFontSize: 11 } : {}),
    ...(s.format === 'percent' ? { valAxisLabelFormatCode: '0%' } : {}),
  });
}

function table(slide: PptxGenJS.Slide, b: Extract<Block, { kind: 'table' }>, at: Box): void {
  const cell = (rs: Run[], i: number, head: boolean): PptxGenJS.TableCell => ({
    text: plain(rs),
    options: {
      bold: head, align: b.align[i] ?? 'left',
      border: [{ type: 'none' }, { type: 'none' }, head ? { type: 'solid', pt: 1.25, color: 'CDCDCD' } : { type: 'solid', pt: 0.75, color: 'E6E6E6' }, { type: 'none' }],
    },
  });
  const rows: PptxGenJS.TableRow[] = [b.header.map((c, i) => cell(c, i, true)), ...b.rows.map((r) => r.map((c, i) => cell(c, i, false)))];
  const size = rows.length > 14 ? 10 : rows.length > 9 ? 12 : 14;
  slide.addTable(rows, { x: at.x, y: at.y, w: at.w, fontFace: OFFICE_FONT, fontSize: size, color: hex(INK), margin: [4, 8, 4, 8], valign: 'middle' });
}

export async function writePptx(title: string, slides: SlideModel[], images: ImageMap): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = title;
  pptx.theme = { headFontFace: OFFICE_FONT, bodyFontFace: OFFICE_FONT };
  for (const s of slides) {
    const slide = pptx.addSlide();
    slide.background = { color: 'FFFFFF' };
    const l = slideLayout(s);
    if (l.title) {
      const big = l.kind === 'title';
      slide.addText(l.title.text, { ...l.title.box, fontFace: OFFICE_FONT, fontSize: big ? 44 : 28, bold: true, color: hex(INK), valign: 'bottom', margin: 0, fit: 'shrink' });
    }
    if (l.text) {
      const sub = l.kind === 'title';
      slide.addText(textOf(l.text.blocks, l.text.size).map((t) => (sub ? { ...t, options: { ...t.options, color: '666666' } } : t)), { ...l.text.box, fontFace: OFFICE_FONT, valign: 'top', margin: 0, fit: 'shrink' });
    }
    for (const v of l.visuals) {
      if (v.block.kind === 'chart') chart(pptx, slide, v.block, v.box);
      else if (v.block.kind === 'table') table(slide, v.block, v.box);
      else if (v.block.kind === 'image') {
        const img = images.get(v.block.src);
        if (img) slide.addImage({ data: `${img.mime};base64,${base64(img.data)}`, ...fitBox(v.box, img.width, img.height), altText: v.block.alt });
      }
    }
    if (s.notes?.trim()) slide.addNotes(s.notes.trim());
  }
  return (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
}
