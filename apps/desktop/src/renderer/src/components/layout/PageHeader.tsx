import { useId, type ReactNode, type Ref } from 'react';
import { Icon, SaidHere, Tooltip, cn, useSpot } from '../ui';
import { ArrowLeft, ArrowRight } from '../ui/icons';
import { useT } from '../../lib/i18n';
import { goHistory, useHistoryCan } from './chatNav';
import { ComputerPicker } from '../../features/cloud/ComputerPicker';
import './pageBare.css';

/**
 * A page the rail opens (Dashboard, Workflows, Planning, Library, Marketplace), and Search, in the page's card under the
 * row of tabs. It has no bar: a slim row at its top holds the page's own `tabs` at the start and the computer picker and
 * the `actions` at the end, the room between dragging the window, and takes no room with nothing in it (pageBare.css).
 */
export function PageFrame({ title, titleRef, titleHidden, tabs, actions, computer, className, panelClassName, children }: {
  /** the page's name, or its own control; `titleHidden` leaves it to screen readers, the window's tab saying it already */
  title: ReactNode; titleRef?: Ref<HTMLHeadingElement>; titleHidden?: boolean; tabs?: ReactNode;
  actions?: ReactNode;
  /** one computer's page: while the sidebar shows every computer's bots, which computer, picked before the actions */
  computer?: boolean;
  className?: string; panelClassName?: string; children: ReactNode;
}) {
  const id = useId();
  const said = useSpot('page');
  const acts = computer ? <><ComputerPicker variant="page" />{actions}</> : actions;
  return (
    <section {...said.here} aria-labelledby={id} className={cn('page-frame page-frame-bare flex min-w-0 flex-1 flex-col text-fg', className)}>
      <div className="page-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <SaidHere spot={said} look="strip" />
        {/* under what the page says, however high it is: what a page places over its top (Workflows' run controls) counts from here */}
        <div className="page-bare-body relative flex min-h-0 flex-1 flex-col">
          <div className="page-bare-row drag">
            {titleHidden ? <h1 id={id} ref={titleRef} tabIndex={-1} className="sr-only">{title}</h1> : <h1 id={id} ref={titleRef} tabIndex={-1} className="page-bare-title no-drag">{title}</h1>}
            {tabs ? <div className="page-bare-tabs no-drag">{tabs}</div> : null}
            {acts ? <div className="page-bare-actions no-drag">{acts}</div> : null}
          </div>
          <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', panelClassName)}>{children}</div>
        </div>
      </div>
    </section>
  );
}

/**
 * the chat's frame (ThreadView, GroupView)
 */
export const CHAT_FRAME = 'page-frame chat-frame flex h-full min-w-0 flex-1 flex-col text-fg';

/** a narrow window's top bar over a chat (ThreadView): back and forward, the chat's name left to screen readers */
export function PageTop({ title, lead }: { title: ReactNode; lead: ReactNode }) {
  return (
    <header className="app-header page-top drag">
      {lead}
      <h1 tabIndex={-1} className="sr-only">{title}</h1>
    </header>
  );
}

/** back and forward in the top bar's lead, through the places opened in the window (chats and pages, chatNav.ts) */
export function PageHistoryNav() {
  const t = useT();
  const can = useHistoryCan();
  return (
    <div className="page-history page-top-nav no-drag">
      <Tooltip label={t('common.back')} side="bottom"><button type="button" aria-label={t('common.back')} disabled={!can.back} onClick={() => goHistory('back')} className="page-top-icon" data-rtl-mirror><Icon icon={ArrowLeft} size={17} /></button></Tooltip>
      <Tooltip label={t('workflows.forward')} side="bottom"><button type="button" aria-label={t('workflows.forward')} disabled={!can.forward} onClick={() => goHistory('forward')} className="page-top-icon" data-rtl-mirror><Icon icon={ArrowRight} size={17} /></button></Tooltip>
    </div>
  );
}

/** a frosted bar floating over a page (`clear`: the lighter capsule for a small bar over what's picked) */
export function PageBar({ clear, label, className, children }: { clear?: boolean; label?: string; className?: string; children: ReactNode }) {
  return <div role="toolbar" aria-label={label} className={cn(clear ? 'page-bar-clear' : 'page-bar', className)}>{children}</div>;
}

/** a page's column: the width of Settings' pages, centred */
export const PAGE_COLUMN = 'mx-auto w-full max-w-[720px] px-6';
/** a section's name over its rows: the palette's group label */
export const PAGE_LABEL = 'px-2.5 pt-5 pb-1 text-note font-medium text-muted/80 first:pt-1';
/** a row: the side panel's thread row (rounded rectangle, a light fill under the pointer, the darker one pressed) */
export const PAGE_ROW = 'squircle flex w-full min-w-0 items-center gap-3 rounded-row px-2.5 py-2 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)]';
