// The Dashboard: the cards the bots keep (protocol dashboard.ts), in the chat's place, on 4 equal columns of 136px rows
// packed densely in the board's order. A card moves by its grip (the others step aside as it passes over them; the
// arrows on the grip move it a place along the order) and resizes from its corner (the slot snaps to whole cells that
// fit the card; the arrows on the corner add or take a column or a row). Its ⋯ menu sizes it, asks its bot to refresh
// it, or deletes it (with an Undo). Each change shows at once and goes to the computer in order; one that fails puts
// the board back as the computer has it. A card with a refresh nobody allowed yet shows that exact URL or command over
// its data with Allow and Don't allow; only this computer's own window can allow it.
import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { DASHBOARD_PRESETS, sizeFits, type Dashboard, type DashboardCard, type GridSize } from '@appubot/protocol';
import { AlertTriangle, AppWindow, Globe, GripVertical, LayoutDashboard, MoreHorizontal, RefreshCw, RotateCw, Terminal, Trash2 } from '../../components/ui/icons';
import { Button, Icon, Menu, Spinner, Tooltip, cn, type MenuItems } from '../../components/ui';
import { PageFrame } from '../../components/layout/PageHeader';
import { useEscapeClosesPage } from '../../components/layout/pageEscape';
import { useThisComputer } from '../cloud/thisComputer';
import { activeComputer, errorMessage, rpc } from '../../lib/gateway';
import { toastCallError } from '../../lib/actions';
import { dismissToast, getState, isSideView, pushToast, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { playSound } from '../../lib/sounds';
import { native } from '../../lib/native';
import { useWindowEntry } from './windowEntry';
import { remember, useRemembered } from '../../lib/remembered';
import { IS_WEB } from '../../lib/platform';
import { t as tr, useLocale, useT } from '../../lib/i18n';
import { CardBody } from './cardBodies';
import { DashboardStart, askFor, draftTo, useBoardBot } from './DashboardStart';
import { TemplateMenu } from './TemplatePicks';
import { reloadCard } from './cardFrame';
import { useSize } from '../../components/charts/charts';
import { beforeOf, columnWidth, keyedIndex, keyedSize, reorder, sizePx, smallestSize, snapSize } from './dashboardLayout';
import './dashboard.css';

const KEY = 'dashboard';
/** the slide of the cards a person's change moves, and the settle of a resized card into its slot */
const SLIDE = { duration: 160, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
const SETTLE = { duration: 160, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
/** kinds whose body may draw past the card (a chart's tooltip, a number's line) or run to its edges (.dash-bleed) */
const OVERFLOWS = new Set<DashboardCard['kind']>(['number', 'chart', 'gauge', 'kpis', 'code', 'mermaid', 'app']);

/** an Allow's answer: the board as the computer has it now */
const keep = (p: Promise<Dashboard>): void => { void p.then((d) => remember(KEY, d), (e: unknown) => toastCallError(e)); };
const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
const slotOf = (root: ParentNode | null | undefined, id: string): HTMLElement | null => root?.querySelector<HTMLElement>(`[data-slot="${CSS.escape(id)}"]`) ?? null;

/**
 * The person's changes, one after another: each shows at once and goes to the computer in order, and the computer's
 * answer shows only once none is left to go. One that fails tells why and puts the board back as the computer has it.
 */
let queue: Promise<unknown> = Promise.resolve();
let pending = 0;
function change(next: Dashboard, send: () => Promise<Dashboard>, failTitle: string): Promise<boolean> {
  remember(KEY, next);
  pending++;
  const done = queue.then(send).then(
    (d) => { pending--; if (!pending) remember(KEY, d); return true; },
    (e: unknown) => {
      pending--;
      toastCallError(e, failTitle);
      void rpc('dashboard.get').then((d) => remember(KEY, d), () => undefined);
      return false;
    },
  );
  queue = done;
  return done;
}

/**
 * Asking a card's bot: in the main window its chat opens with the request added to what's already typed there, left
 * for the person to send; in the Dashboard's own window the request goes at once and the bot's chat comes forward in
 * the main window (a toast says so when it didn't go, and nothing opens).
 */
function askBot(card: DashboardCard, text: string): void {
  if (isSideView()) {
    const name = getState().bots.find((b) => b.id === card.botId)?.name ?? '';
    rpc('chat.send', { botId: card.botId!, text }).then(
      () => native().openInApp({ botId: card.botId! }),
      (e: unknown) => pushToast({ title: tr('dashboard.askFailed', { name }), body: errorMessage(e) || tr('dashboard.tryAgain'), level: 'error' }),
    );
    return;
  }
  draftTo(card.botId!, text);
}

/** how long ⌘Z brings a removed card back: a little less than the 60 seconds the computer keeps it */
const RESTORE_MS = 55_000;

export function DashboardView() {
  const t = useT();
  const { data, failed, loading, reload } = useRemembered<Dashboard>(KEY, () => rpc('dashboard.get').catch(() => undefined));
  const cards = data?.cards ?? [];
  const bot = useBoardBot();
  // Escape goes back to the chat in the main window (the Dashboard's own window has no chat behind it)
  useEscapeClosesPage(!isSideView());
  return (
    <PageFrame bare titleHidden title={t('dashboard.title')} className="dash-board" computer={!isSideView()} actions={<WindowButton />}>
      <div className="dash-box flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2">
        {data && !cards.length ? <DashboardStart />
          : !data && failed && !loading ? <Notice text={t('dashboard.loadFailed')} action={<Button size="xs" variant="secondary" onClick={() => void reload()}>{t('workflows.tryAgain')}</Button>} />
            : !data ? <div role="status" aria-label={t('ui.loading')} className="flex flex-1 items-center justify-center"><Spinner size={18} className="text-muted" /></div> : null}
        {cards.length ? <><Board cards={cards} /><TemplateMenu onPick={(draft) => askFor(bot?.id, draft)} /></> : null}
      </div>
    </PageFrame>
  );
}

function WindowButton() {
  const t = useT();
  const open = useWindowEntry();
  if (!open) return null;
  const label = t('dashboard.openWindow');
  return (
    <Tooltip label={label} side="bottom">
      <button type="button" aria-label={label} onClick={open} className="page-top-icon"><Icon icon={AppWindow} size={17} /></button>
    </Tooltip>
  );
}

/**
 * A drag's moves and its end, heard on the window: the dragged card's node can move in the page as the order changes,
 * which drops its pointer capture, and its release must still end the drag.
 */
function follow(pointer: number, move: (e: PointerEvent) => void, end: () => void): void {
  const onMove = (e: PointerEvent) => { if (e.pointerId === pointer) move(e); };
  const onEnd = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onEnd, true);
    window.removeEventListener('pointercancel', onEnd, true);
    end();
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onEnd, true);
  window.addEventListener('pointercancel', onEnd, true);
}

function Notice({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="dash-notice flex items-center gap-2 p-3">
      <Icon icon={LayoutDashboard} size={16} className="shrink-0 text-muted" />
      <p className="min-w-0 flex-1 text-[14px] leading-5 text-[var(--page-muted)]">{text}</p>
      {action}
    </div>
  );
}

/**
 * The cards' slide from where they were: `capture` notes where every slot is before a change of the person's, and
 * after it renders each slot that moved slides from there (bots' and other devices' changes just appear). While a
 * slide runs, `busy` holds a drag's next step.
 */
function useSlide(grid: RefObject<HTMLElement | null>) {
  const before = useRef<Map<string, DOMRect> | null>(null);
  const running = useRef(0);
  useLayoutEffect(() => {
    const was = before.current;
    const root = grid.current;
    if (!was || !root) return;
    before.current = null;
    if (reducedMotion()) return;
    for (const el of root.querySelectorAll<HTMLElement>('[data-slot]')) {
      const a = was.get(el.dataset.slot!);
      if (!a) continue;
      const b = el.getBoundingClientRect();
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      running.current++;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], SLIDE).finished
        .catch(() => undefined).finally(() => { running.current--; });
    }
  });
  const capture = () => {
    const m = new Map<string, DOMRect>();
    grid.current?.querySelectorAll<HTMLElement>('[data-slot]').forEach((el) => m.set(el.dataset.slot!, el.getBoundingClientRect()));
    before.current = m;
    // a change that renders nothing new doesn't leave it for a later one
    requestAnimationFrame(() => requestAnimationFrame(() => { if (before.current === m) before.current = null; }));
  };
  return { capture, busy: () => running.current > 0 };
}

interface Resizing { id: string; width: number; height: number; size: GridSize }

function Board({ cards }: { cards: DashboardCard[] }) {
  const t = useT();
  const [grid, { width }] = useSize<HTMLDivElement>();
  const slide = useSlide(grid);
  const colW = columnWidth(width);
  const [order, setOrder] = useState<string[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [resizing, setResizing] = useState<Resizing | null>(null);
  const settle = useRef<{ id: string; width: number; height: number } | null>(null);

  // a resized card settles from where the pointer left it into its slot
  useLayoutEffect(() => {
    const s = settle.current;
    if (!s) return;
    settle.current = null;
    const card = slotOf(grid.current, s.id)?.querySelector<HTMLElement>('.dash-card');
    if (!card || reducedMotion()) return;
    const to = card.getBoundingClientRect();
    card.animate([{ width: `${s.width}px`, height: `${s.height}px` }, { width: `${to.width}px`, height: `${to.height}px` }], SETTLE);
  });

  const byId = new Map(cards.map((c) => [c.id, c]));
  const ids = order ? [...order.filter((id) => byId.has(id)), ...cards.filter((c) => !order.includes(c.id)).map((c) => c.id)] : cards.map((c) => c.id);
  const failTitle = t('dashboard.changeFailed');

  const commitOrder = (id: string, next: string[]) => {
    if (next.join() === cards.map((c) => c.id).join()) return;
    void change({ cards: next.map((x) => byId.get(x)!).filter(Boolean) }, () => rpc('dashboard.move', { id, before: beforeOf(next, id) }), failTitle);
  };
  const commitSize = (card: DashboardCard, size: GridSize) => {
    if (size.w === card.w && size.h === card.h) return;
    if (!sizeFits(card.kind, card.data, size.w, size.h)) return;
    void change({ cards: cards.map((c) => (c.id === card.id ? { ...c, ...size } : c)) }, () => rpc('dashboard.resize', { id: card.id, ...size }), failTitle);
  };
  const remove = (card: DashboardCard) => {
    slide.capture();
    void change({ cards: cards.filter((c) => c.id !== card.id) }, () => rpc('dashboard.remove', { id: card.id }), failTitle).then((ok) => {
      if (!ok) return;
      const toast = `dashboard-removed-${card.id}`;
      const undo = () => void rpc('dashboard.restore', { id: card.id }).then((d) => remember(KEY, d), (e: unknown) => toastCallError(e, failTitle));
      pushDone({ id: toast, title: t('dashboard.removed'), level: 'info', actions: [{ label: t('dashboard.undo'), primary: true, onClick: () => { dismissToast(toast); undo(); } }] }, undo, RESTORE_MS);
    });
  };

  /** the grip under the pointer: the card stays in the grid and the others step aside as the pointer enters them */
  const beginMove = (card: DashboardCard) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || resizing) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    let live = cards.map((c) => c.id);
    let over: string | null = null;
    setMoving(card.id);
    setOrder(live);
    const move = (ev: PointerEvent) => {
      const hit = document.elementsFromPoint(ev.clientX, ev.clientY).map((n) => n.closest<HTMLElement>('[data-slot]')).find((s) => s && grid.current?.contains(s));
      const id = hit?.dataset.slot ?? null;
      if (id === over) return;
      if (slide.busy()) return;
      over = id;
      if (!id || id === card.id) return;
      const next = reorder(live, live.indexOf(card.id), live.indexOf(id));
      if (next.join() === live.join()) return;
      slide.capture();
      live = next;
      setOrder(live);
    };
    const end = () => {
      setMoving(null);
      setOrder(null);
      commitOrder(card.id, live);
    };
    follow(e.pointerId, move, end);
  };

  /** the corner under the pointer: the card follows it, its slot snapping to the nearest cells that fit */
  const beginResize = (card: DashboardCard) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || moving || !grid.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const slot = slotOf(grid.current, card.id)!.getBoundingClientRect();
    const box = grid.current.getBoundingClientRect();
    const rtl = getComputedStyle(grid.current).direction === 'rtl';
    const least = sizePx(smallestSize(card), colW);
    const most = { width: rtl ? slot.right - box.left : box.right - slot.left, height: sizePx({ w: 1, h: 4 }, colW).height };
    const sx = e.clientX;
    const sy = e.clientY;
    let now: Resizing = { id: card.id, width: slot.width, height: slot.height, size: { w: card.w, h: card.h } };
    setResizing(now);
    const move = (ev: PointerEvent) => {
      const width = Math.min(most.width, Math.max(least.width, slot.width + (ev.clientX - sx) * (rtl ? -1 : 1)));
      const height = Math.min(most.height, Math.max(least.height, slot.height + ev.clientY - sy));
      const size = snapSize(card, width, height, colW);
      if (size.w !== now.size.w || size.h !== now.size.h) slide.capture();
      now = { id: card.id, width, height, size };
      setResizing(now);
    };
    const end = () => {
      settle.current = { id: card.id, width: now.width, height: now.height };
      setResizing(null);
      commitSize(card, now.size);
    };
    follow(e.pointerId, move, end);
  };

  const keyMove = (card: DashboardCard) => (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const now = cards.map((c) => c.id);
    const to = keyedIndex(now.indexOf(card.id), now.length, e.key, getComputedStyle(e.currentTarget).direction === 'rtl');
    if (to === null) return;
    e.preventDefault();
    slide.capture();
    commitOrder(card.id, reorder(now, now.indexOf(card.id), to));
    requestAnimationFrame(() => slotOf(grid.current, card.id)?.querySelector<HTMLElement>('.dash-grip')?.focus());
  };
  const keySize = (card: DashboardCard) => (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const size = keyedSize(card, e.key, getComputedStyle(e.currentTarget).direction === 'rtl');
    if (!size) return;
    e.preventDefault();
    slide.capture();
    commitSize(card, size);
  };
  const resize = (card: DashboardCard, size: GridSize) => { slide.capture(); commitSize(card, size); };

  return (
    <div ref={grid} className="dash-grid">
      {width ? ids.map((id) => {
        const card = byId.get(id)!;
        const sizing = resizing?.id === id ? resizing : null;
        return (
          <CardFrame
            key={id}
            card={card}
            size={sizing?.size ?? card}
            float={sizing ? { width: sizing.width, height: sizing.height } : null}
            moving={moving === id}
            onMove={beginMove(card)}
            onMoveKey={keyMove(card)}
            onResize={beginResize(card)}
            onResizeKey={keySize(card)}
            onSize={(s) => resize(card, s)}
            onRemove={() => remove(card)}
          />
        );
      }) : null}
    </div>
  );
}

function CardFrame({ card, size, float, moving, onMove, onMoveKey, onResize, onResizeKey, onSize, onRemove }: {
  card: DashboardCard; size: GridSize; float: { width: number; height: number } | null; moving: boolean;
  onMove: (e: ReactPointerEvent<HTMLButtonElement>) => void; onMoveKey: (e: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onResize: (e: ReactPointerEvent<HTMLButtonElement>) => void; onResizeKey: (e: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onSize: (size: GridSize) => void; onRemove: () => void;
}) {
  const t = useT();
  const bot = useStore((s) => (card.botId ? s.bots.find((b) => b.id === card.botId) : undefined));
  const asking = !!card.source && !card.source.allowed;
  const from = bot && card.request ? `${bot.name} · “${card.request}”` : bot ? bot.name : card.request ?? null;
  const options = t('dashboard.options', { title: card.title });
  const chosen = (act: () => void) => () => { playSound('select'); act(); };
  const items: MenuItems = [
    ...DASHBOARD_PRESETS.filter((p) => sizeFits(card.kind, card.data, p.w, p.h)).map((p) => ({
      label: t(`dashboard.size.${p.id}`), radio: true, checked: card.w === p.w && card.h === p.h, onSelect: chosen(() => onSize({ w: p.w, h: p.h })),
    })),
    'separator',
    ...(bot ? [{ label: t('dashboard.askBot', { name: bot.name }), icon: RefreshCw, onSelect: chosen(() => askBot(card, t('dashboard.askDraft', { title: card.title, id: card.id }))) }] : []),
    ...(card.kind === 'app' ? [{ label: t('dashboard.reload'), icon: RotateCw, onSelect: chosen(() => reloadCard(card.id)) }] : []),
    { label: t('dashboard.remove'), icon: Trash2, onSelect: chosen(onRemove) },
  ];
  return (
    <div data-slot={card.id} className={cn('dash-slot', float && 'dash-slot-target')} style={{ gridColumn: `span ${size.w}`, gridRow: `span ${size.h}` }}>
      <article
        aria-label={card.title}
        className={cn('dash-card squircle flex min-w-0 flex-col gap-1', moving && 'dash-moving', float && 'dash-floating')}
        style={float ? { width: float.width, height: float.height } : undefined}
      >
        <header className={cn('flex shrink-0 items-center gap-1', card.kind === 'chart' ? 'min-h-[38px]' : 'min-h-7')}>
          <button
            type="button"
            className="dash-grip dash-control -ms-1 grid h-6 w-5 shrink-0 place-items-center rounded-[6px]"
            aria-label={t('dashboard.moveCard', { title: card.title })}
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
            onPointerDown={onMove}
            onKeyDown={onMoveKey}
          >
            <Icon icon={GripVertical} size={14} />
          </button>
          <div className="flex min-w-0 flex-1 flex-col items-start">
            <h3 dir="auto" className="w-full truncate text-[14px] leading-5 font-semibold tracking-[-0.1px] text-[var(--page-fg)]">{card.title}</h3>
            {from ? <p dir="auto" className="w-full truncate text-[12px] leading-[18px] text-[var(--page-muted)]">{from}</p> : null}
          </div>
          {card.source?.allowed ? <SelfMark failed={!!card.error} /> : null}
          <Menu
            label={options}
            items={items}
            scrollAfter={items.length}
            trigger={(p) => (
              <button {...p} type="button" aria-label={options} className="dash-menu dash-control grid size-6 shrink-0 place-items-center rounded-[6px]">
                <Icon icon={MoreHorizontal} size={14} />
              </button>
            )}
          />
        </header>
        <div className="relative min-h-0 flex-1">
          <div className={cn('h-full', !OVERFLOWS.has(card.kind) && 'overflow-hidden', asking && 'invisible')}>
            <CardBody card={card} />
          </div>
          {asking ? <SourceAsk card={card} /> : null}
          {card.network && !card.network.allowed ? <NetworkAsk card={card} /> : null}
        </div>
        <button type="button" className="dash-corner" aria-label={t('dashboard.resizeCard', { title: card.title })} aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" onPointerDown={onResize} onKeyDown={onResizeKey} />
      </article>
    </div>
  );
}

/** a card that refreshes itself: the mark, or a warning when its last refresh failed (why stays on the computer) */
function SelfMark({ failed }: { failed: boolean }) {
  const t = useT();
  const label = failed ? t('dashboard.selfFailed') : t('dashboard.selfUpdating');
  return (
    <Tooltip label={label}>
      <span role="img" tabIndex={0} aria-label={label} className={cn('dash-control grid size-5 shrink-0 place-items-center rounded-[6px]', failed ? 'text-warning' : 'text-[var(--page-muted)]')}>
        <Icon icon={failed ? AlertTriangle : RefreshCw} size={13} />
      </span>
    </Tooltip>
  );
}

/**
 * The sites a card asks to reach, over the foot of its body: the card works meanwhile, with no network. Only the computer's own
 * window allows them (handlers.ts), the list exactly as shown here.
 */
function NetworkAsk({ card }: { card: DashboardCard }) {
  const t = useT();
  const origins = card.network!.origins;
  const canAllow = activeComputer() === 'local' && !IS_WEB;
  return (
    <div className="dash-ask squircle absolute inset-x-0 bottom-0 flex max-h-full flex-col gap-2 p-2.5">
      <div className="flex min-h-0 items-start gap-2">
        <Icon icon={Globe} size={14} className="mt-[2px] shrink-0 text-muted" />
        <code dir="ltr" className="dash-scroll min-h-0 flex-1 overflow-y-auto font-mono text-[11.5px] leading-[1.45] break-all whitespace-pre-wrap text-fg select-text">{origins.map((o) => o.replace(/^https:\/\//, '')).join('\n')}</code>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-1.5">
        {canAllow ? null : <AllowThere />}
        <Button size="xs" variant="ghost" onClick={() => keep(rpc('dashboard.denyNetwork', { id: card.id }))}>{t('dashboard.dontAllow')}</Button>
        {canAllow ? <Button size="xs" variant="primary" onClick={() => keep(rpc('dashboard.allowNetwork', { id: card.id, origins }))}>{t('dashboard.allow')}</Button> : null}
      </div>
    </div>
  );
}

/** where an ask can be allowed, when not from here: AppuBot on that computer itself */
function AllowThere() {
  const t = useT();
  const { name } = useThisComputer();
  const text = t('dashboard.allowThere', { name });
  return <span title={text} className="min-w-0 flex-1 truncate text-note text-muted">{text}</span>;
}

/** "every 5 min", in the app's language */
function useEvery(seconds: number): string {
  const locale = useLocale();
  const hours = seconds % 3600 === 0;
  return new Intl.NumberFormat(locale, { style: 'unit', unit: hours ? 'hour' : 'minute', unitDisplay: 'short' }).format(hours ? seconds / 3600 : Math.round(seconds / 60));
}

function SourceAsk({ card }: { card: DashboardCard }) {
  const t = useT();
  const s = card.source!;
  const every = useEvery(s.everyS);
  // a URL or a command run on the computer, again and again: the computer's own window allows it (handlers.ts)
  const canAllow = activeComputer() === 'local' && !IS_WEB;
  return (
    <div className="dash-ask squircle absolute inset-0 flex flex-col gap-2 p-2.5">
      <div className="flex min-h-0 flex-1 items-start gap-2">
        <Icon icon={s.kind === 'url' ? Globe : Terminal} size={14} className="mt-[2px] shrink-0 text-muted" />
        <div className="dash-scroll flex min-h-0 flex-1 flex-col gap-1 self-stretch overflow-y-auto">
          <code dir="ltr" className="font-mono text-[11.5px] leading-[1.45] break-all whitespace-pre-wrap text-fg select-text">{s.target}</code>
          <span className="text-note tabular-nums text-muted">{t('dashboard.every', { time: every })}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-1.5">
        {canAllow ? null : <AllowThere />}
        <Button size="xs" variant="ghost" onClick={() => keep(rpc('dashboard.deny', { id: card.id }))}>{t('dashboard.dontAllow')}</Button>
        {canAllow ? <Button size="xs" variant="primary" onClick={() => keep(rpc('dashboard.allow', { id: card.id, target: s.target }))}>{t('dashboard.allow')}</Button> : null}
      </div>
    </div>
  );
}
