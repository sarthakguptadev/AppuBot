// What a Dashboard card asks the person before it may do it: read a URL or run a command again and again (its refresh),
// or reach sites on the internet (an interactive card, a linked picture or video). The panel shows the exact request, and
// Allow is there only while all of it can be read: a card too small for it has Review instead, which opens the request
// in a dialog. Who may allow is the computer's word (`canAllowHere` only leaves out a button that would be refused).
// What the person didn't allow leaves a line at the card's foot, with Ask again: the same request, to answer anew.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Dashboard, DashboardCard } from '@appubot/protocol';
import { serverOfSlot } from '@appubot/chat-core';
import { Globe, Terminal } from '../../components/ui/icons';
import { Button, Dialog, Icon, cn } from '../../components/ui';
import { isBrainWireClient } from '../brain/brainWire';
import { useCloudLink } from '../cloud/cloudClient';
import { useThisComputer } from '../cloud/thisComputer';
import { activeComputer, connectionRole, gateway, rpc } from '../../lib/gateway';
import { toastCallError } from '../../lib/actions';
import { IS_WEB } from '../../lib/platform';
import { remember } from '../../lib/remembered';
import { useLocale, useT } from '../../lib/i18n';

/** an answer: the board as the computer has it now */
const keep = (p: Promise<Dashboard>): Promise<void> => p.then((d) => remember('dashboard', d), (e: unknown) => toastCallError(e));

/**
 * Whether a request can be allowed from here. On a computer, in that computer's own window. On the web, for a cloud
 * computer whose connection may: the account's own cloud takes it from everyone who can use its bots, a computer of its
 * own only from an owner. A server of the person's own is allowed at the server.
 */
export function canAllowHere(o: { web: boolean; active: 'local' | 'cloud'; slot?: string | null; wire: boolean; role: 'owner' | 'full' | 'limited' | null }): boolean {
  if (!o.web) return o.active === 'local';
  if (o.active !== 'cloud' || serverOfSlot(o.slot)) return false;
  return o.wire ? o.role === 'owner' || o.role === 'full' : o.role === 'owner';
}
function useCanAllow(): boolean {
  const slot = useCloudLink((s) => s.team);
  useCloudLink((s) => s.conn);
  const active = activeComputer();
  return canAllowHere({ web: IS_WEB, active, slot, wire: active === 'cloud' && isBrainWireClient(gateway()), role: connectionRole() });
}

/** a box narrower than this breaks a request into a few letters a line, and has no room for the two answers */
const READABLE_PX = 150;
/** whether the box shows all it holds, readable and without scrolling (no until it has been measured) */
function useShowsAll(what: string): [RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setAll(el.clientWidth >= READABLE_PX && el.clientHeight > 0 && el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [what]);
  return [ref, all];
}

/** "every 5 min", in the app's language */
function useEvery(seconds: number): string {
  const locale = useLocale();
  const hours = seconds % 3600 === 0;
  return new Intl.NumberFormat(locale, { style: 'unit', unit: hours ? 'hour' : 'minute', unitDisplay: 'short' }).format(hours ? seconds / 3600 : Math.round(seconds / 60));
}

/** a card's refresh: the URL or the command, over the card's data. `onDone`: it was refused and is asked again, answered now */
export function SourceAsk({ card, onDone }: { card: DashboardCard; onDone?: () => void }) {
  const t = useT();
  const s = (card.source ?? card.refused)!;
  const every = useEvery(s.everyS);
  return (
    <Ask
      title={card.title} command={s.kind === 'command'} what={s.target} note={t('dashboard.every', { time: every })} className="inset-0"
      onAllow={() => void keep(rpc('dashboard.allow', { id: card.id, target: s.target })).then(onDone)}
      onDeny={onDone ?? (() => void keep(rpc('dashboard.deny', { id: card.id })))}
    />
  );
}

/** the sites a card asks to reach, over the foot of its body: the card works meanwhile, with no network; the list is allowed exactly as shown */
export function NetworkAsk({ card, onDone }: { card: DashboardCard; onDone?: () => void }) {
  const origins = (card.network?.origins ?? card.refusedNetwork)!;
  return (
    <Ask
      title={card.title} what={origins.map((o) => o.replace(/^https:\/\//, '')).join('\n')} className="inset-x-0 bottom-0 max-h-full"
      onAllow={() => void keep(rpc('dashboard.allowNetwork', { id: card.id, origins })).then(onDone)}
      onDeny={onDone ?? (() => void keep(rpc('dashboard.denyNetwork', { id: card.id })))}
    />
  );
}

/** what the person didn't allow, at the card's foot: Ask again goes under the line where the two don't fit side by side */
export function Refused({ card, onAskAgain }: { card: DashboardCard; onAskAgain: () => void }) {
  const t = useT();
  const line = t(card.refused ? 'dashboard.refreshRefused' : 'dashboard.networkRefused');
  return (
    <div className="-mb-1 flex shrink-0 flex-wrap items-center">
      <span className="flex-auto text-note leading-[14px] text-[var(--page-muted)]">{line}</span>
      <Button size="xs" variant="ghost" className="-my-1 ms-auto -me-2 px-2" onClick={onAskAgain}>{t('dashboard.askAgain')}</Button>
    </div>
  );
}

function Ask({ title, what, note, command, className, onAllow, onDeny }: {
  title: string; what: string; note?: string; command?: boolean; className: string; onAllow: () => void; onDeny: () => void;
}) {
  const t = useT();
  const { name } = useThisComputer();
  const canAllow = useCanAllow();
  const [box, all] = useShowsAll(what);
  const [open, setOpen] = useState(false);
  const there = t('dashboard.allowThere', { name });
  const answer = (act: () => void) => () => { setOpen(false); act(); };
  const icon = <Icon icon={command ? Terminal : Globe} size={14} className="mt-[2px] shrink-0 text-muted" />;
  const request = (
    <>
      <code dir="ltr" className="block font-mono text-note leading-[1.45] break-all whitespace-pre-wrap text-fg select-text">{what}</code>
      {note ? <span className="text-note tabular-nums text-muted">{note}</span> : null}
    </>
  );
  const buttons = (size: 'xs' | 'sm') => (
    <>
      <Button size={size} variant="ghost" onClick={answer(onDeny)}>{t('dashboard.dontAllow')}</Button>
      {canAllow ? <Button size={size} variant="primary" onClick={answer(onAllow)}>{t('dashboard.allow')}</Button> : null}
    </>
  );
  return (
    <div className={cn('dash-ask squircle absolute flex flex-col gap-2 p-2.5', className)}>
      <div className="flex min-h-0 flex-1 items-start gap-2">
        {icon}
        <div ref={box} className="dash-scroll flex min-h-0 flex-1 flex-col gap-1 self-stretch overflow-y-auto">{request}</div>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-1.5">
        {all && !canAllow ? <span title={there} className="min-w-0 flex-1 truncate text-note text-muted">{there}</span> : null}
        {all ? buttons('xs') : <Button size="xs" variant="secondary" className="-mx-1.5 px-2" onClick={() => setOpen(true)}>{t('dashboard.review')}</Button>}
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} size="sm" title={title} description={canAllow ? undefined : there} footer={buttons('sm')}>
        <div className="flex items-start gap-2">
          {icon}
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">{request}</div>
        </div>
      </Dialog>
    </div>
  );
}
