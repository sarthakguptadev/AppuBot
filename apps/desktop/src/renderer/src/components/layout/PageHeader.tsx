import { useId, useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Icon, SaidHere, Tooltip, cn, useSpot } from '../ui';
import { ArrowLeft, ArrowRight, type IconComponent } from '../ui/icons';
import { useT } from '../../lib/i18n';
import { goHistory, useHistoryCan } from './chatNav';
import { ComputerPicker } from '../../features/cloud/ComputerPicker';
import './pageBare.css';

/**
 * A page the rail opens (Dashboard, Workflows, Usage, Planning, Library), and Search: a 38px top bar on the window's
 * colour and the page on a rounded panel under it (a group room's frame is the same, GroupView); `bare` leaves the bar out. The bar holds `lead` (back and forward, or a back button in a narrow window), then
 * the page's name in a tab joined to the panel (with `icon` before it), or the page's own `tabs` in its place, then
 * `actions` at the end; the room between drags the window. `titleHidden` leaves the name to screen readers when the
 * lead already shows what the page is.
 */
export function PageFrame({ title, titleRef, titleHidden, icon, lead, tabs, actions, computer, bare, className, panelClassName, children }: {
  title: ReactNode; titleRef?: Ref<HTMLHeadingElement>; titleHidden?: boolean; icon?: IconComponent; lead?: ReactNode; tabs?: ReactNode;
  actions?: ReactNode;
  /** one computer's page: while the sidebar shows every computer's bots, which computer, picked before the actions */
  computer?: boolean;
  /**
   * no top bar: the page's panel runs to the window's top and what the bar held comes down into it as a slim row at its
   * top (the title only when it is the page's own control, `titleHidden` leaves it to screen readers; the page's `tabs`
   * at its start, the computer picker and the actions at its end), the room between them dragging the window (pageBare.css).
   */
  bare?: boolean;
  className?: string; panelClassName?: string; children: ReactNode;
}) {
  const id = useId();
  const said = useSpot('page');
  const acts = computer ? <><ComputerPicker variant="page" />{actions}</> : actions;
  if (bare) {
    return (
      <section {...said.here} aria-labelledby={id} className={cn('page-frame page-frame-bare flex min-w-0 flex-1 flex-col text-fg', className)}>
        <div className="page-panel flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="page-bare-row drag">
            {titleHidden ? <h1 id={id} ref={titleRef} tabIndex={-1} className="sr-only">{title}</h1> : <h1 id={id} ref={titleRef} tabIndex={-1} className="page-bare-title no-drag">{title}</h1>}
            {tabs ? <div className="page-bare-tabs no-drag">{tabs}</div> : null}
            {acts ? <div className="page-bare-actions no-drag">{acts}</div> : null}
          </div>
          <SaidHere spot={said} look="strip" />
          <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', panelClassName)}>{children}</div>
        </div>
      </section>
    );
  }
  return (
    <section {...said.here} aria-labelledby={id} className={cn('page-frame flex min-w-0 flex-1 flex-col text-fg', className)}>
      <PageTop id={id} title={title} titleRef={titleRef} titleHidden={titleHidden} icon={icon} lead={lead} tabs={tabs} actions={acts} />
      <SaidHere spot={said} look="strip" />
      <div className={cn('page-panel flex min-h-0 flex-1 flex-col overflow-hidden', panelClassName)}>{children}</div>
    </section>
  );
}

/**
 * the chat's frame (ThreadView, GroupView): a group room's top bar on the window's colour, the chat on the page's rounded
 * panel in its own colour (a bot's chat has no bar and fills it, chatIdentity.css); with the side panel shut the frame
 * meets the window's edge
 */
export function chatFrame(panelOpen: boolean): string {
  return cn('page-frame chat-frame flex h-full min-w-0 flex-1 flex-col text-fg', !panelOpen && 'chat-frame-edge');
}
/** PageFrame's top bar alone, for a frame laid out by its page (a group room's, GroupView) */
export function PageTop({ id, title, titleRef, titleHidden, icon, lead, tabs, actions, className }: {
  id?: string; title: ReactNode; titleRef?: Ref<HTMLHeadingElement>; titleHidden?: boolean; icon?: IconComponent; lead?: ReactNode; tabs?: ReactNode;
  actions?: ReactNode; className?: string;
}) {
  const shown = !titleHidden && !tabs;
  return (
    <header className={cn('app-header page-top drag', className)} data-title={shown ? '' : undefined}>
      {lead}
      {shown ? (
        <div className="page-tab-row" data-alone={lead ? undefined : ''}>
          <div className="page-tab" data-joined="">
            <span className="page-tab-shape" aria-hidden />
            {icon ? <span className="page-tab-icon"><Icon icon={icon} size={14} /></span> : null}
            <h1 id={id} ref={titleRef} tabIndex={-1} className="page-tab-title">{title}</h1>
          </div>
        </div>
      ) : <h1 id={id} ref={titleRef} tabIndex={-1} className="sr-only">{title}</h1>}
      {tabs ? <div className="page-tab-row no-drag" data-alone={lead ? undefined : ''}>{tabs}</div> : null}
      {actions ? <div className={cn('page-top-actions', !shown && 'no-drag')}>{actions}</div> : null}
    </header>
  );
}

/**
 * back and forward in the top bar's lead, through the places opened in the window (chats and pages, chatNav.ts); `back`
 * first steps back inside the page (a file open over Library) while it has somewhere to go
 */
export function PageHistoryNav({ back }: { back?: () => void }) {
  const can = useHistoryCan();
  return <PageNav canBack={!!back || can.back} canForward={can.forward} onBack={back ?? (() => goHistory('back'))} onForward={() => goHistory('forward')} />;
}

/** back and forward in the top bar's lead */
export function PageNav({ canBack, canForward, onBack, onForward }: { canBack: boolean; canForward: boolean; onBack: () => void; onForward: () => void }) {
  const t = useT();
  return (
    <div className="page-history page-top-nav no-drag">
      <Tooltip label={t('common.back')} side="bottom"><button type="button" aria-label={t('common.back')} disabled={!canBack} onClick={onBack} className="page-top-icon" data-rtl-mirror><Icon icon={ArrowLeft} size={17} /></button></Tooltip>
      <Tooltip label={t('workflows.forward')} side="bottom"><button type="button" aria-label={t('workflows.forward')} disabled={!canForward} onClick={onForward} className="page-top-icon" data-rtl-mirror><Icon icon={ArrowRight} size={17} /></button></Tooltip>
    </div>
  );
}

export interface PageTab { id: string; label: string; icon?: IconComponent }

/** a page's tabs for PageFrame's `tabs`: the picked one joins the panel; ← → Home End move between them */
export function PageTabs({ tabs, value, onChange, label }: { tabs: PageTab[]; value: string; onChange: (id: string) => void; label: string }) {
  const list = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, at: number) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const back = (e.key === 'ArrowLeft') !== (document.dir === 'rtl');
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (at + (back ? -1 : 1) + tabs.length) % tabs.length;
    const to = tabs[next];
    if (!to) return;
    onChange(to.id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div ref={list} role="tablist" aria-label={label} className="page-tabs">
      {tabs.map((x, i) => (
        <button key={x.id} type="button" role="tab" aria-selected={x.id === value} tabIndex={x.id === value ? 0 : -1} className="page-tab" onClick={() => onChange(x.id)} onKeyDown={(e) => onKey(e, i)}>
          <span className="page-tab-shape" aria-hidden />
          {x.icon ? <span className="page-tab-icon"><Icon icon={x.icon} size={14} /></span> : null}
          <span className="page-tab-title">{x.label}</span>
        </button>
      ))}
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
