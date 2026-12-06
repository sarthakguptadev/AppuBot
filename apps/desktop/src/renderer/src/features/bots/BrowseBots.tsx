/**
 * New bot's Browse tab: the bots at appu.bot/directory (`lib/directory.ts`: the list kept from last time at once, read
 * again as it opens), with the Connect apps popup's search and category chips. A bot opens its preview, then Add.
 */
import { useEffect, useMemo, useState } from 'react';
import { BOT_CATEGORIES, type DirectoryBot } from '@appubot/protocol';
import { filterDirectory } from '@appubot/chat-core';
import { ChevronRight, Search, WifiOff } from '../../components/ui/icons';
import { BotAvatar, Button, EmptyState, Icon, cn } from '../../components/ui';
import { refreshDirectory, useDirectory } from '../../lib/directory';
import { useT } from '../../lib/i18n';
import { AppRowSkeleton } from '../apps/AppRow';
import { Categories, SearchField } from '../apps/AppsView';

const categoryName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

function BotRow({ bot, onPick }: { bot: DirectoryBot; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="squircle -mx-2 flex w-[calc(100%+16px)] min-w-0 items-center gap-3 rounded-[12px] px-2 py-2 text-start outline-none hover:bg-fg/[.04] focus-visible:bg-fg/[.04] active:bg-fg/[.07]"
    >
      <span className="flex size-10 shrink-0 items-center justify-center"><BotAvatar shape={bot.look.shape} color={bot.look.color} size={36} still /></span>
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate text-copy leading-5 font-medium text-fg">{bot.name}</span>
        <span dir="auto" className="block truncate text-copy leading-[18px] text-muted">{bot.description}</span>
      </span>
      <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted rtl:rotate-180" />
    </button>
  );
}

export function BrowseBots({ onPick, active }: { onPick: (bot: DirectoryBot) => void; active: boolean }) {
  const t = useT();
  const index = useDirectory((s) => s.index);
  const loading = useDirectory((s) => s.loading);
  const failed = useDirectory((s) => s.failed);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  useEffect(() => { if (active) void refreshDirectory(); }, [active]);
  // the list's own categories in its order, the ones with bots; a list from before names them by id
  const categories = useMemo(() => {
    const listed = index?.categories.length ? index.categories : BOT_CATEGORIES.map((id) => ({ id, name: categoryName(id), count: 1 }));
    return listed.filter((c) => c.count > 0 && index?.bots.some((b) => b.category === c.id));
  }, [index]);
  const bots = index ? filterDirectory(index, query, category ?? '') : [];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <SearchField value={query} onChange={(v) => { setQuery(v); if (v.trim()) setCategory(null); }} placeholder={t('bots.browse.search')} />
      {categories.length > 1 ? <Categories categories={categories} value={category} onPick={setCategory} /> : null}
      <div className={cn('-mx-1 min-h-0 flex-1 overflow-y-auto px-3', !index && 'pt-1')}>
        {!index ? (
          failed ? (
            <EmptyState icon={WifiOff} title={t('bots.browse.failed')} action={<Button variant="secondary" onClick={() => void refreshDirectory()}>{t('cloud.tryAgain')}</Button>} className="h-full" />
          ) : (
            <div aria-busy={loading || undefined}>{Array.from({ length: 6 }, (_, i) => <AppRowSkeleton key={i} />)}</div>
          )
        ) : bots.length ? (
          bots.map((b) => <BotRow key={b.slug} bot={b} onPick={() => onPick(b)} />)
        ) : (
          <EmptyState icon={Search} title={t('bots.browse.empty')} className="h-full" />
        )}
      </div>
    </div>
  );
}
