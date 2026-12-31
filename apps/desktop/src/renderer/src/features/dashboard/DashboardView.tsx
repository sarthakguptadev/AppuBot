// The Dashboard: the cards the bots keep (protocol dashboard.ts), in the chat's place, on 4 equal columns of 136px rows
// packed densely in the board's order. A card moves by its grip (the others step aside as it passes over them; the
// arrows on the grip move it a place along the order) and resizes from its corner (the slot snaps to whole cells that
// fit the card; the arrows on the corner add or take a column or a row). Its ⋯ menu sizes it, asks its bot to refresh
// it, or deletes it (with an Undo). Each change shows at once and goes to the computer in order; one that fails puts
// the board back as the computer has it. A card with a refresh nobody allowed yet shows that exact URL or command over
// its data with Allow and Don't allow (cardAsk.tsx).
import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { DASHBOARD_PRESETS, sizeFits, type Dashboard, type DashboardCard, type GridSize } from '@appubot/protocol';
import { AlertTriangle, GripVertical, LayoutDashboard, MoreHorizontal, RefreshCw, RotateCw, Trash2 } from '../../components/ui/icons';
import { Button, Icon, Menu, Spinner, Tooltip, cn, type MenuItems } from '../../components/ui';
import { PageFrame } from '../../components/layout/PageHeader';
import { useStartRead } from '../../components/layout/StartScreen';
import { useEscapeClosesPage } from '../../components/layout/pageEscape';
import { errorMessage, rpc } from '../../lib/gateway';
import { toastCallError } from '../../lib/actions';
import { dismissToast, getState, isSideView, pushToast, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { playSound } from '../../lib/sounds';
import { native } from '../../lib/native';
import { remember, useRemembered } from '../../lib/remembered';
import { t as tr, useT } from '../../lib/i18n';
import { CardBody } from './cardBodies';
import { draftTo } from '../chat/draftTo';
import { DashboardStart, askFor, useBoardBot } from './DashboardStart';
import { TemplateMenu } from './TemplatePicks';
import { NetworkAsk, Refused, SourceAsk } from './cardAsk';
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
      () => native().openInApp({ botId: card.botId!, computer: 'local' }),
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
  useStartRead('dashboard', !!data || failed);
  // Escape goes back to the chat in the main window (the Dashboard's own window has no chat behind it)
  useEscapeClosesPage(!isSideView());
  return (
    <PageFrame titleHidden title={t('dashboard.title')} className="dash-board" computer={!isSideView()}>
      <div className="dash-box flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2">
        {data && !cards.length ? <DashboardStart />
          : !data && failed && !loading ? <Notice text={t('dashboard.loadFailed')} action={<Button size="xs" variant="secondary" onClick={() => void reload()}>{t('workflows.tryAgain')}</Button>} />
            : !data ? <div role="status" aria-label={t('ui.loading')} className="flex flex-1 items-center justify-center"><Spinner size={18} className="text-muted" /></div> : null}
        {cards.length ? <><Board cards={cards} /><TemplateMenu onPick={(draft) => askFor(bot?.id, draft)} /></> : null}
      </div>
    </PageFrame>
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
      <p className="min-w-0 flex-1 text-copy text-[var(--page-muted)]">{text}</p>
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
  const [again, setAgain] = useState(false);
  const askingSource = card.source ? !card.source.allowed : again && !!card.refused;
  const askingNetwork = card.network ? !card.network.allowed : again && !!card.refusedNetwork;
  const refused = !again && !!(card.refused ?? card.refusedNetwork);
  const answered = again ? () => setAgain(false) : undefined;
  const from = bot && card.request ? `${bot.name} · “${card.request}”` : bot ? bot.name : card.request ?? null;
  const options = t('dashboard.options', { title: card.title });
  const chosen = (act: () => void) => () => { playSound('select'); act(); };
  const items: MenuItems = [
    ...DASHBOARD_PRESETS.filter((p) => sizeFits(card.kind, card.data, p.w, p.h)).map((p) => ({
      label: t(`dashboard.size.${p.id}`), radio: true, checked: card.w === p.w && card.h === p.h, onSelect: chosen(() => onSize({ w: p.w, h: p.h })),
    })),
    'separator',
    ...(bot ? [{ label: t('dashboard.askBot', { name: bot.name }), icon: RefreshCw, onSelect: chosen(() => askBot(card, t('dashboard.askDraft', { title: card.title }))) }] : []),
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
            <h3 dir="auto" className="w-full truncate text-copy font-medium tracking-[-0.1px] text-[var(--page-fg)]">{card.title}</h3>
            {from ? <p dir="auto" className="w-full truncate text-note text-[var(--page-muted)]">{from}</p> : null}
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
          {/* over a refusal's line a number's caption is left out where it has no room: it wraps into a column out of sight */}
          <div className={cn('h-full', !OVERFLOWS.has(card.kind) && 'overflow-hidden', askingSource && 'invisible', refused && card.kind === 'number' && 'overflow-hidden *:h-full *:flex-wrap')}>
            <CardBody card={card} />
          </div>
          {askingSource ? <SourceAsk card={card} onDone={answered} /> : null}
          {askingNetwork ? <NetworkAsk card={card} onDone={answered} /> : null}
        </div>
        {refused ? <Refused card={card} onAskAgain={() => setAgain(true)} /> : null}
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
