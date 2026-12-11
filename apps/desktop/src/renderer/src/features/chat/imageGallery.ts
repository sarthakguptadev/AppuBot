// A message's image gallery: every image that opens larger carries
// `data-gallery-src` (its full-size src) and `data-gallery-title`, the message's root carries `data-image-gallery`
// (AgentTurn, UserMessage). Opening one collects them all from there, in document order (tiles, file previews,
// markdown images), and `ImageGallery` (GalleryDialog.tsx, in ModalHost) shows them.
// Adapted from T3 Code (MIT; see THIRD_PARTY_NOTICES.md).
import type { MouseEvent } from 'react';
import { create } from 'zustand';

/** `chat`: the message it was shared in, for a page that gathers pictures from many chats (the Library's `chatAttr`) */
export interface GalleryImage { src: string; title?: string; chat?: string }
/** `from`: where the picture opened from on screen (its thumbnail), for the viewer to grow out of */
export interface Gallery { images: GalleryImage[]; index: number; from?: GalleryRect }
export interface GalleryRect { x: number; y: number; width: number; height: number }

export const useGallery = create<{ gallery: Gallery | null }>(() => ({ gallery: null }));

export const closeGallery = () => useGallery.setState({ gallery: null });

/** Wraps the index both ways (←/→ go round). */
export const wrapIndex = (i: number, n: number): number => (n > 0 ? ((i % n) + n) % n : 0);

export function stepGallery(by: -1 | 1): void {
  const g = useGallery.getState().gallery;
  if (g && g.images.length > 1) useGallery.setState({ gallery: { ...g, index: wrapIndex(g.index + by, g.images.length) } });
}

/** Shows the picture at `index`. */
export function goGallery(index: number): void {
  const g = useGallery.getState().gallery;
  if (g && g.images.length) useGallery.setState({ gallery: { ...g, index: Math.max(0, Math.min(g.images.length - 1, index)) } });
}

const rectOf = (el: Element): GalleryRect | undefined => {
  const r = el.getBoundingClientRect?.();
  return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : undefined;
};

/** The attributes that put an image in its message's gallery. */
export const galleryProps = (src: string, title?: string) => ({ 'data-gallery-src': src, 'data-gallery-title': title || undefined });

/** What `collectGallery` needs of a DOM element (an Element is one). */
export interface GalleryNode {
  getAttribute(name: string): string | null;
  closest(selector: string): GalleryNode | null;
  querySelectorAll(selector: string): Iterable<GalleryNode>;
}

const itemOf = (n: GalleryNode): GalleryImage => {
  const title = n.getAttribute('data-gallery-title');
  const chat = n.getAttribute('data-gallery-chat');
  return { src: n.getAttribute('data-gallery-src') ?? '', ...(title ? { title } : {}), ...(chat ? { chat } : {}) };
};

/**
 * Every image in `el`'s message with `el`'s place among them. Left out: images in an inert (folded or closing) region
 * and ones inside a link (those open the link).
 */
export function collectGallery(el: GalleryNode): Gallery {
  const scope = el.closest('[data-image-gallery]') ?? el.closest('.chat-markdown');
  const images: GalleryImage[] = [];
  let index = -1;
  for (const n of scope?.querySelectorAll('[data-gallery-src]') ?? []) {
    if (n === el) index = images.length;
    else if (n.closest('[inert], a')) continue;
    if (n.getAttribute('data-gallery-src')) images.push(itemOf(n));
  }
  return index < 0 ? { images: [itemOf(el)], index: 0 } : { images, index };
}

/** Click handler for a zoomable image (or its button): opens its message's gallery at it. */
export function openGalleryAt(e: MouseEvent<Element>): void {
  const el = e.currentTarget.closest('[data-gallery-src]');
  if (!el || el.closest('a')) return;
  e.preventDefault();
  useGallery.setState({ gallery: { ...collectGallery(el), from: rectOf(el) } });
}

/** Opens the gallery on a picture (`el`: one with galleryProps, or inside one), as a click on it does. */
export function openGalleryOn(el: Element | null): void {
  const at = el?.closest('[data-gallery-src]');
  if (at) useGallery.setState({ gallery: { ...collectGallery(at), from: rectOf(at) } });
}
