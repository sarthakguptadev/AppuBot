// The picture viewer, mounted once in ModalHost: the pictures of a message (or of the Library's view) over the whole
// window, grown out of the thumbnail that opened it and shrunk back into it on close. A bar on top (the name and n /
// total; Go to chat for a picture from the Library, Download, Copy, Close), previous and next at the sides, and a strip
// of every picture under it. Keys: ← → step (or pan while zoomed), Home and End, + = − and 0 zoom, ↑ ↓ pan, Mod+C
// copies, Esc closes. A double-click zooms in and back, the wheel or a pinch zooms up to 6×, a drag pans, and a
// sideways swipe on a fitted picture steps. Opened through `openGalleryAt` (imageGallery.ts).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { Check, ChevronLeft, ChevronRight, Copy, Download, MessageCircle, X } from '../../components/ui/icons';
import { Icon, SaidHere, Tooltip, cn, useModalPresence, useSpot } from '../../components/ui';
import { closeGallery, goGallery, stepGallery, useGallery, type Gallery, type GalleryRect } from './imageGallery';
import { FIT, PAN_STEP, ZOOM_TAP, clampView, swipeStep, wheelScale, zoomAt, type Point, type View } from './galleryZoom';
import { blobUrl, bytesAt, dropBlobUrl, isSmall, readable } from '../../lib/blobUrl';
import { copyImage } from './copyImage';
import { browserSave } from '../cloud/remoteFiles';
import { pushToast } from '../../lib/store';
import { EASE_OUT } from '../../lib/motion';
import { useT, t as tr } from '../../lib/i18n';
import { goToChat, parseChatAttr } from '../library/library';

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
/** how long Copy shows it's done */
const COPIED_MS = 1500;
const MORPH_MS = 240;
const editable = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** a 36px circle on the viewer's wash: its controls */
const ROUND = 'no-drag grid size-control-lg shrink-0 place-items-center rounded-full text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
const SIDE = 'no-drag absolute top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-[color-mix(in_srgb,var(--ab-content)_80%,transparent)] text-fg shadow-[0_0_0_1px_var(--ab-hairline)] outline-none hover:bg-[var(--ab-content)]';

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/heic': 'heic' };
const saveName = (title: string | undefined, type: string): string => {
  const name = (title ?? '').trim() || tr('chat.gallery.fileName');
  return /\.[a-z0-9]{2,5}$/i.test(name) || !EXT[type] ? name : `${name}.${EXT[type]}`;
};

async function savePicture(src: string, title?: string): Promise<void> {
  try {
    const blob = await bytesAt(src);
    browserSave(new Uint8Array(await blob.arrayBuffer()), saveName(title, blob.type), blob.type || undefined);
  } catch {
    pushToast({ level: 'error', title: tr('chat.gallery.saveFailed') });
  }
}

/** the thumbnail on the page a picture opened from, if it is still on screen */
function thumbOf(src: string, root: Element | null): GalleryRect | null {
  for (const el of document.querySelectorAll('[data-gallery-src]')) {
    if (el.getAttribute('data-gallery-src') !== src || root?.contains(el) || el.closest('[inert]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight) return { x: r.x, y: r.y, width: r.width, height: r.height };
  }
  return null;
}

/** the transform that puts `el` (at its own place now) over `to`: centre on centre, as big as `to` across its longer side */
function over(el: Element, to: GalleryRect): string {
  const r = el.getBoundingClientRect();
  const k = Math.max(to.width / r.width, to.height / r.height);
  return `translate(${to.x + to.width / 2 - (r.x + r.width / 2)}px, ${to.y + to.height / 2 - (r.y + r.height / 2)}px) scale(${k})`;
}

/** The whole picture behind one shown from its small copy, once it is here and decoded; until then the copy itself. */
function useWhole(src: string): string {
  const [whole, setWhole] = useState<{ of: string; url: string } | null>(null);
  useEffect(() => {
    if (!isSmall(src)) return;
    let made = '';
    let gone = false;
    void bytesAt(src).then(async (blob) => {
      if (gone) return;
      made = blobUrl(blob);
      const ready = new Image();
      ready.src = made;
      await ready.decode();
      if (!gone) setWhole({ of: src, url: made });
    }).catch(() => undefined);
    return () => { gone = true; if (made) dropBlobUrl(made); };
  }, [src]);
  return whole?.of === src ? whole.url : src;
}

export function ImageGallery() {
  const open = useGallery((s) => s.gallery);
  useModalPresence(!!open, closeGallery);
  if (!open || typeof document === 'undefined') return null;
  return createPortal(<Viewer gallery={open} />, document.body);
}

function Viewer({ gallery }: { gallery: Gallery }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const grown = useRef(false);
  const closing = useRef(false);
  const [view, setView] = useState<View>(FIT);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const { images, index } = gallery;
  const item = images[index]!;
  const count = images.length;
  // another website's picture, which a browser may only show: its address is copied, and there is nothing to save
  const mayRead = readable(item.src);
  const copyLabel = t(copied ? 'chat.gallery.copied' : mayRead ? 'chat.gallery.copy' : 'ctx.copyLink');
  const chat = parseChatAttr(item.chat ?? null);
  const shown = useWhole(item.src);

  const fit = useCallback((v: View): View => {
    const i = img.current;
    const s = stage.current;
    return i && s ? clampView(v, { width: i.offsetWidth, height: i.offsetHeight }, { width: s.clientWidth, height: s.clientHeight }) : FIT;
  }, []);
  /** a point on screen, from the stage's centre */
  const fromCentre = (x: number, y: number): Point => {
    const r = stage.current!.getBoundingClientRect();
    return { x: x - (r.left + r.width / 2), y: y - (r.top + r.height / 2) };
  };

  useEffect(() => { setView(FIT); }, [index]);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    const el = img.current;
    const to = el ? thumbOf(item.src, root.current) : null;
    if (!el || !to || reduced()) { closeGallery(); return; }
    el.style.transition = 'none';
    const done = el.animate([{ transform: el.style.transform || 'none' }, { transform: over(el, to), opacity: 0.6 }], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' });
    for (const c of root.current?.querySelectorAll('[data-viewer-chrome]') ?? []) c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' });
    done.onfinish = () => closeGallery();
  }, [item.src]);

  const copy = useCallback(() => {
    void (mayRead ? copyImage(item.src) : navigator.clipboard.writeText(item.src)).then(
      () => { setCopied(true); setTimeout(() => setCopied(false), COPIED_MS); },
      () => pushToast({ title: tr('ctx.copyFailed'), level: 'error' }),
    );
  }, [item.src, mayRead]);

  // focus moves in, stays in, and goes back to where it was (the thumbnail) on close
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => root.current?.focus());
    return () => { prev?.focus?.(); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || editable(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const zoomed = view.scale > 1;
      const handled = (fn: () => void) => { e.preventDefault(); fn(); };
      if (e.key === 'Escape') return handled(close);
      if (mod && e.key.toLowerCase() === 'c' && !getSelection()?.toString()) return handled(copy);
      if (mod || e.altKey) return;
      if (e.key === 'Tab') {
        const items = [...(root.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((x) => x.offsetParent !== null);
        const first = items[0];
        const last = items[items.length - 1];
        if (first && last && e.shiftKey && (document.activeElement === first || document.activeElement === root.current)) handled(() => last.focus());
        else if (first && last && !e.shiftKey && document.activeElement === last) handled(() => first.focus());
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const by = e.key === 'ArrowLeft' ? 1 : -1;
        return handled(() => (zoomed ? setView((v) => fit({ ...v, x: v.x + by * PAN_STEP })) : stepGallery(by === 1 ? -1 : 1)));
      }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && zoomed) return handled(() => setView((v) => fit({ ...v, y: v.y + (e.key === 'ArrowUp' ? 1 : -1) * PAN_STEP })));
      if (e.key === 'Home') return handled(() => goGallery(0));
      if (e.key === 'End') return handled(() => goGallery(count - 1));
      if (e.key === '+' || e.key === '=') return handled(() => setView((v) => fit(zoomAt(v, v.scale * 2))));
      if (e.key === '-' || e.key === '_') return handled(() => setView((v) => fit(zoomAt(v, v.scale / 2))));
      if (e.key === '0') return handled(() => setView(FIT));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view.scale, count, close, copy, fit]);

  // the wheel zooms about the pointer (a trackpad's pinch arrives as a wheel too); not passive, so the page stays put
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const at = fromCentre(e.clientX, e.clientY);
      setView((v) => fit(zoomAt(v, wheelScale(v.scale, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY), at)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [fit]);

  // the current thumbnail stays in sight
  useLayoutEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [index]);

  /** grows out of the thumbnail it opened from, once */
  const onLoad = () => {
    const el = img.current;
    const box = stage.current;
    if (!el || !box) return;
    // a small copy takes the room the whole picture will
    if (isSmall(shown)) {
      const pad = getComputedStyle(box);
      const room = { w: box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), h: box.clientHeight - 16 };
      el.style.width = `${Math.floor(el.naturalWidth * Math.min(room.w / el.naturalWidth, room.h / el.naturalHeight))}px`;
    } else el.style.width = '';
    if (grown.current) return;
    grown.current = true;
    if (!gallery.from || reduced()) return;
    el.animate([{ transform: over(el, gallery.from), opacity: 0.6 }, { transform: 'none', opacity: 1 }], { duration: MORPH_MS, easing: 'cubic-bezier(.22,1,.36,1)' });
  };

  // a drag pans a zoomed picture and swipes a fitted one; two fingers pinch
  const pointers = useRef(new Map<number, Point>());
  const start = useRef<{ x: number; y: number; view: View; pinch?: number; moved: boolean } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    start.current = { x: e.clientX, y: e.clientY, view, moved: false, ...(pts.length === 2 ? { pinch: Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) } : {}) };
    setDragging(true);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    if (s.pinch && pts.length === 2) {
      const d = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      const mid = fromCentre((pts[0]!.x + pts[1]!.x) / 2, (pts[0]!.y + pts[1]!.y) / 2);
      setView(fit(zoomAt(s.view, s.view.scale * (d / s.pinch), mid)));
      s.moved = true;
      return;
    }
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) s.moved = true;
    if (s.view.scale > 1) setView(fit({ ...s.view, x: s.view.x + dx, y: s.view.y + dy }));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size) return;
    start.current = null;
    setDragging(false);
    if (!s || s.pinch) return;
    if (s.view.scale === 1 && count > 1) {
      const step = swipeStep(e.clientX - s.x, e.clientY - s.y);
      if (step) { stepGallery(step); return; }
    }
    // a click beside the picture closes
    if (!s.moved && e.target === e.currentTarget && view.scale === 1) close();
  };

  const name = item.title ?? t('chat.gallery.viewer');
  const said = useSpot('layer');
  const chrome = { initial: { opacity: 0, scale: 0.96 }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.2, ease: EASE_OUT } } as const;

  return (
    <div ref={root} {...said.here} role="dialog" aria-modal="true" aria-label={name} tabIndex={-1} className="fixed inset-0 z-50 flex flex-col text-fg outline-none select-none">
      <div data-viewer-chrome className="ab-scrim absolute inset-0 bg-[color-mix(in_srgb,var(--ab-content)_97%,transparent)]" />
      <motion.div {...chrome} data-viewer-chrome className="relative grid h-[52px] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 px-3">
        <span />
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-copy font-medium">{item.title ?? ''}</span>
          {count > 1 ? <span className="shrink-0 text-ui text-muted tabular-nums" aria-live="polite">{index + 1} / {count}</span> : null}
        </div>
        <div className="flex items-center justify-end gap-1">
          {chat ? <Tooltip label={t('library.goToChat')}><button type="button" aria-label={t('library.goToChat')} onClick={() => void goToChat(chat)} className={ROUND}><Icon icon={MessageCircle} size={18} /></button></Tooltip> : null}
          {mayRead ? <Tooltip label={t('chat.media.download')}><button type="button" aria-label={t('chat.media.download')} onClick={() => void savePicture(item.src, item.title)} className={ROUND}><Icon icon={Download} size={18} /></button></Tooltip> : null}
          <Tooltip label={copyLabel}>
            <button type="button" aria-label={copyLabel} onClick={copy} className={ROUND}><Icon icon={copied ? Check : Copy} size={18} /></button>
          </Tooltip>
          <Tooltip label={t('common.close')}><button type="button" aria-label={t('common.close')} onClick={close} className={ROUND}><Icon icon={X} size={18} /></button></Tooltip>
        </div>
      </motion.div>
      <div className="relative shrink-0"><SaidHere spot={said} look="strip" /></div>
      <div
        ref={stage}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(e) => setView((v) => (v.scale > 1 ? FIT : fit(zoomAt(v, ZOOM_TAP, fromCentre(e.clientX, e.clientY)))))}
        className={cn('relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden', count > 1 ? 'px-16' : 'px-6', view.scale > 1 ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in')}
      >
        <img
          ref={img}
          key={item.src}
          src={shown}
          alt={item.title ?? ''}
          draggable={false}
          onLoad={onLoad}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, transition: dragging ? 'none' : 'transform 180ms cubic-bezier(.22,1,.36,1)' }}
          className="pointer-events-none max-h-full max-w-full rounded-[8px] object-contain py-2"
        />
        {count > 1 ? (
          <motion.div {...chrome} data-viewer-chrome className="pointer-events-none absolute inset-0">
            <button type="button" aria-label={t('chat.gallery.previous')} onPointerDown={(e) => e.stopPropagation()} onClick={() => stepGallery(-1)} className={cn(SIDE, 'pointer-events-auto start-4')}><Icon icon={ChevronLeft} size={20} /></button>
            <button type="button" aria-label={t('chat.gallery.next')} onPointerDown={(e) => e.stopPropagation()} onClick={() => stepGallery(1)} className={cn(SIDE, 'pointer-events-auto end-4')}><Icon icon={ChevronRight} size={20} /></button>
          </motion.div>
        ) : null}
      </div>
      {count > 1 ? (
        <motion.div {...chrome} data-viewer-chrome className="relative shrink-0">
          <div ref={strip} role="group" aria-label={t('chat.gallery.strip')} className="mx-auto flex max-w-full gap-1.5 overflow-x-auto px-4 pt-2 pb-4 [scrollbar-width:none]">
            {images.map((im, i) => (
              <button
                key={`${im.src}-${i}`}
                type="button"
                aria-label={t('chat.gallery.picture', { n: i + 1, total: count })}
                aria-current={i === index ? 'true' : undefined}
                onClick={() => goGallery(i)}
                className={cn('squircle relative size-12 shrink-0 overflow-hidden rounded-[8px] outline-none first:ms-auto last:me-auto', i === index ? 'shadow-[0_0_0_2px_var(--ab-fg)]' : 'opacity-55 hover:opacity-100')}
              >
                <img src={im.src} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
              </button>
            ))}
          </div>
        </motion.div>
      ) : null}
    </div>
  );
}
