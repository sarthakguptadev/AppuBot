import type { ReactNode } from 'react';
import { SETTINGS_CARD, SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SETTINGS_SECTION_TITLE, SettingsCard, Skeleton, cn } from '../../../components/ui';
import { fileManagerName } from '@appubot/protocol';
import { t } from '../../../lib/i18n';
import { PLATFORM } from '../../../lib/platform';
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

/** A labelled group of settings: section label (+ optional action and blurb) above a card. */
export function SettingsGroup({ title, leading, description, action, children, className, bare }: {
  title?: string; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string;
  /** before the title: a bot's avatar where the group is one bot's */
  leading?: ReactNode;
  /** render children without the card (they bring their own) */
  bare?: boolean;
}) {
  return (
    <section id={title ? settingAnchorId(title) : undefined} className={cn('settings-group flex scroll-mt-24 flex-col gap-1.5 not-first:mt-7', className)}>
      {title ? (
        <div className="flex h-7 items-center justify-between gap-4 px-[13px]">
          <h2 className={cn(SETTINGS_SECTION_TITLE, 'min-w-0')}>{leading}<span className="truncate">{title}</span></h2>
          {action ? <div className="flex shrink-0 items-center justify-end gap-2">{action}</div> : null}
        </div>
      ) : null}
      {description ? <p className="mb-0.5 px-[13px] text-[13px] leading-4 text-muted">{description}</p> : null}
      {bare ? children : <SettingsCard>{children}</SettingsCard>}
    </section>
  );
}

/** One title/description + control row inside a settings card. */
export function SettingRow({ title, description, children, className, controlClassName }: {
  title: ReactNode; description?: ReactNode; children?: ReactNode; className?: string;
  /** the control's column: e.g. let a wide control shrink (its own labels truncating) rather than squeeze the title */
  controlClassName?: string;
}) {
  return (
    <div id={typeof title === 'string' ? settingAnchorId(title) : undefined} className={cn(SETTINGS_ROW, 'scroll-mt-24', className)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-h-5 items-center gap-1.5">
            <h3 className={SETTINGS_ROW_TITLE}>{title}</h3>
          </div>
          {description ? <p className={SETTINGS_ROW_DESCRIPTION}>{description}</p> : null}
        </div>
        {children ? <div className={cn('flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end', controlClassName)}>{children}</div> : null}
      </div>
    </div>
  );
}

/** Read-only value row: the label as a row title, the value where a control would sit. */
export function InfoRow({ label, children, mono }: { label: ReactNode; children: ReactNode; mono?: boolean }) {
  return (
    <div className={cn(SETTINGS_ROW, 'flex min-h-[45px] items-center justify-between gap-4')}>
      <div className={cn(SETTINGS_ROW_TITLE, 'shrink-0')}>{label}</div>
      <div className={cn('selectable flex min-w-0 justify-end text-end text-copy leading-snug break-words text-muted', mono && 'font-mono text-note')}>
        {children}
      </div>
    </div>
  );
}

/** Nothing to list: one quiet row in a card, its line in grey (Settings' one empty state). */
export function SettingsEmptyState({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn(SETTINGS_CARD, 'settings-empty')}>
      <div className={cn(SETTINGS_ROW, 'flex items-center gap-3 text-copy leading-5 text-muted', className)}>
        {children}
      </div>
    </div>
  );
}

/** A section whose first read is still on its way: grey rows in its place, shown only once it takes a moment. */
export function SectionLoading() {
  return <Skeleton rows={[36, 62, 54, 46]} icon={false} className="py-2" />;
}
