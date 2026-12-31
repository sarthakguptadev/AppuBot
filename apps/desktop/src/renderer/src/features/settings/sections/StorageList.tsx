// Settings › Storage: what one part holds, opened in place under its row. Each entry with its size, picked with a
// check; Select all, and Delete selected, asked first with how many and how much (and what is in use). The core
// deletes them the way their own pages do (`storage.remove`), and the summary above it updates with the answer.
import { useEffect, useMemo, useState } from 'react';
import {
  STORAGE_PAGE, STORAGE_SEARCH_FROM, bytes, firstStorageOrder, keepPicked, matchEntries, orderEntries, pickState, pickedOf, shortDate, toggleAll, togglePick, type StorageOrder,
} from '@appubot/chat-core';
import type { StorageEntry, StoragePartId } from '@appubot/protocol';
import { Button, Checkbox, Icon, Input, Select, Skeleton, cn } from '../../../components/ui';
import { Search, Trash2 } from '../../../components/ui/icons';
import { confirm } from '../../../lib/actions';
import { GatewayError, errorMessage, rpc } from '../../../lib/gateway';
import { remember } from '../../../lib/remembered';
import { pushToast, useStore } from '../../../lib/store';
import { pushDone } from '../../../lib/done';
import { t, tn, useT } from '../../../lib/i18n';
import { listNames } from '../../transfer/transferPlan';
import { filesDeleted } from '../../../lib/deletedFiles';
import { SETTINGS_ROW } from './shared';
import { pressedHere } from '../../../lib/said';

/** "3 files", "1 voice model", "2 agents", "5 logs" */
export function entryCount(part: StoragePartId, n: number): string {
  return tn(part === 'files' ? 'prefs.storage.fileCount' : part === 'logs' ? 'prefs.storage.logCount' : part === 'voice' ? 'prefs.storage.modelCount' : 'prefs.storage.agentCount', n);
}

/** what the confirmation says beyond its title: that chats keep their messages, and what in use would stop */
function deleteBody(part: StoragePartId, picked: ReturnType<typeof pickedOf>): string {
  if (part === 'files') return t('prefs.storage.filesKept');
  if (part === 'voice' && picked.inUse.length) return t('prefs.storage.voiceInUse', { names: listNames(picked.inUse.map((e) => e.name)) });
  if (part === 'agents' && picked.bots.length) return t('prefs.storage.agentInUse', { bots: listNames(picked.bots) });
  return '';
}

type Listing = { entries: StorageEntry[] } | { failed: string; older?: boolean } | null;

export function StorageList({ part, id }: { part: StoragePartId; id: string }) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const [listing, setListing] = useState<Listing>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<StorageOrder>(firstStorageOrder(part));
  const [shownCount, setShownCount] = useState(STORAGE_PAGE);

  const load = async () => {
    try {
      const r = await rpc('storage.list', { part }, { timeoutMs: 60_000 });
      setListing(r);
      setPicked((p) => keepPicked(p, r.entries));
    } catch (e) {
      setListing({ failed: errorMessage(e), older: e instanceof GatewayError && e.code === 'unknown_method' });
    }
  };
  useEffect(() => { void load(); }, [part]);

  const entries = listing && 'entries' in listing ? listing.entries : null;
  const botName = (botId: string) => bots.find((b) => b.id === botId)?.name;
  const matched = useMemo(() => (entries ? orderEntries(matchEntries(entries, query, botName), order) : []), [entries, query, order, bots]);
  const shown = matched.slice(0, shownCount);
  const all = pickState(picked, matched);
  const sum = entries ? pickedOf(entries, picked) : null;

  const remove = () => {
    if (!entries || !sum?.count) return;
    const what = entryCount(part, sum.count);
    const ids = sum.entries.map((e) => e.id);
    const from = pressedHere();
    confirm({
      title: t('prefs.storage.deleteTitle', { what, size: bytes(sum.bytes) || '0 B' }),
      body: deleteBody(part, sum),
      confirmLabel: t('common.delete'),
      danger: true,
      onConfirm: async () => {
        const r = await rpc('storage.remove', { part, ids }, { timeoutMs: 180_000 });
        if (part === 'files') filesDeleted(r.removed);
        remember('storage', r.summary);
        await load();
        if (r.failed.length) pushToast({ level: 'error', title: t('prefs.storage.deleteFailed', { what: entryCount(part, r.failed.length) }), ...(r.error ? { body: r.error } : {}), from });
        else pushDone({ level: 'success', title: t('prefs.storage.deleted', { what }) });
      },
    });
  };

  if (!listing) {
    return (
      <div id={id} className={cn(SETTINGS_ROW, 'flex flex-col gap-2')}>
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-5 w-full rounded-full" />)}
      </div>
    );
  }
  if ('failed' in listing) {
    return (
      <div id={id} className={cn(SETTINGS_ROW, 'flex items-center gap-3 text-ui text-muted')}>
        <span className="min-w-0 flex-1">{listing.older ? t('prefs.storage.older') : listing.failed}</span>
        {listing.older ? null : <Button size="xs" variant="secondary" onClick={() => { setListing(null); void load(); }}>{t('prefs.storage.retry')}</Button>}
      </div>
    );
  }
  if (!entries?.length) {
    return <div id={id} className={cn(SETTINGS_ROW, 'flex items-center text-ui text-muted')}>{t('prefs.storage.empty')}</div>;
  }
  const searchable = part === 'files' && entries.length >= STORAGE_SEARCH_FROM;
  return (
    <div id={id} className={cn(SETTINGS_ROW, 'flex flex-col gap-2')}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-7 shrink-0 cursor-pointer items-center gap-2.5 pe-1 text-copy text-fg">
          <Checkbox
            checked={all === 'all'}
            aria-checked={all === 'some' ? 'mixed' : all === 'all'}
            disabled={!matched.length}
            onChange={() => setPicked((p) => toggleAll(p, matched))}
            aria-label={t('prefs.storage.selectAll')}
          />
          {/* what is picked, once something is: how many and how much */}
          <span className={cn('tabular-nums', sum?.count ? 'text-fg-2' : '')}>{sum?.count ? `${entryCount(part, sum.count)} · ${bytes(sum.bytes) || '0 B'}` : t('prefs.storage.selectAll')}</span>
        </label>
        {searchable ? (
          <div className="relative min-w-40 flex-1">
            <Icon icon={Search} size={14} className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 text-muted" />
            <Input value={query} onChange={(e) => { setQuery(e.target.value); setShownCount(STORAGE_PAGE); }} placeholder={t('prefs.storage.search')} aria-label={t('prefs.storage.search')} className="ps-9" spellCheck={false} />
          </div>
        ) : <span className="flex-1" />}
        {part === 'files' ? (
          <Select aria-label={t('prefs.storage.order')} fit value={order} onChange={(e) => setOrder(e.target.value as StorageOrder)}>
            <option value="newest">{t('prefs.storage.newest')}</option>
            <option value="largest">{t('prefs.storage.largest')}</option>
          </Select>
        ) : null}
        <Button size="xs" variant="danger" icon={Trash2} disabled={!sum?.count} onClick={remove}>{t('prefs.storage.deleteSelected')}</Button>
      </div>
      {shown.length ? (
        <ul className="-mx-2 flex flex-col">
          {shown.map((e) => <EntryRow key={e.id} part={part} entry={e} bot={e.botId ? botName(e.botId) : undefined} picked={picked.has(e.id)} onPick={() => setPicked((p) => togglePick(p, e.id))} />)}
        </ul>
      ) : <p className="py-1 text-ui text-muted">{t('prefs.storage.noMatch')}</p>}
      {matched.length > shown.length ? (
        <Button size="xs" variant="secondary" className="self-start" onClick={() => setShownCount((n) => n + STORAGE_PAGE)}>
          {t('prefs.storage.showMore', { count: Math.min(STORAGE_PAGE, matched.length - shown.length) })}
        </Button>
      ) : null}
    </div>
  );
}

/** one entry: its check, its name, what it is to you (its chat, its date, in use), its size */
function EntryRow({ part, entry: e, bot, picked, onPick }: { part: StoragePartId; entry: StorageEntry; bot?: string; picked: boolean; onPick: () => void }) {
  const t = useT();
  const detail = part === 'files' ? [bot, e.chat, e.at ? shortDate(e.at) : ''].filter(Boolean).join(' · ')
    : part === 'logs' ? (e.at ? shortDate(e.at) : '')
      : part === 'agents' && e.bots?.length ? t('prefs.storage.usedBy', { bots: listNames(e.bots) })
        : '';
  return (
    <li>
      <label className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-[11px] px-2 py-1.5 hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]', picked && 'bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]')}>
        <Checkbox checked={picked} onChange={onPick} aria-label={e.name} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-copy text-fg">{e.name}</span>
            {e.inUse && part === 'voice' ? <span className="inline-flex shrink-0 items-center gap-1.5 text-ui font-medium text-accent-strong"><span className="size-1.5 rounded-full bg-current" />{t('prefs.voice.inUse')}</span> : null}
          </div>
          {detail ? <div className={cn('truncate text-ui', e.inUse && part === 'agents' ? 'text-attention' : 'text-muted')}>{detail}</div> : null}
        </div>
        <span className="shrink-0 text-ui text-muted tabular-nums">{bytes(e.bytes) || '0 B'}</span>
      </label>
    </li>
  );
}
