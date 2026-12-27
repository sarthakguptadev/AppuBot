// Search across every chat: what you type is searched in every bot's chats on the computer (`search.messages`), the
// hits grouped by bot and then by chat, each a line of the message with the words found; a click opens the chat at it.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MessageSearchHit } from '@appubot/protocol';
import { intlLocale, rosterTime, threadTitle } from '@appubot/chat-core';
import { Search } from '../../components/ui/icons';
import { BotAvatar, EmptyState, Icon, cn } from '../../components/ui';
import { PAGE_COLUMN, PAGE_LABEL, PAGE_ROW, PageFrame, PageHistoryNav, chatFrame } from '../../components/layout/PageHeader';
import { ComputerPicker } from '../cloud/ComputerPicker';
import { Marked, PaletteSkeleton } from '../../components/layout/PaletteRow';
import { errorMessage, rpc } from '../../lib/gateway';
import { useNow } from '../../lib/hooks';
import { IS_WEB } from '../../lib/platform';
import { dateFormat } from '../../lib/intlFormat';
import { pushToast, setState, upsertThreads, useStore } from '../../lib/store';
import { tn, useT } from '../../lib/i18n';
import { groupHits, openMessage, searchMessages } from './messageSearch';

/** hits asked for at once */
const LIMIT = 200;
/** typing settles this long before the computer is asked */
const DEBOUNCE_MS = 150;
/** a search that takes longer than this shows grey rows (the palette's) */
const SKELETON_AFTER_MS = 120;
/** a chat's hits shown before its Show more */
const CHAT_HITS = 3;
/** the field: Settings' search field, a hairline that fills under the pointer and while typing, no ring */
const FIELD = 'ab-pill squircle no-drag flex h-10 w-full items-center gap-2.5 rounded-control-lg px-3 text-muted shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] focus-within:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';

export function SearchView() {
  const t = useT();
  const q = useStore((s) => s.searchQuery);
  const [result, setResult] = useState<{ query: string; hits: MessageSearchHit[]; archivedBefore?: number } | null>(null);
  const [slow, setSlow] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const threads = useStore((s) => s.threads);
  const bots = useStore((s) => s.bots);
  const panelOpen = useStore((s) => s.rightOpen);
  const now = useNow();
  const text = q.trim();
  const searching = !!text && result?.query !== text;

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (!searching) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), SKELETON_AFTER_MS);
    return () => clearTimeout(timer);
  }, [searching]);
  useEffect(() => {
    if (!text) { setResult(null); return; }
    let live = true;
    const timer = setTimeout(() => {
      void searchMessages(text, LIMIT).then(async (r) => {
        const hits = r?.hits ?? [];
        // chats older than the ones the app was sent: their names fetched once, by bot
        const known = new Set(threads.map((x) => x.id));
        for (const botId of new Set(hits.filter((h) => !known.has(h.threadId)).map((h) => h.botId))) {
          await rpc('threads.list', { botId, limit: 1000 }).then(upsertThreads, () => undefined);
        }
        if (live) setResult({ query: text, hits, archivedBefore: r?.archivedBefore });
      }, (e: unknown) => {
        if (!live) return;
        setResult({ query: text, hits: [] });
        pushToast({ title: t('app.error.generic'), body: errorMessage(e), level: 'error' });
      });
    }, DEBOUNCE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => groupHits(result?.hits ?? []), [result]);

  return (
    <PageFrame bare={IS_WEB} titleHidden={IS_WEB} title={t('common.search')} lead={<PageHistoryNav />} computer={!IS_WEB} className={chatFrame(panelOpen)}>
      <div className={cn(PAGE_COLUMN, 'search-top flex items-center gap-2 pb-2 pt-4')}>
        <label className={FIELD}>
          <Icon icon={Search} size={16} className="shrink-0" />
          <input
            ref={input}
            type="search"
            value={q}
            onChange={(e) => setState({ searchQuery: e.target.value })}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            className="h-full min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
        {IS_WEB ? <ComputerPicker variant="page" className="shrink-0" /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-24" aria-busy={searching || undefined}>
        <div className={PAGE_COLUMN}>
          {slow ? <div className="pt-2"><PaletteSkeleton /></div> : groups.map((g) => {
            const bot = bots.find((b) => b.id === g.botId);
            return (
              <section key={g.botId} aria-label={bot?.name}>
                <h2 className={cn(PAGE_LABEL, 'flex items-center gap-2')}>
                  <BotAvatar bot={bot} size={16} still />
                  <span className="truncate">{bot?.name ?? ''}</span>
                </h2>
                {g.chats.map((c) => (
                  <ChatResults key={c.threadId} title={threadTitle(threads.find((x) => x.id === c.threadId))} hits={c.hits} botName={bot?.name ?? ''} now={now} />
                ))}
              </section>
            );
          })}
          {!slow && !searching && result?.query === text && !result.hits.length ? <EmptyState icon={Search} title={t('search.empty')} className="py-16" /> : null}
          {!slow && !searching && result?.query === text && result.archivedBefore ? <p className="px-2.5 pt-2 text-center text-note text-muted">{t('search.archived', { date: dateFormat(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(result.archivedBefore) })}</p> : null}
        </div>
      </div>
    </PageFrame>
  );
}

/** One chat's hits under its name: the best few, the rest a click away. */
function ChatResults({ title, hits, botName, now }: { title: string; hits: MessageSearchHit[]; botName: string; now: number }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const shown = all ? hits : hits.slice(0, CHAT_HITS);
  return (
    <div className="mb-2">
      <div dir="auto" className="truncate px-2.5 pt-1.5 pb-0.5 text-copy text-fg">{title}</div>
      <ul className="flex flex-col">
        {shown.map((h) => (
          <li key={h.messageId}>
            <button type="button" onClick={() => void openMessage(h.threadId, h.messageId)} className={cn(PAGE_ROW, 'py-1.5')}>
              <span dir="auto" className="min-w-0 flex-1 truncate text-ui leading-[17px] text-muted">
                <span className="text-fg-2">{h.role === 'user' ? t('nav.palette.you') : botName}:</span>{' '}
                <Marked text={h.snippet} ranges={h.ranges} />
              </span>
              <time className="shrink-0 text-note tabular-nums text-muted">{rosterTime(h.createdAt, now)}</time>
            </button>
          </li>
        ))}
        {hits.length > shown.length ? (
          <li>
            <button type="button" onClick={() => setAll(true)} className={cn(PAGE_ROW, 'py-1.5 text-ui text-muted/80 hover:text-fg-2')}>
              {tn('nav.botThreads.more', hits.length - shown.length)}
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
