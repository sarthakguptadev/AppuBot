import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Bot, BrowserTab, LiveInput } from '@appubot/protocol';
import { GlobeSimple, LockKeyhole, Maximize2, MoreHorizontal } from '../../components/ui/icons';
import { Button, Icon, Menu, Spinner } from '../../components/ui';
import { confirm } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { selectSelectedBot, useStore } from '../../lib/store';
import { browserInput, closeBrowser, openBrowserViewer, unwatchBrowser, useBrowser, useBrowserViewer, watchBrowser } from './browserSession';

/*
 * The side panel's Browser tab (only while the bot's browser shows a page), the Computer tab's twin: the page's
 * address and a menu (Close, Sign out of all sites) over a small live picture of the page in the Computer tab's card,
 * with what the bot is doing on it while it works. View only: a click opens the full-page viewer (BrowserViewer, the
 * Computer tab's own), where Take control is.
 */

function useVisible(): boolean {
  const [v, setV] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = () => setV(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return v;
}

/** a page worth showing: not a blank tab or the browser's own pages */
export const isPage = (url: string | undefined): boolean => !!url && !/^(about|chrome|chrome-error|devtools|edge):/i.test(url);

export function BrowserPanel() {
  const bot = useStore(selectSelectedBot);
  return bot ? <BotBrowser bot={bot} /> : null;
}

function BotBrowser({ bot }: { bot: Bot }) {
  const t = useT();
  const visible = useVisible();
  const view = useBrowser((s) => (s.botId === bot.id ? s.view : undefined));
  const frame = useBrowser((s) => (s.botId === bot.id ? s.frame : undefined));
  const error = useBrowser((s) => (s.botId === bot.id ? s.error : undefined));
  const viewerOpen = useBrowserViewer((s) => s.open);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!visible) return;
    void watchBrowser(bot.id);
    // the full-page viewer keeps watching while it's open
    return () => { if (!useBrowserViewer.getState().open) unwatchBrowser(bot.id); };
  }, [bot.id, visible]);

  const state = view?.state ?? 'off';
  const tab = view?.tabs.find((x) => x.active);
  const page = state === 'on' && isPage(tab?.url);
  const live = page && !!frame;
  const ratio = frame ? Math.min(2.4, Math.max(1.2, frame.width / frame.height)) : 16 / 10;

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5">
        {page && tab ? (
          <div className="mb-2 flex h-7 min-w-0 items-center gap-2 ps-0.5">
            <Address tab={tab} tabs={view!.tabs.length} />
            <Menu
              align="end"
              anchorClassName="ms-auto shrink-0"
              items={[
                { label: t('browser.close'), onSelect: () => void closeBrowser(bot.id) },
                {
                  label: t('browser.forget'),
                  danger: true,
                  onSelect: () => confirm({
                    title: t('browser.forget'),
                    body: t('browser.forgetConfirm', { bot: bot.name }),
                    confirmLabel: t('browser.forgetYes'),
                    danger: true,
                    onConfirm: () => closeBrowser(bot.id, true),
                  }),
                },
              ]}
              trigger={(p) => <Button {...p} size="icon-xs" variant="ghost" icon={MoreHorizontal} aria-label={t('chat.message.more')} />}
            />
          </div>
        ) : null}

        <div
          ref={cardRef}
          className="group relative w-full overflow-hidden rounded-card border border-[var(--ab-hairline)] bg-surface-2"
          style={{ aspectRatio: String(ratio) }}
        >
          {live && !viewerOpen ? <img src={frame.src} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full select-none object-cover object-top" /> : null}
          {live ? (
            <button
              type="button"
              onClick={() => openBrowserViewer(bot.id, cardRef.current?.getBoundingClientRect())}
              aria-label={t('browser.pageAria', { bot: bot.name })}
              className="absolute inset-0 cursor-zoom-in rounded-card outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]"
            />
          ) : null}
          {live ? (
            <span className="pointer-events-none absolute top-2 end-2 flex size-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur group-hover:opacity-100 group-focus-within:opacity-100">
              <Icon icon={Maximize2} size={14} />
            </span>
          ) : null}
          {live && view?.busy && view.last && !view.control ? <Doing text={view.last} /> : null}
          {!live ? <CardState starting={state === 'starting' || (state === 'on' && !(view?.why ?? error))} why={view?.why ?? error} /> : null}
        </div>
      </div>
    </div>
  );
}

/** what the bot is doing on the page, over its top (the Computer tab's chip) */
export function Doing({ text }: { text: string }) {
  return (
    <span className="pointer-events-none absolute inset-x-0 top-2 flex justify-center px-2">
      <span className="ab-pill squircle flex max-w-full items-center gap-1.5 rounded-control-sm bg-black/65 px-2.5 py-1 text-note text-white/85 backdrop-blur" role="status">
        <Spinner size={11} /> <span className="truncate">{text}</span>
      </span>
    </span>
  );
}

/** the page's address: a lock on a secure site, the site, then the rest of the path, and how many tabs are open */
function Address({ tab, tabs }: { tab: BrowserTab; tabs: number }) {
  const t = useT();
  let host = tab.url, rest = '', secure = false;
  try {
    const u = new URL(tab.url);
    host = u.host;
    rest = u.pathname === '/' ? '' : u.pathname;
    secure = u.protocol === 'https:';
  } catch { /* shown as it is */ }
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-note" title={tab.title ? tab.title + '\n' + tab.url : tab.url}>
      <Icon icon={secure ? LockKeyhole : GlobeSimple} size={14} className="shrink-0 text-muted" />
      <span className="min-w-0 truncate"><span className="font-medium text-fg-2">{host}</span><span className="text-muted">{rest}</span></span>
      {tabs > 1 ? <span className="shrink-0 tabular-nums text-muted" aria-label={t('browser.tabCount', { count: tabs })}>· {tabs}</span> : null}
    </span>
  );
}

/** the card while there's no page to show: starting, or the one line the person must act on (the Computer tab's states) */
function CardState({ starting, why }: { starting: boolean; why?: string }) {
  const t = useT();
  return (
    <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface-2/85 px-4 text-center" role="status" aria-label={starting ? t('browser.starting') : undefined}>
      <span className="squircle flex size-9 items-center justify-center rounded-control bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] text-fg-2">
        {starting ? <Spinner size={16} /> : <Icon icon={GlobeSimple} size={17} />}
      </span>
      {!starting && why ? <span className="line-clamp-2 max-w-[260px] text-note leading-snug text-muted">{why}</span> : null}
    </span>
  );
}

const MODS = (e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): string[] =>
  [e.metaKey && 'cmd', e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift'].filter((m): m is string => !!m);

/**
 * The page under the person's hand while they hold control: a click (or a drag) where they point, the wheel, their
 * keys and what they paste. Points are 0..1 of the picture, which fills the card in its own shape.
 */
export function InputLayer({ botId, label }: { botId: string; label: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const down = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const lastMove = useRef(0);
  const send = (input: LiveInput) => browserInput(botId, input);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // the page scrolls, not the panel (a passive listener couldn't keep it)
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
      send({ kind: 'scroll', ...at(e), dx: Math.round(e.deltaX * k), dy: Math.round(e.deltaY * k) });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [botId]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    ref.current?.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    down.current = { ...at(e), dragging: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = at(e);
    const d = down.current;
    if (d && !d.dragging) {
      const r = ref.current!.getBoundingClientRect();
      if (Math.hypot((p.x - d.x) * r.width, (p.y - d.y) * r.height) < 4) return;
      d.dragging = true;
      send({ kind: 'down', x: d.x, y: d.y });
    }
    const now = performance.now();
    if (now - lastMove.current < 40) return;
    lastMove.current = now;
    send({ kind: 'move', ...p });
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = down.current;
    down.current = null;
    if (!d) return;
    if (d.dragging) send({ kind: 'up', ...at(e) });
    else send({ kind: 'click', ...at(e), button: e.button === 2 ? 'right' : 'left', count: Math.min(3, Math.max(1, e.detail || 1)) });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    const mods = MODS(e);
    // pasting is the paste event's (it carries the text)
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') return;
    e.preventDefault();
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) send({ kind: 'type', text: e.key });
    else if (!['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) send({ kind: 'key', key: e.key.slice(0, 40), modifiers: mods.filter((m) => m !== 'shift' || e.key.length > 1) });
  };

  return (
    <div
      ref={ref}
      role="application"
      aria-label={label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
      onPaste={(e) => { const text = e.clipboardData.getData('text'); if (text) { e.preventDefault(); send({ kind: 'paste', text: text.slice(0, 100000) }); } }}
      className="absolute inset-0 cursor-default outline-none"
    />
  );
}
