import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, Icon, SETTINGS_CARD, SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SETTINGS_SECTION_TITLE, SaidHere, SettingsCard, Skeleton, cn, useSpot } from '../../../components/ui';
import { AlertCircle, RotateCw } from '../../../components/ui/icons';
import { fileManagerName } from '@appubot/protocol';
import { t } from '../../../lib/i18n';
import { PLATFORM } from '../../../lib/platform';
import { setState, settingsPartAnchor, type SettingsSection } from '../../../lib/store';
import { settingAnchorId } from '../nav';

/** Change settings at once and persist them, in order, putting them back only if the computer refuses (lib/choices.ts). */
export { updateSettings } from '../../../lib/choices';

/* The settings tokens and card live in components/ui (SettingsCard.tsx), shared with the dialogs. */
export {
  SETTINGS_CARD, ROW_DIVIDERS, SETTINGS_ROW, SETTINGS_ROW_TITLE, SETTINGS_ROW_DESCRIPTION, SETTINGS_SECTION_TITLE,
  SettingsCard, SettingsSegmented,
} from '../../../components/ui';

/** "Show in Finder", "Show in File Explorer", "Show in folder": in the current language */
export const showInFolderLabel = (): string => (PLATFORM === 'linux' ? t('prefs.common.showInFolder') : t('prefs.common.showIn', { app: fileManagerName(PLATFORM) }));

/** A group of settings: one small grey label (+ optional action) right above its card, nothing between them. A card that needs no telling apart has none. */
export function SettingsGroup({ id, title, action, children, className, bare }: {
  /** its anchor, where that isn't its title's */
  id?: string;
  title?: string; action?: ReactNode; children: ReactNode; className?: string;
  /** render children without the card (they bring their own) */
  bare?: boolean;
}) {
  const said = useSpot('row');
  return (
    <section id={id ?? (title ? settingAnchorId(title) : undefined)} {...said.here} className={cn('settings-group flex scroll-mt-24 flex-col gap-1.5 not-first:mt-7', className)}>
      {title ? (
        // its buttons end at the card's own edge, as the card's do
        <div className={cn('flex items-center justify-between gap-4 ps-[var(--st-inset)]', !action && 'pe-[var(--st-inset)]')}>
          <h2 className={cn(SETTINGS_SECTION_TITLE, 'min-w-0')}><span className="truncate">{title}</span></h2>
          {action ? <div className="settings-action flex shrink-0 items-center justify-end gap-2">{action}</div> : null}
        </div>
      ) : null}
      {bare ? children : <SettingsCard>{children}</SettingsCard>}
      <SaidHere spot={said} className="mt-1 px-[var(--st-inset)]" />
    </section>
  );
}

/*
 * A page is a stack of sections (`SettingsParts`). A section (`SettingsPart`) shows no heading of its own: its cards'
 * labels are the only ones on the page, its title is for a screen reader. One opened by its own id is scrolled to by
 * its anchor (`settingsPartAnchor`).
 */

/** told by a section that a view of its own has taken over (its list of models, its backup models) */
const SoloContext = createContext<((on: boolean) => void) | null>(null);
/** told by a section that it is to be shown alone */
const PartsContext = createContext<((on: boolean) => void) | null>(null);

/** While `on`, the section this is called from is the only one its page shows: a view of its own, with its own way back. */
export function useSolo(on: boolean): void {
  const solo = useContext(SoloContext);
  useLayoutEffect(() => {
    if (!on || !solo) return;
    solo(true);
    return () => solo(false);
  }, [on, solo]);
}

/** A page's sections, top to bottom. One that has gone to a view of its own (`useSolo`) shows alone; the others keep what they held (a draft being typed) until it is back. */
export function SettingsParts({ children }: { children: ReactNode }) {
  const [solo, setSolo] = useState(0);
  const tell = useCallback((on: boolean) => setSolo((n) => n + (on ? 1 : -1)), []);
  return (
    <div className="settings-parts" data-solo={solo > 0 ? '' : undefined}>
      <PartsContext.Provider value={tell}>{children}</PartsContext.Provider>
    </div>
  );
}

/**
 * One section of a page. With an `id` it is the place that id opens (`ui.openSettings('vault')`); its `title` names it
 * to a screen reader.
 */
export function SettingsPart({ id, title, children }: { id?: SettingsSection; title?: string; children: ReactNode }) {
  const tell = useContext(PartsContext);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [alone, setAlone] = useState(false);
  useLayoutEffect(() => {
    if (!alone || !tell) return;
    tell(true);
    // its own view starts at the top of the page
    el?.closest<HTMLElement>('[data-settings-scroller]')?.scrollTo({ top: 0 });
    return () => tell(false);
  }, [alone, el, tell]);
  return (
    <section ref={setEl} id={(id && settingsPartAnchor(id)) || undefined} data-alone={alone ? '' : undefined} aria-label={title} className="settings-part scroll-mt-6">
      <SoloContext.Provider value={setAlone}>{children}</SoloContext.Provider>
    </section>
  );
}

/** The page's title, and that of a view opened in its place. */
export const SETTINGS_PAGE_TITLE = 'min-w-0 flex-1 text-heading font-medium tracking-[-0.01em] text-fg';
const InnerHeadContext = createContext<HTMLElement | null>(null);
/** Where such a view puts its title: the page's header (SettingsView.tsx), which draws the way back while one is open. */
export const InnerHeadSlot = InnerHeadContext.Provider;

/**
 * A view a page opens in its own place (one device, a list of models): it shows alone, and its title takes the page's.
 * `face`: a picture of what it is, before the title.
 */
export function InnerPage({ title, face, onBack, children }: { title: ReactNode; face?: ReactNode; onBack: () => void; children: ReactNode }) {
  const head = useContext(InnerHeadContext);
  const back = useRef(onBack);
  useLayoutEffect(() => { back.current = onBack; });
  useSolo(true);
  useLayoutEffect(() => {
    setState({ settingsInner: () => back.current() });
    return () => setState({ settingsInner: null });
  }, []);
  return (
    <>
      {head ? createPortal(
        <>
          {face}
          <h1 className={SETTINGS_PAGE_TITLE}>{typeof title === 'string' ? <span className="line-clamp-2 break-words">{title}</span> : title}</h1>
        </>, head) : null}
      {children}
    </>
  );
}

/** One title/description + control row inside a settings card. */
export function SettingRow({ title, description, children, className, controlClassName }: {
  title: ReactNode; description?: ReactNode; children?: ReactNode; className?: string;
  /** the control's column: e.g. let a wide control shrink (its own labels truncating) rather than squeeze the title */
  controlClassName?: string;
}) {
  const said = useSpot('row');
  return (
    <div id={typeof title === 'string' ? settingAnchorId(title) : undefined} {...said.here} className={cn(SETTINGS_ROW, '@container scroll-mt-24', className)}>
      <div className="flex flex-col gap-3 @min-[400px]:flex-row @min-[400px]:items-center @min-[400px]:justify-between @min-[400px]:gap-8">
        <div className="min-w-0 flex-1">
          <div className="flex min-h-5 items-center gap-1.5">
            <h3 className={SETTINGS_ROW_TITLE}>{title}</h3>
          </div>
          {description ? <p className={SETTINGS_ROW_DESCRIPTION}>{description}</p> : null}
        </div>
        {children ? <div className={cn('flex w-full shrink-0 items-center gap-2 @min-[400px]:w-auto @min-[400px]:justify-end', controlClassName)}>{children}</div> : null}
      </div>
      <SaidHere spot={said} className="mt-2" />
    </div>
  );
}

/** Read-only value row: the label as a row title, the value where a control would sit. */
export function InfoRow({ label, children, mono }: { label: ReactNode; children: ReactNode; mono?: boolean }) {
  return (
    <div className={cn(SETTINGS_ROW, 'flex min-h-[45px] items-center justify-between gap-4')}>
      <div className={cn(SETTINGS_ROW_TITLE, 'shrink-0')}>{label}</div>
      <div className={cn('selectable flex min-w-0 justify-end text-end text-copy break-words text-muted', mono && 'font-mono text-note')}>
        {children}
      </div>
    </div>
  );
}

/** Nothing to list: one quiet row in a card, its line in grey (Settings' one empty state). */
export function SettingsEmptyState({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn(SETTINGS_CARD, 'settings-empty')}>
      <div className={cn(SETTINGS_ROW, 'flex items-center gap-3 text-copy text-muted', className)}>
        {children}
      </div>
    </div>
  );
}

/** A read that failed: one quiet line in a card, and Try again beside it. */
export function SettingsError({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className={cn(SETTINGS_CARD, 'settings-error')}>
      <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
        <Icon icon={AlertCircle} size={16} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1 text-copy text-fg-2">{children}</span>
        {onRetry ? <Button size="sm" variant="secondary" icon={RotateCw} onClick={onRetry}>{t('cloud.tryAgain')}</Button> : null}
      </div>
    </div>
  );
}

/** A shortcut as key caps, one per key. */
export function KeyCaps({ keys, label, className }: { keys: readonly string[]; label?: string; className?: string }) {
  return (
    <span role={label ? 'img' : undefined} aria-label={label} className={cn('inline-flex items-center gap-1', className)}>
      {keys.map((k, i) => <kbd key={i} className="settings-key">{k}</kbd>)}
    </span>
  );
}

/** A section whose first read is still on its way: grey rows in its place, shown only once it takes a moment. */
export function SectionLoading() {
  return <Skeleton rows={[36, 62, 54, 46]} icon={false} className="py-2" />;
}
