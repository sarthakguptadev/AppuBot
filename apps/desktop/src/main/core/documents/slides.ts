/**
 * How a slide is laid out, in inches on a 13.33 × 7.5 in (16:9) slide: the PowerPoint file and its preview both place
 * what is on it by this. A title and a few short lines make a title slide; text beside a chart, table or picture
 * takes the left column and the picture the right; pictures alone share the slide's width.
 */
import { plain, type Block } from './model';

export const SLIDE_W = 13.333;
export const SLIDE_H = 7.5;
export interface Box { x: number; y: number; w: number; h: number }
export interface SlideModel { title?: string; blocks: Block[]; notes?: string }

export interface SlideLayout {
  kind: 'title' | 'content';
  title?: { text: string; box: Box };
  text?: { blocks: Block[]; box: Box; size: number };
  visuals: { block: Block; box: Box }[];
}

const MX = 0.6;
const isVisual = (b: Block): boolean => b.kind === 'chart' || b.kind === 'table' || b.kind === 'image';

const textLength = (bs: Block[]): number => bs.reduce((n, b) => {
  if (b.kind === 'paragraph' || b.kind === 'heading') return n + plain(b.runs).length;
  if (b.kind === 'code') return n + b.text.length;
  if (b.kind === 'quote') return n + textLength(b.blocks);
  if (b.kind === 'list') return n + b.items.reduce((m, it) => m + plain(it.runs).length + textLength(it.children) + 20, 0);
  return n;
}, 0);

/** the body's size in points: smaller as the text gets longer, so it stays on the slide */
const bodySize = (len: number): number => (len > 700 ? 13 : len > 480 ? 15 : len > 300 ? 16 : 18);

export function slideLayout(s: SlideModel): SlideLayout {
  let blocks = s.blocks.filter((b) => b.kind !== 'pagebreak' && b.kind !== 'rule');
  let title = s.title?.trim();
  if (!title && blocks[0]?.kind === 'heading') {
    title = plain(blocks[0].runs).trim();
    blocks = blocks.slice(1);
  }
  const visuals = blocks.filter(isVisual);
  const text = blocks.filter((b) => !isVisual(b));
  const len = textLength(text);

  if (title && !visuals.length && text.every((b) => b.kind === 'paragraph') && len <= 160) {
    return {
      kind: 'title',
      title: { text: title, box: { x: 0.9, y: 1.6, w: SLIDE_W - 1.8, h: 2.5 } },
      ...(text.length ? { text: { blocks: text, box: { x: 0.9, y: 4.3, w: SLIDE_W - 1.8, h: 1.6 }, size: 20 } } : {}),
      visuals: [],
    };
  }

  const top = title ? 1.5 : 0.6;
  const area: Box = { x: MX, y: top, w: SLIDE_W - 2 * MX, h: SLIDE_H - 0.55 - top };
  const out: SlideLayout = { kind: 'content', visuals: [], ...(title ? { title: { text: title, box: { x: MX, y: 0.35, w: SLIDE_W - 2 * MX, h: 1 } } } : {}) };
  let vis = area;
  if (text.length) {
    const tw = visuals.length ? 4.7 : area.w;
    out.text = { blocks: text, box: { ...area, w: tw }, size: bodySize(visuals.length ? len * 2 : len) };
    if (visuals.length) vis = { x: area.x + tw + 0.4, y: area.y, w: area.w - tw - 0.4, h: area.h };
  }
  const gap = 0.25;
  const h = (vis.h - gap * (visuals.length - 1)) / Math.max(1, visuals.length);
  out.visuals = visuals.map((block, i) => ({ block, box: { x: vis.x, y: vis.y + i * (h + gap), w: vis.w, h } }));
  return out;
}

/** A picture's box inside `b`, as big as fits with its own proportions, centred. */
export function fitBox(b: Box, width: number, height: number): Box {
  if (!width || !height) return b;
  const k = Math.min(b.w / width, b.h / height);
  const w = width * k, h = height * k;
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}
