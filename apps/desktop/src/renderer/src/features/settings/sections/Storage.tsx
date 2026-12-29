// Settings › Storage: how much room AppuBot takes on this computer (one figure, a bar split into its
// parts and a row a part: `SpaceHead`, `PartRow`), and how long it keeps chat
// files and its own logs (`settings.storage`; core `StorageService` deletes what's older, `storage.clean` at once).
// A row opens what its part holds in place (`StorageList`), to pick and delete there.
// The levels past which the computer's processor, memory or disk raise a notification are on Notifications.
import { Fragment, useEffect, useId, useState } from 'react';
import { bytes, timeAgo } from '@appubot/chat-core';
import type { Settings, StorageItem, StorageSummary } from '@appubot/protocol';
import { Button, Icon, Select, Tooltip, cn } from '../../../components/ui';
import { Bot, ChevronRight, Cloud, Eraser, FolderOpen, Mic, Paperclip, ScrollText, type IconComponent } from '../../../components/ui/icons';
import { RollingText } from '../../../components/rare/AnimatedCounter';
import { call, confirm } from '../../../lib/actions';
import { remember, useRemembered } from '../../../lib/remembered';
import { t, tn, useT } from '../../../lib/i18n';
import { useThisComputer } from '../../cloud/thisComputer';
import { useStore } from '../../../lib/store';
import { native } from '../../../lib/native';
import { KEEP_FILES_TITLE, KEEP_LOGS_TITLE, STORAGE_TITLE } from '../nav';
import { useSettingsShown } from '../shown';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SectionLoading, SettingRow, SettingsError, SettingsGroup, showInFolderLabel, updateSettings } from './shared';
import { StorageList } from './StorageList';

/** a part of what AppuBot keeps: the computer's own items, and what this Mac keeps of AppuBot computers */
type PartId = StorageItem['id'] | 'cloud';
interface Part { id: PartId; bytes: number; count?: number; path?: string }

/**
 * Each part's words, icon and colour. The colour belongs to the part, never to its place in the list (a part that
 * shrinks keeps its own), in a fixed order of hues stepped for each theme and checked for colour-blind separation on
 * both card surfaces; names and amounts sit beside every colour, so none is read by colour alone. Words as keys, read
 * where they're drawn.
 */
const PARTS: Record<PartId, { title: string; icon: IconComponent; fill: string }> = {
  files: { title: 'prefs.storage.files', icon: Paperclip, fill: 'bg-[#2a78d6] dark:bg-[#3987e5]' },
  logs: { title: 'prefs.storage.logs', icon: ScrollText, fill: 'bg-[#eb6834] dark:bg-[#d95926]' },
  voice: { title: 'prefs.storage.voice', icon: Mic, fill: 'bg-[#1baf7a] dark:bg-[#199e70]' },
  agents: { title: 'prefs.storage.agents', icon: Bot, fill: 'bg-[#eda100] dark:bg-[#c98500]' },
  cloud: { title: 'prefs.storage.cloud', icon: Cloud, fill: 'bg-[#e87ba4] dark:bg-[#d55181]' },
};

const FILE_DAYS = [0, 30, 90, 180, 365];
/** how much of each AppuBot computer's pages and files this Mac keeps to show them at once (`cloudCopyMb`) */
const CLOUD_COPY_MB = [250, 500, 1000, 2000, 5000];
const mbLabel = (mb: number): string => (mb >= 1000 ? t('prefs.storage.gb', { n: mb / 1000 }) : t('prefs.storage.mb', { n: mb }));
const LOG_DAYS = [7, 14, 30, 90];

/** a keep of `next` days (0: forever) holds fewer days than `now`: picking it deletes files at once */
export const keepShortens = (now: number, next: number): boolean => next !== 0 && (now === 0 || next < now);

const daysLabel = (d: number): string => (d === 0 ? t('prefs.storage.forever') : d === 365 ? t('prefs.storage.year') : tn('prefs.storage.days', d));

function countText(part: Part): string {
  if (part.count === undefined) return '';
  return tn(part.id === 'files' ? 'prefs.storage.fileCount' : part.id === 'logs' ? 'prefs.storage.logCount' : 'prefs.storage.itemCount', part.count);
}

/** a part's share of the whole, for people: "under 1%" for a sliver, never "0%" for something that is there */
function shareText(bytesOf: number, total: number): string {
  if (!total || !bytesOf) return '';
  const pct = (bytesOf / total) * 100;
  return pct < 1 ? t('prefs.storage.underOnePercent') : `${Math.round(pct)}%`;
}

/**
 * How much AppuBot keeps, as one figure and one bar split into its parts, the biggest first. The bar is the whole
 * (8px, round ends, a 2px gap of the card between parts, a sliver still wide enough to see); it grows in once.
 * Pointing at a part, in the bar or in its row, dims the others.
 */
function SpaceHead({ parts, total, where, cleanedAt, freedBytes, hot, onHot }: {
  parts: Part[]; total: number; where: string; cleanedAt?: number; freedBytes?: number; hot: PartId | null; onHot: (id: PartId | null) => void;
}) {
  const t = useT();
  const [grown, setGrown] = useState(false);
  useEffect(() => { const f = requestAnimationFrame(() => setGrown(true)); return () => cancelAnimationFrame(f); }, []);
  const shown = parts.filter((p) => p.bytes > 0);
  const [amount = '0', unit = 'B'] = (bytes(total) || '0 B').split(' ');
  const label = shown.map((p) => t('prefs.storage.partAria', { part: t(PARTS[p.id].title), size: bytes(p.bytes), share: shareText(p.bytes, total) })).join('; ');
  return (
    <div className={cn(SETTINGS_ROW, 'flex flex-col gap-3.5 pt-4 pb-4')}>
      <div className="flex items-end justify-between gap-6">
        <div className="min-w-0">
          {/* the figure rolls when a clean-up changes it; its unit stands beside it (rolled as one text the space between went) */}
          <div className="flex items-baseline gap-1.5 text-heading leading-none font-medium tracking-ui text-fg tabular-nums">
            <RollingText text={amount} />
            {unit ? <span className="text-lead font-medium text-fg-2">{unit}</span> : null}
          </div>
          <p className="mt-1.5 text-ui text-muted">{t('prefs.storage.where', { where })}</p>
        </div>
        {cleanedAt ? (
          <p className="shrink-0 text-note text-muted">
            {timeAgo(cleanedAt) === t('shared.time.now') ? t('prefs.storage.cleanedNow') : t('prefs.storage.cleaned', { ago: timeAgo(cleanedAt) })}{freedBytes ? ` · ${t('prefs.storage.freed', { size: bytes(freedBytes) })}` : ''}
          </p>
        ) : null}
      </div>
      <div role="img" aria-label={label || t('prefs.storage.nothing')} className="flex h-2 w-full gap-[2px]" onMouseLeave={() => onHot(null)}>
        {shown.length ? shown.map((p) => (
          <span
            key={p.id}
            onMouseEnter={() => onHot(p.id)}
            className={cn('h-full min-w-1 rounded-full transition-[flex-grow,opacity] duration-700 ease-rare motion-reduce:transition-none', PARTS[p.id].fill, hot && hot !== p.id && 'opacity-30')}
            style={{ flexGrow: grown ? p.bytes : 0, flexBasis: 0 }}
          />
        )) : <span className="h-full w-full rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]" />}
      </div>
    </div>
  );
}

/**
 * One part: its colour and icon, what it is, how much, its share, and where it is on this computer. A part with things
 * to pick (all but the AppuBot computers' copies) opens them under it.
 */
function PartRow({ part, total, hot, onHot, open, listId, onToggle }: {
  part: Part; total: number; hot: PartId | null; onHot: (id: PartId | null) => void; open: boolean; listId: string; onToggle?: () => void;
}) {
  // a remote computer's folders can't be shown in this Mac's Finder
  const { remote } = useThisComputer();
  const t = useT();
  const { title, icon, fill } = PARTS[part.id];
  const line = [countText(part), shareText(part.bytes, total)].filter(Boolean).join(' · ');
  const body = (
    <>
      {/* the part's colour as a tile behind its icon: the same colour as its stretch of the bar */}
      <span className={cn('ab-pill squircle grid size-8 shrink-0 place-items-center rounded-control text-white', fill)}>
        <Icon icon={icon} size={16} />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <h3 className={SETTINGS_ROW_TITLE}>{t(title)}</h3>
        {line ? <p className={cn(SETTINGS_ROW_DESCRIPTION, 'tabular-nums')}>{line}</p> : null}
      </div>
      <span className="shrink-0 text-copy text-fg tabular-nums">{bytes(part.bytes) || '0 B'}</span>
      {onToggle ? <Icon icon={ChevronRight} size={14} className={cn('shrink-0 text-muted transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')} /> : null}
    </>
  );
  return (
    <div
      onMouseEnter={() => onHot(part.id)} onMouseLeave={() => onHot(null)}
      onClick={onToggle}
      className={cn(
        SETTINGS_ROW, 'flex items-center gap-3.5 transition-opacity duration-200', hot && hot !== part.id && 'opacity-45',
        onToggle && 'cursor-pointer hover:bg-[color-mix(in_srgb,var(--ab-fg)_3%,transparent)] ab-within data-focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_3%,transparent)]',
      )}
    >
      {onToggle ? (
        <button type="button" aria-expanded={open} aria-controls={open ? listId : undefined} className="flex min-w-0 flex-1 items-center gap-3.5 text-start outline-none">{body}</button>
      ) : body}
      {remote || !part.path || part.id === 'cloud' ? null : (
        <Tooltip label={showInFolderLabel()}>
          <Button size="icon-sm" variant="secondary" icon={FolderOpen} aria-label={`${showInFolderLabel()}: ${t(title)}`} onClick={(e) => { e.stopPropagation(); void native().showInFolder(part.path!); }} />
        </Tooltip>
      )}
    </div>
  );
}

export function StorageSection() {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const [cleaning, setCleaning] = useState(false);
  // the part pointed at, in the bar or its row: the others dim
  const [hot, setHot] = useState<PartId | null>(null);
  // the part whose things are open under its row
  const [open, setOpen] = useState<PartId | null>(null);
  const listId = useId();
  // the last measure shows at once (lib/remembered.ts, per computer), measured again behind it
  const { data: summary, failed, reload: load } = useRemembered<StorageSummary>('storage', () =>
    call('storage.summary', {}, { errorTitle: t('prefs.storage.measureFailed'), timeoutMs: 60_000 }));

  const storage: Settings['storage'] | undefined = settings?.storage;
  const set = (patch: Partial<Settings['storage']>) => {
    if (!storage) return;
    // a shorter keep deletes at once (core), so the sizes are measured again after it
    void updateSettings({ storage: { ...storage, ...patch } }).then(() => setTimeout(() => void load(), 1500));
  };
  // a shorter keep deletes the older files as it is picked: asked first
  const keepFiles = (filesDays: number) => {
    if (!storage || !keepShortens(storage.filesDays, filesDays)) { set({ filesDays }); return; }
    confirm({
      title: t('prefs.storage.shorten', { time: daysLabel(filesDays) }),
      body: t('prefs.storage.keepFiles.desc'),
      confirmLabel: t('common.delete'),
      danger: true,
      onConfirm: () => set({ filesDays }),
    });
  };
  const clean = async () => {
    setCleaning(true);
    const res = await call('storage.clean', {}, { errorTitle: t('prefs.storage.cleanFailed'), timeoutMs: 120_000 });
    setCleaning(false);
    if (res) remember('storage', res);
  };

  const computer = useThisComputer();
  // where nothing is backed up, files stay until they are deleted and there are no logs: nothing to choose
  const keeps = useSettingsShown()('backups');
  if (!summary && failed) return <SettingsError onRetry={() => void load()}>{t('prefs.storage.measureFailed')}</SettingsError>;
  if (!summary || !storage) return <SectionLoading />;
  // every part, the biggest first: the bar and the rows under it in one order
  const parts: Part[] = [...summary.items, ...(summary.cloudCopies ? [{ id: 'cloud' as const, ...summary.cloudCopies }] : [])].sort((x, y) => y.bytes - x.bytes);
  const total = parts.reduce((n, i) => n + i.bytes, 0);
  return (
    <div className="space-y-6">
      <SettingsGroup
        title={STORAGE_TITLE}
        action={<Button size="xs" variant="secondary" icon={Eraser} loading={cleaning} onClick={() => void clean()}>{t('prefs.storage.cleanNow')}</Button>}
      >
        <SpaceHead parts={parts} total={total} where={computer.name} cleanedAt={summary.cleanedAt} freedBytes={summary.freedBytes} hot={hot} onHot={setHot} />
        {parts.map((part) => (
          <Fragment key={part.id}>
            <PartRow
              part={part} total={total} hot={hot} onHot={setHot} open={open === part.id} listId={`${listId}-${part.id}`}
              onToggle={part.id === 'cloud' ? undefined : () => setOpen((o) => (o === part.id ? null : part.id))}
            />
            {open === part.id && part.id !== 'cloud' ? <StorageList part={part.id} id={`${listId}-${part.id}`} /> : null}
          </Fragment>
        ))}
      </SettingsGroup>
      {keeps ? <SettingsGroup>
        <SettingRow
          title={KEEP_FILES_TITLE}
          description={t('prefs.storage.keepFiles.desc')}
        >
          <Select aria-label={KEEP_FILES_TITLE} fit value={storage.filesDays} onChange={(e) => keepFiles(Number(e.target.value))}>
            {FILE_DAYS.map((d) => <option key={d} value={d}>{daysLabel(d)}</option>)}
          </Select>
        </SettingRow>
        <SettingRow title={KEEP_LOGS_TITLE}>
          <Select aria-label={KEEP_LOGS_TITLE} fit value={storage.logsDays} onChange={(e) => set({ logsDays: Number(e.target.value) })}>
            {LOG_DAYS.map((d) => <option key={d} value={d}>{daysLabel(d)}</option>)}
          </Select>
        </SettingRow>
        {/* what this Mac keeps of AppuBot computers: only this Mac has such copies (a core from before has no setting) */}
        {!computer.remote && storage.cloudCopyMb !== undefined ? (
          <SettingRow
            title={t('prefs.storage.keepCloud')}
            description={t('prefs.storage.keepCloud.desc')}
          >
            <Select aria-label={t('prefs.storage.keepCloud')} fit value={storage.cloudCopyMb} onChange={(e) => set({ cloudCopyMb: Number(e.target.value) })}>
              {[...new Set([...CLOUD_COPY_MB, storage.cloudCopyMb])].sort((a, b) => a - b).map((mb) => <option key={mb} value={mb}>{mbLabel(mb)}</option>)}
            </Select>
          </SettingRow>
        ) : null}
      </SettingsGroup> : null}
    </div>
  );
}
