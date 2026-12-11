// Dragging files and folders in the Library with the mouse. A press on a file (or a picked one: the whole pick) or a
// folder becomes a drag after a few pixels; a chip follows the pointer saying what goes where, or why it can't.
// What can take a drop says so with `data-drop` (a DropSpot as JSON) and its name in `data-drop-name`; the one under the
// pointer gets `data-drop-on` (into, before or after) while it would take it, and `data-flash` for a moment once it
// has. Resting on something with `data-spring` opens it; near a `data-drag-scroll` list's edge the list scrolls. Esc
// stops the drag, and the click that ends one opens nothing.
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { LibraryFolder, LibraryItem } from '@appubot/protocol';
import { ArrowRight, Folder, File as FileIcon, Unavailable } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { t, tn, useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { DRAG_START, FLASH_MS, SPRING_MS, botOfFiles, dragScroll, land, zoneOf, type DropSpot, type Dragged, type Landing } from './drag';
import { itemName } from './LibraryItems';

export interface DragOps {
  /** what is being dragged: set as a drag starts and cleared as it ends */
  dragging: Dragged | null;
  /** a press on a file: it (or, if it is picked, everything picked) is dragged once the pointer has moved far enough */
  pressFile(e: ReactPointerEvent, item: LibraryItem): void;
  /** a press on a folder's row or tile */
  pressFolder(e: ReactPointerEvent, folder: LibraryFolder): void;
}

export const DragContext = createContext<DragOps | null>(null);
export const useDragOps = (): DragOps | null => useContext(DragContext);

/** what the chip's second line says */
type Hint = { ok: true; name: string } | { ok: false; why: 'otherBot' | 'mixed' } | null;

export function useDrag(o: {
  folders: readonly LibraryFolder[] | null;
  /** off while the selection bar is working or a name is being typed */
  on: boolean;
  /** the files a press on one drags (null: it can't be) */
  filesOf: (item: LibraryItem) => LibraryItem[] | null;
  /** a landing: what went where (the spot's element flashes) */
  onDrop: (d: Dragged, spot: DropSpot, landing: Exclude<Landing, null | { ok: false }>) => void;
  /** a rest on something that opens (a closed row, a crumb, a tile) */
  onSpring: (spring: string) => void;
  /** a drag started or ended */
  onDragging?: (d: Dragged | null) => void;
}): { ops: DragOps; chip: ReactNode } {
  const [dragging, setDragging] = useState<Dragged | null>(null);
  const [hint, setHint] = useState<Hint>(null);
  const live = useRef(o);
  live.current = o;
  const chip = useRef<HTMLDivElement>(null);
  const pos = useRef({ x: 0, y: 0 });

  const press = (e: ReactPointerEvent, what: () => Dragged | null) => {
    if (!live.current.on || e.button !== 0 || e.pointerType === 'touch' || !live.current.folders) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let d: Dragged | null = null;
    let over: HTMLElement | null = null;
    let landing: Landing = null;
    let spot: DropSpot | null = null;
    let spring = 0;
    let frame = 0;
    const root = document.documentElement;
    const mark = (el: HTMLElement | null, zone?: string) => {
      if (over && over !== el) over.removeAttribute('data-drop-on');
      over = el;
      if (el && zone) el.setAttribute('data-drop-on', zone);
      else el?.removeAttribute('data-drop-on');
    };
    const find = () => {
      const { x, y } = pos.current;
      const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-drop]') ?? null;
      const before = over;
      let next: Landing = null;
      let nextSpot: DropSpot | null = null;
      if (el && d) {
        try { nextSpot = JSON.parse(el.dataset.drop!) as DropSpot; } catch { nextSpot = null; }
        if (nextSpot) {
          const r = el.getBoundingClientRect();
          const zone = zoneOf(y, r.top, r.height, nextSpot.kind === 'folder' && !!nextSpot.lines && d.kind === 'folder');
          next = land(d, nextSpot, live.current.folders ?? [], zone);
        }
      }
      landing = next;
      spot = nextSpot;
      mark(el, next?.ok ? next.zone : undefined);
      setHint(next ? (next.ok ? { ok: true, name: d && next.zone !== 'into' ? lineName(d, next.into) : el?.dataset.dropName ?? '' } : { ok: false, why: next.why }) : null);
      if (el !== before) {
        clearTimeout(spring);
        const s = el?.dataset.spring;
        if (s) spring = window.setTimeout(() => live.current.onSpring(s), SPRING_MS);
      }
    };
    /** a folder put between siblings goes into the folder (or bot top) holding them: named, unless it is already there */
    const lineName = (dragged: Dragged, into: string | null) => {
      if (dragged.kind !== 'folder' || into === dragged.folder.parentId) return '';
      if (into) return live.current.folders?.find((x) => x.id === into)?.name ?? '';
      return useStore.getState().bots.find((b) => b.id === dragged.folder.botId)?.name ?? '';
    };
    const tick = () => {
      const { x, y } = pos.current;
      const list = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-drag-scroll]');
      if (list) {
        const r = list.getBoundingClientRect();
        const dy = dragScroll(y, r.top, r.bottom);
        if (dy) { list.scrollTop += dy; find(); }
      }
      frame = requestAnimationFrame(tick);
    };
    const place = () => { if (chip.current) chip.current.style.transform = `translate(${pos.current.x + 12}px, ${pos.current.y + 14}px)`; };
    const move = (ev: PointerEvent) => {
      pos.current = { x: ev.clientX, y: ev.clientY };
      if (!d) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < DRAG_START) return;
        d = what();
        if (!d) { stop(); return; }
        root.setAttribute('data-lib-dragging', '');
        setDragging(d);
        live.current.onDragging?.(d);
        frame = requestAnimationFrame(tick);
        requestAnimationFrame(place);
      }
      place();
      find();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      clearTimeout(spring);
      mark(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', key, true);
      if (!d) return;
      root.removeAttribute('data-lib-dragging');
      setDragging(null);
      setHint(null);
      live.current.onDragging?.(null);
      // the click this press ends in opens nothing
      const eat = (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation(); };
      window.addEventListener('click', eat, true);
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
    };
    const up = () => {
      const el = over;
      const done = d && spot && landing?.ok ? { d, spot, landing } : null;
      stop();
      if (!done) return;
      live.current.onDrop(done.d, done.spot, done.landing);
      if (el) {
        el.setAttribute('data-flash', '');
        setTimeout(() => el.removeAttribute('data-flash'), FLASH_MS);
      }
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !d) return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', key, true);
  };

  useEffect(() => () => document.documentElement.removeAttribute('data-lib-dragging'), []);

  return {
    ops: {
      dragging,
      pressFile: (e, item) => press(e, () => { const files = live.current.filesOf(item); return files?.length ? { kind: 'files', files } : null; }),
      pressFolder: (e, folder) => press(e, () => ({ kind: 'folder', folder })),
    },
    chip: dragging ? createPortal(<Chip ref={chip} dragged={dragging} hint={hint} start={pos.current} />, document.body) : null,
  };
}

/** the chip by the pointer: what is dragged, then where it goes (or why it can't) */
function Chip({ ref, dragged, hint, start }: { ref: Ref<HTMLDivElement>; dragged: Dragged; hint: Hint; start: { x: number; y: number } }) {
  useT();
  const bots = useStore((s) => s.bots);
  const files = dragged.kind === 'files' ? dragged.files : [];
  const name = dragged.kind === 'folder' ? dragged.folder.name : files.length === 1 ? itemName(files[0]!) : tn('library.folder.files', files.length);
  const bot = bots.find((b) => b.id === (dragged.kind === 'folder' ? dragged.folder.botId : botOfFiles(files)))?.name ?? '';
  return (
    <div
      ref={ref}
      aria-hidden
      style={{ transform: `translate(${start.x + 12}px, ${start.y + 14}px)` }}
      className={cn(
        'pointer-events-none fixed start-0 top-0 z-[1000] flex max-w-[280px] flex-col gap-0.5 rounded-[8px] bg-[var(--ab-popover)] px-2.5 py-1.5 text-[13px] text-fg backdrop-blur',
        hint && !hint.ok ? 'shadow-[inset_0_0_0_1px_var(--ab-danger),0_6px_20px_rgba(0,0,0,0.16)]' : 'shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_16%,transparent),0_6px_20px_rgba(0,0,0,0.16)]',
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <Icon icon={dragged.kind === 'folder' ? Folder : FileIcon} size={14} className="shrink-0 text-muted" />
        <span className="truncate">{name}</span>
      </span>
      {hint?.ok && hint.name ? (
        <span className="flex min-w-0 items-center gap-1.5 text-accent">
          <Icon icon={ArrowRight} size={14} className="shrink-0" />
          <span className="truncate">{hint.name}</span>
        </span>
      ) : hint && !hint.ok ? (
        <span className="flex min-w-0 items-center gap-1.5 text-danger">
          <Icon icon={Unavailable} size={14} className="shrink-0" />
          <span className="truncate">{hint.why === 'mixed' ? t('library.drag.mixed') : t('library.drag.onlyIn', { name: bot })}</span>
        </span>
      ) : null}
    </div>
  );
}
