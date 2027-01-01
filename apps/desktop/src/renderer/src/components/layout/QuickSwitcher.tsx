import { Fragment, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { offeredModels, ownThread, shownPreview, stripMarkdown, type Bot, type MessageSearchHit, type Thread } from '@appubot/protocol';
import { AppsAdd, ArrowLeft, AudioLines, Gauge, Brain, CalendarClock, Check, ChevronRight, GraduationCap, LayoutDashboard, Library, Mail, Store, MessageCircle, MessageSquare, Monitor, Moon, MousePointerClick, Plus, QrCode, RefreshCw, Search, Settings, SlidersHorizontal, Sparkles, Sun, Users, Workflow, Zap, type LucideIcon } from '../ui/icons';
import { canSearchMessages, openMessage, searchMessages } from '../../features/search/messageSearch';
import { BotAvatar, Dialog, Icon, Kbd, cn } from '../ui';
import { PanelTabs } from '../ui/PanelTabs';
import { openBot, openThread, updateBot } from '../../lib/actions';
import { buildRoster, effortsFor, messageRawText, threadTitle, timeAgo } from '@appubot/chat-core';
import { COMPUTER_USE, TEACH, shortcut } from '../../lib/platform';
import { chordLabel, chordOf, commandLabel } from '../../lib/keys';
import { chatThreadFor, getState, macSettingsOf, ui, useStore } from '../../lib/store';
import { setThreadEffort, setThreadModel } from '../../lib/choices';
import { macCall, updateMacSettings } from '../../lib/thisMac';
import { SETTINGS_PAGES } from '../../features/settings/nav';
import { settingRows as settingSearchRows } from '../../features/settings/settingsSearch';
import { updateSettings } from '../../features/settings/sections/shared';
import { openFind } from '../../features/chat/ThreadSearch';
import { emailSupport, openSupport } from '../../features/support/support';
import { startVoice } from '../../features/voice/useVoiceConversation';
import { currentVoiceRoute } from '../../features/voice/macVoice';
import { cloudLacks } from '../../features/cloud/cloudView';
import { noSandbox } from '../../features/cloud/useCloudLacks';
import { openWhatsNew } from '../../features/whatsNew/WhatsNew';
import { useListed } from '../../features/cloud/listed';
import { listedBots } from '../../features/cloud/oneList';
import { useRosters } from '../../features/cloud/rosters';
import { openOnComputer } from '../../features/cloud/openOn';
import { openPageHere, openSettingsHere } from '../../features/cloud/allComputers';
import { foldQuery, matchFields, messageMatcher, pickedFor, rankGroups, type PalettePick, type SearchField, type SearchRange } from './paletteSearch';
import { loadPicks, recentKeys, savePick } from './paletteRecent';
import { Marked, PALETTE_ROW, PALETTE_ROW_ON, PaletteFooter, PaletteSkeleton } from './PaletteRow';
import { t, useLocale, useT } from '../../lib/i18n';
import { openMarketApps } from '../../features/marketplace/marketplaceStore';

/** a sub-page of the palette: a list to pick from, which the root search reaches too ("Theme: Dark") */
type PageId = 'theme' | 'model' | 'effort' | 'settings';

interface Row {
  /** what a pick remembers it by: `bot:<id>`, `thread:<id>`, `action:<id>`, `theme:dark`… */
  key: string;
  label: string;
  /** a muted line beside the name: a bot's latest message, where a setting is */
  sub?: string;
  bot?: Bot;
  icon?: LucideIcon;
  time?: number;
  /** its shortcut, shown at the row's end (and run from inside the palette) */
  hint?: string;
  /** the value a sub-page has now */
  checked?: boolean;
  /** what else finds it, weaker than the name (paletteSearch `SearchField`) */
  find?: SearchField[];
  /** chats' names only: a long word may match inside a word */
  midWord?: boolean;
  /** a message it was found by (In messages): who said it, a line of it, the words matched */
  hit?: { who: string; text: string; ranges: SearchRange[] };
  /** the name's matched words, set while searching */
  ranges?: SearchRange[];
  /** opens this sub-page instead of running */
  page?: PageId;
  run?: () => void;
  /** what Enter does to it, for the footer */
  verb: 'Open' | 'Run' | 'Select';
}

interface Group {
  id: string;
  label: string;
  rows: Row[];
}

interface Page {
  title: string;
  icon: LucideIcon;
  placeholder: string;
  /** what one of its rows is called in the root search: "Theme: Dark", "New thread with Ledger" */
  nested?: (label: string) => string;
  rows: Row[];
}

/** the selected bot's earlier chats listed without a query (under their own filter: every one) */
const RECENT_THREADS = 5;
/** rows picked lately, listed without a query */
const RECENT_PICKS = 5;
/** threads listed for a query (fewer than 20: AppuBot's rows are taller) */
const THREAD_LIMIT = 12;
const SETTINGS_LIMIT = 6;
/** chats found by their messages, under the rest */
const MESSAGE_LIMIT = 8;
/** the filters at the field's end: everything, or one kind of result (with no limit to how many) */
type PaletteFilter = 'all' | 'bots' | 'groups' | 'threads' | 'messages';
const FILTERS: PaletteFilter[] = ['all', 'bots', 'groups', 'threads', 'messages'];
const FILTER_LABEL = {
  all: 'nav.palette.filter.all', bots: 'nav.palette.group.bots', groups: 'nav.palette.group.groups', threads: 'nav.palette.group.threads', messages: 'nav.palette.filter.messages',
} as const satisfies Record<PaletteFilter, string>;
/** how long a search runs with nothing found before grey rows stand in for its results */
const SKELETON_AFTER_MS = 120;

const keywords = (value: string, weight = 0.6): SearchField => ({ value, weight, keyword: true });

/** what Enter does, in words for the footer */
const VERB_KEY = { Open: 'nav.palette.open', Run: 'nav.palette.run', Select: 'nav.palette.select' } as const;

/** The sub-pages, built from what is on screen now (null: nothing to pick there). */
function pages(botId: string | null): Record<PageId, Page | null> {
  const s = getState();
  const theme = macSettingsOf(s)?.theme;
  const thread = s.threads.find((t) => t.id === s.selectedThreadId);
  const bot = s.bots.find((b) => b.id === thread?.botId);
  const models = thread ? offeredModels(thread.providerId, thread.models) : [];
  const efforts = thread ? effortsFor(thread, s.threads) : [];
  const pick = (key: string, label: string, run: () => void, extra: Partial<Row> = {}): Row => ({ key, label, run, verb: 'Select', ...extra });
  return {
    theme: {
      title: t('nav.palette.theme'), icon: Sun, placeholder: t('nav.palette.theme.placeholder'), nested: (x) => t('nav.palette.theme.nested', { value: x }),
      rows: [
        pick('theme:light', t('appearance.scheme.light'), () => void updateMacSettings({ theme: 'light' }), { icon: Sun, checked: theme === 'light' }),
        pick('theme:dark', t('appearance.scheme.dark'), () => void updateMacSettings({ theme: 'dark' }), { icon: Moon, checked: theme === 'dark' }),
        pick('theme:system', t('nav.palette.theme.system'), () => void updateMacSettings({ theme: 'system' }), { icon: Monitor, checked: theme === 'system', find: [keywords('auto os system')] }),
      ],
    },
    // the chat's model, and the bot's own from then on (as the side panel's model picker does)
    model: thread && bot && models.length > 1 ? {
      title: t('nav.palette.model'), icon: Brain, placeholder: t('nav.palette.model.placeholder', { name: bot.name }), nested: (x) => t('nav.palette.model.nested', { value: x }),
      rows: models.map((m) => pick(`model:${m.id}`, m.name, () => {
        void setThreadModel(thread, m.id);
        void updateBot(bot, { modelId: m.id }, { errorTitle: t('nav.palette.saveBotFailed') });
      }, { icon: Brain, checked: thread.modelId === m.id, ...(m.description ? { sub: m.description } : {}) })),
    } : null,
    effort: thread && efforts.length > 1 ? {
      title: t('nav.palette.effort'), icon: Zap, placeholder: t('nav.palette.effort.placeholder'), nested: (x) => t('nav.palette.effort.nested', { value: x }),
      rows: efforts.map((e) => pick(`effort:${e.id}`, e.name, () => void setThreadEffort(thread, e.id), { icon: Zap, checked: thread.effortId === e.id })),
    } : null,
    settings: {
      title: t('common.settings'), icon: Settings, placeholder: t('nav.palette.settings.placeholder'),
      rows: SETTINGS_PAGES.map((t) => pick(`tab:${t.id}`, t.label, () => openSettingsHere(t.id), { icon: t.icon, verb: 'Open' })),
    },
  };
}

/** Everything the palette can do (its commands, in AppuBot's terms). */
function actions(botId: string | null, sub: Record<PageId, Page | null>): Row[] {
  const s = getState();
  // the cloud computer has no voice or teach recording (SystemInfo.cloud)
  const lacks = cloudLacks(s.system);
  // voice with an AppuBot computer on screen is heard by this Mac's own model (voice/voiceRoute.ts)
  const voice = currentVoiceRoute().hear !== null;
  const background = !!s.settings?.computer.background;
  const a = (id: string, icon: LucideIcon, label: string, run: () => void, hint?: string, words?: string): Row =>
    ({ key: `action:${id}`, icon, label, run, verb: 'Run', ...(hint ? { hint } : {}), ...(words ? { find: [keywords(words)] } : {}) });
  const page = (id: PageId, label: string, words?: string): Row[] => {
    const p = sub[id];
    return p ? [{ key: `page:${id}`, icon: p.icon, label, page: id, verb: 'Open', ...(words ? { find: [keywords(words)] } : {}) }] : [];
  };
  return [
    a('new-bot', Plus, t('sidebar.newBot'), () => ui.openModal({ kind: 'new-bot' }), undefined, 'create add agent'),
    ...(canSearchMessages() ? [a('search', Search, t('common.search'), () => openPageHere('search'), undefined, 'find messages chats')] : []),
    a('dashboard', LayoutDashboard, t('dashboard.title'), () => openPageHere('dashboard'), undefined, 'cards charts numbers board widgets'),
    a('library', Library, t('library.title'), () => openPageHere('library'), undefined, 'files pictures photos images videos clips documents attachments media'),
    a('planning', CalendarClock, t('planning.title'), () => openPageHere('planning'), undefined, 'calendar schedule routines agenda week month'),
    a('workflows', Workflow, t('workflows.title'), () => openPageHere('workflows'), undefined, 'workflow automation steps runs approval schedule'),
    a('marketplace', Store, t('marketplace.title'), () => openPageHere('marketplace'), undefined, 'marketplace store bots skills add browse directory templates'),
    a('usage', Gauge, t('settings.page.usage'), () => openSettingsHere('usage'), undefined, 'limits plan tokens cost spend quota'),
    ...(botId && voice ? [a('voice', AudioLines, t('nav.palette.action.voice'), () => startVoice(botId, s.selectedThreadId), undefined, 'voice speak call')] : []),
    ...(s.selectedThreadId || s.selectedGroupId ? [a('find', Search, t('nav.palette.action.find'), openFind, shortcut('F'), 'search')] : []),
    ...page('model', t('nav.palette.action.model'), 'agent llm'),
    ...page('effort', t('nav.palette.action.effort'), 'thinking think'),
    a('apps', AppsAdd, t('nav.connectApps'), () => openMarketApps(), undefined, 'integrations gmail slack'),
    a('pair', QrCode, t('nav.palette.action.pair'), () => ui.openModal({ kind: 'pair' }), undefined, 'phone iphone android mobile qr devices'),
    // teach mode records the user's clicks and keys: where computer use runs
    ...(TEACH && !lacks.teach && !noSandbox() ? [a('teach', GraduationCap, t('nav.palette.action.teach'), () => ui.openModal({ kind: 'teach' }), undefined, 'record skill')] : []),
    // a remote computer's screen is the bots' own: no background mode there
    ...(COMPUTER_USE && s.settings && !lacks.background ? [a('background', MousePointerClick, background ? t('nav.palette.action.onScreen') : t('nav.palette.action.background'), () => {
      const cur = getState().settings;
      if (cur) void updateSettings({ computer: { ...cur.computer, background: !cur.computer.background } });
    }, undefined, 'computer use mode')] : []),
    ...page('theme', t('nav.palette.action.theme'), 'appearance dark light mode colour color'),
    // found by what people type when they need help, not only by the label
    a('support', MessageCircle, t('nav.palette.action.supportChat'), () => openSupport(), undefined, 'help contact feedback bug problem question'),
    a('email-support', Mail, t('nav.palette.action.supportEmail', { email: 'sarthak@appubot.com' }), emailSupport, undefined, 'help contact feedback bug problem mail'),
    a('whats-new', Sparkles, t('settings.page.whats-new'), openWhatsNew, undefined, 'changelog release notes'),
    a('update', RefreshCw, t('nav.palette.action.update'), () => void macCall('system.checkForUpdate', {}, { errorTitle: t('nav.palette.action.updateFailed') }), undefined, 'upgrade version'),
    a('settings', Settings, t('common.settings'), () => openSettingsHere(), commandLabel('settings'), 'preferences options'),
    ...page('settings', t('nav.palette.action.settingsPage'), 'preferences options'),
  ];
}

/** Settings' pages and the settings on them, as rows the search finds (the list without a query shows none). */
function settingRows(): Row[] {
  return settingSearchRows().map((r) => ({
    key: r.key, icon: r.icon, label: r.label, sub: r.trail ? t('nav.palette.settingsTrail', { trail: r.trail }) : t('common.settings'),
    run: () => openSettingsHere(r.section, r.anchor), verb: 'Open', find: r.find,
  }));
}

const preview = (t: Pick<Thread, 'lastMessagePreview'> | undefined): string => {
  const p = shownPreview(t?.lastMessagePreview);
  return p ? stripMarkdown(p) : '';
};

/**
 * The bots' earlier chats, the latest activity first: every chat but the one a bot opens on (that is the bot's own row),
 * a group's or a workflow's (its room, its board).
 */
export function earlierChats<T extends Thread>(bots: Bot[], threads: T[]): T[] {
  const own = new Set(bots.map((b) => chatThreadFor({ bots, threads }, b.id)));
  return threads.filter((t) => !own.has(t.id) && ownThread(t))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

/** A thread's row: its bot named when `withBot` (a search across bots), else its latest message. */
function threadRow(t: Thread, botName: string, withBot: boolean): Row {
  const last = preview(t);
  return {
    key: `thread:${t.id}`, icon: MessageSquare, label: threadTitle(t), sub: withBot ? botName : last, time: t.updatedAt, midWord: true,
    find: [keywords(botName, 0.25), keywords(last, 0.4)], run: () => void openThread(t.id), verb: 'Open',
  };
}

/** The name with what matched in semibold. */
/**
 * ⌘K, the command palette (the sidebar's search button opens it too): jump to a bot (its latest message
 * shows), a group or a chat (the selected bot's latest; with a query any bot's, and chats whose messages say it), run
 * an action (voice, find, background mode…), open a setting, or pick from a sub-page (theme, the chat's model and
 * effort, a new thread with another bot, a settings page).
 *
 * Reworked on 2026-11-24: 640 wide (room for the filters), 420 at most, rows of 36, a footer of keys; matching
 * and ranking (paletteSearch.ts) with the matched words in semibold; Recent rows (paletteRecent.ts);
 * sub-pages (Backspace on an empty field or Escape goes back, Tab or Enter goes in) and its shortcuts inside the
 * palette (⌘1…⌘9 a bot, ⌘N, ⌘F, ⌘, as everywhere).
 */
export function QuickSwitcher({ open, onClose }: { open: boolean; onClose: () => void }) {
  // there only while open: closed, it would follow every message streaming in for nothing
  return open ? <Palette onClose={onClose} /> : null;
}

function Palette({ onClose }: { onClose: () => void }) {
  const tr = useT();
  const locale = useLocale();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const selectedBotId = useStore((s) => s.selectedBotId);
  const selectedThreadId = useStore((s) => s.selectedThreadId);
  const groups = useStore((s) => (s.groupsSupported ? s.groups : null));
  const convo = useStore((s) => s.convo);
  const theme = useStore((s) => macSettingsOf(s)?.theme);
  // the other computers' bots, as the sidebar lists them (features/cloud/rosters.ts): found here too, opened on their computer
  const { listed: computers, plain, home } = useListed();
  const rosters = useRosters((s) => s.lists);
  const away = computers.length > 1 ? computers.filter((c) => !c.current && rosters[c.key]).map((c) => ({ c, r: { ...rosters[c.key]!, bots: listedBots(c, rosters[c.key]!.bots, home) } })) : [];
  const awayKey = away.map(({ c }) => c.key).join(' ');
  const [q, setQ] = useState('');
  // the sub-pages gone into, each with the query it left behind (back restores it)
  const [stack, setStack] = useState<{ id: PageId; parentQuery: string }[]>([]);
  const [active, setActive] = useState(0);
  const [filter, setFilter] = useState<PaletteFilter>('all');
  const [picks] = useState<PalettePick[]>(loadPicks);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // a combobox over a listbox: focus stays in the field, the highlighted row is its active descendant
  const listId = `qs-${useId().replace(/:/g, '')}`;
  // typing stays quick while a long list (or the messages) is searched
  const query = useDeferredValue(q);
  // the list keeps an earlier query's results while the new one is searched; a search that takes a moment (a long
  // history on a slow Mac) puts grey rows in their place, and one that doesn't never flashes them
  const searching = q !== query;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!searching) { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), SKELETON_AFTER_MS);
    return () => clearTimeout(t);
  }, [searching]);
  const pageId = stack[stack.length - 1]?.id ?? null;
  // every chat's messages, searched on the computer (one that can): the hits for the query typed
  const [remote, setRemote] = useState<{ query: string; hits: MessageSearchHit[] } | null>(null);
  useEffect(() => {
    const text = query.trim();
    if (pageId || !canSearchMessages() || !messageMatcher(text)) { setRemote(null); return; }
    let live = true;
    const t = setTimeout(() => {
      void searchMessages(text, 40).then((r) => { if (live) setRemote(r ? { query: text, hits: r.hits } : null); }, () => undefined);
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [query, pageId]);

  const sub = useMemo(() => pages(selectedBotId), [selectedBotId, selectedThreadId, threads, bots, theme, locale]);
  const page = pageId ? sub[pageId] : null;

  const sections = useMemo<Group[]>(() => {
    const n = foldQuery(query);
    const botName = (id: string) => bots.find((x) => x.id === id)?.name ?? '';
    // a sub-page: its rows, the search narrowing them
    if (page) {
      if (!n) return [{ id: 'page', label: '', rows: page.rows }];
      const ranked = rankGroups([{ group: 'page', items: page.rows }], (r, typos) => matchFields(n, [{ value: r.label, weight: 1 }, ...(r.find ?? [])], { typos }));
      return ranked.map(({ ranked: rows }) => ({ id: 'page', label: '', rows: rows.map(({ item, match }) => ({ ...item, ranges: match.ranges })) }));
    }

    // ⌘1…⌘9 open the n-th bot (MainLayout): its row says so
    const botRows: Row[] = buildRoster(bots, threads, { unread: {}, waiting: new Set() }).map(({ bot: x, latest }): Row => {
      const last = preview(latest);
      const at = bots.findIndex((y) => y.id === x.id);
      return {
        key: `bot:${x.id}`, bot: x, label: x.name, sub: last || x.job, time: last ? latest?.updatedAt : undefined,
        find: [keywords(x.job), keywords(last, 0.4)], run: () => openBot(x.id), verb: 'Open',
        ...(at >= 0 && at < 9 ? { hint: shortcut(String(at + 1)) } : {}),
      };
    }).concat(away.flatMap(({ c, r }) => buildRoster(r.bots, r.threads, { unread: {}, waiting: new Set() }).map(({ bot: x, latest, chat }): Row => {
      const last = preview(latest);
      return {
        key: `bot:${c.key}/${x.id}`, bot: x, label: x.name, sub: plain ? last || x.job : `${c.short} · ${last || x.job}`, time: last ? latest?.updatedAt : undefined,
        find: [keywords(x.job), keywords(last, 0.4), keywords(c.name, 0.3)], verb: 'Open',
        run: () => void openOnComputer(c.key, { botId: x.id, ...(chat ? { threadId: chat.id } : {}) }),
      };
    })));
    // rooms by name or a member's, newest activity first
    const groupRows: Row[] = [...(groups ?? [])]
      .sort((x, y) => (y.lastActiveAt ?? y.createdAt) - (x.lastActiveAt ?? x.createdAt))
      .map((x) => {
        const members = x.botIds.map(botName).filter(Boolean).join(', ');
        return { key: `group:${x.id}`, icon: Users, label: x.name, sub: x.lastMessagePreview ? stripMarkdown(x.lastMessagePreview) : members, time: x.lastActiveAt, find: [keywords(members, 0.4)], run: () => ui.selectGroup(x.id), verb: 'Open' };
      });
    const actionRows = actions(selectedBotId, sub);
    // every option of a sub-page as a row of its own, found from here: "dark" lists "Theme: Dark"
    const nestedRows: Row[] = (Object.keys(sub) as PageId[]).flatMap((id) => {
      const p = sub[id];
      if (!p?.nested) return [];
      // a query that only names the sub-page ("them", "new thread") wants its row, not every option in it
      if (n && foldQuery(p.title).startsWith(n)) return [];
      return p.rows.map((r) => ({ ...r, label: p.nested!(r.label), sub: undefined, find: r.find, verb: 'Run' as const }));
    });

    if (!n) {
      // Recent: what was picked here lately, still there to pick (any kind of row)
      const byKey = new Map<string, Row>();
      for (const r of [...botRows, ...groupRows, ...actionRows, ...nestedRows, ...settingRows()]) byKey.set(r.key, r);
      const earlier = earlierChats(bots, threads);
      for (const t of earlier) byKey.set(`thread:${t.id}`, threadRow(t, botName(t.botId), t.botId !== selectedBotId));
      const recent = recentKeys(picks, Date.now()).flatMap((k) => byKey.get(k) ?? []).filter((r) => r.key !== `thread:${selectedThreadId}`).slice(0, RECENT_PICKS);
      const shown = new Set(recent.map((r) => r.key));
      const fresh = (rows: Row[]) => rows.filter((r) => !shown.has(r.key));
      const chats = filter === 'threads' ? earlier : earlier.filter((t) => t.botId === selectedBotId).slice(0, RECENT_THREADS);
      const mine = chats.map((t) => threadRow(t, botName(t.botId), t.botId !== selectedBotId));
      return [
        { id: 'recent', label: tr('nav.palette.group.recent'), rows: recent },
        { id: 'bots', label: tr('nav.palette.group.bots'), rows: fresh(botRows) },
        { id: 'groups', label: tr('nav.palette.group.groups'), rows: fresh(groupRows) },
        { id: 'threads', label: tr('nav.palette.group.threads'), rows: filter === 'threads' ? mine : fresh(mine) },
        { id: 'actions', label: tr('nav.palette.group.actions'), rows: fresh(actionRows) },
      ].filter((g) => g.rows.length);
    }

    // any bot's threads, newest first (the search keeps that order among equal matches)
    const threadRows = [...threads].sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0)).map((t) => threadRow(t, botName(t.botId), t.botId !== selectedBotId));
    const ranked = rankGroups(
      [
        { group: { id: 'bots', label: tr('nav.palette.group.bots'), limit: Infinity }, items: botRows },
        { group: { id: 'groups', label: tr('nav.palette.group.groups'), limit: Infinity }, items: groupRows },
        { group: { id: 'threads', label: tr('nav.palette.group.threads'), limit: filter === 'threads' ? Infinity : THREAD_LIMIT }, items: threadRows },
        { group: { id: 'actions', label: tr('nav.palette.group.actions'), limit: Infinity }, items: [...actionRows, ...nestedRows] },
        { group: { id: 'settings', label: tr('common.settings'), limit: SETTINGS_LIMIT }, items: settingRows() },
      ],
      (r, typos) => matchFields(n, [{ value: r.label, weight: 1, midWord: !!r.midWord }, ...(r.find ?? [])], { typos }),
      (r) => ({ pickedAt: pickedFor(picks, r.key, n), usedAt: r.time ?? 0 }),
    );
    const out: Group[] = ranked.map(({ group, ranked: rows }) => ({
      id: group.id, label: group.label,
      rows: rows.slice(0, group.limit).map(({ item, match }) => ({ ...item, ranges: match.ranges })),
    }));

    // In messages (a search of the messages this app holds: the chats opened or fetched ahead, ≤ 40): the
    // chats whose messages say it that aren't listed already, the best match of each, the closest and newest first
    // searched on the computer, every chat: each chat once, at its best match, then the whole list on the Search page
    const messageLimit = filter === 'messages' ? Infinity : MESSAGE_LIMIT;
    if (canSearchMessages()) {
      if (remote?.query !== query.trim() || !remote.hits.length) return out;
      const listed = new Set(out.flatMap((g) => g.rows.map((r) => r.key)));
      const seen = new Set<string>();
      const messageRows: Row[] = [];
      for (const h of remote.hits) {
        const t = threads.find((x) => x.id === h.threadId);
        if (!t || seen.has(t.id) || listed.has(`thread:${t.id}`) || messageRows.length >= messageLimit) continue;
        seen.add(t.id);
        messageRows.push({
          ...threadRow(t, botName(t.botId), true), time: h.createdAt, run: () => void openMessage(t.id, h.messageId),
          hit: { who: h.role === 'user' ? tr('nav.palette.you') : botName(t.botId), text: h.snippet, ranges: h.ranges },
        });
      }
      messageRows.push({ key: 'action:search-all', icon: Search, label: tr('search.allResults'), run: () => openPageHere('search', query.trim()), verb: 'Open' });
      return [...out, { id: 'messages', label: tr('nav.palette.group.messages'), rows: messageRows }];
    }
    const matcher = messageMatcher(query);
    if (!matcher) return out;
    const listed = new Set(out.flatMap((g) => g.rows.map((r) => r.key)));
    const found: { t: Thread; who: string; quality: number; at: number; text: string; ranges: SearchRange[] }[] = [];
    for (const [threadId, c] of Object.entries(convo)) {
      const t = threads.find((x) => x.id === threadId);
      if (!t || listed.has(`thread:${t.id}`)) continue;
      let best: (typeof found)[number] | undefined;
      for (let i = c.ids.length - 1; i >= 0; i--) {
        const m = c.byId[c.ids[i]!];
        if (!m) continue;
        const hit = matcher(messageRawText(m));
        if (hit && (!best || hit.quality > best.quality)) {
          best = { t, who: m.role === 'user' ? tr('nav.palette.you') : (m.from?.name ?? botName(t.botId)), quality: hit.quality, at: m.createdAt, text: hit.snippet, ranges: hit.ranges };
          if (hit.quality === 1) break;
        }
      }
      if (best) found.push(best);
    }
    found.sort((a, b) => b.quality - a.quality || b.at - a.at);
    const messageRows: Row[] = found.slice(0, messageLimit).map((f) => ({
      ...threadRow(f.t, botName(f.t.botId), true), time: f.at, hit: { who: f.who, text: f.text, ranges: f.ranges },
    }));
    return messageRows.length ? [...out, { id: 'messages', label: tr('nav.palette.group.messages'), rows: messageRows }] : out;
  }, [query, page, sub, bots, threads, groups, selectedBotId, selectedThreadId, convo, picks, locale, remote, rosters, awayKey, filter]);

  // one kind of result: that section alone (a sub-page has no filters)
  const filters = page ? [] : FILTERS.filter((f) => f !== 'groups' || !!groups);
  const view = useMemo(() => (filter === 'all' || page ? sections : sections.filter((g) => g.id === filter)), [sections, filter, page]);
  const rows = useMemo(() => view.flatMap((g) => g.rows), [view]);
  const pickFilter = (f: PaletteFilter) => { setFilter(f); setActive(0); input.current?.focus(); };
  // the list changes under the highlight as chats move: it stays in range
  const at = Math.min(active, Math.max(0, rows.length - 1));
  const current = rows[at];

  // another query or page highlights its first row (a sub-page its current value)
  useEffect(() => {
    setActive(page && !query ? Math.max(0, page.rows.findIndex((r) => r.checked)) : 0);
  }, [query, pageId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const enter = (id: PageId) => {
    setStack((s) => [...s, { id, parentQuery: q }]);
    setQ('');
    input.current?.focus();
  };
  const back = () => {
    const top = stack[stack.length - 1];
    if (!top) return;
    setStack((s) => s.slice(0, -1));
    setQ(top.parentQuery);
    input.current?.focus();
  };
  const choose = (r: Row | undefined) => {
    // (while grey rows stand in, the highlight is an earlier query's)
    if (!r || slow) return;
    if (r.page) { enter(r.page); return; }
    savePick(r.key, foldQuery(q));
    onClose();
    r.run?.();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter that confirms an IME candidate is part of typing
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const cmd = (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey;
    // ⌘1…⌘9: the n-th bot, as outside the palette
    if (cmd && /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      const bot = getState().bots[Number(e.key) - 1];
      if (bot) choose({ key: `bot:${bot.id}`, label: bot.name, run: () => openBot(bot.id), verb: 'Open' });
      return;
    }
    // an action's own shortcut (⌘N, ⌘F, ⌘,) runs it from here too, whatever the list shows
    const pressed = chordOf(e);
    if (pressed && (pressed.mod || pressed.alt)) {
      const hit = actions(selectedBotId, sub).find((r) => r.hint === chordLabel(pressed));
      if (hit) { e.preventDefault(); choose(hit); return; }
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!rows.length) return;
      // round the ends: past the last row comes the first, and back
      setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(current);
    } else if (e.key === 'Tab' && !e.shiftKey && current?.page) {
      e.preventDefault();
      enter(current.page);
    } else if (e.key === 'Tab' && filters.length) {
      // Tab and ⇧Tab go round the filters (Tab into a row's sub-page comes first)
      e.preventDefault();
      const i = Math.max(0, filters.indexOf(filter));
      pickFilter(filters[(i + (e.shiftKey ? -1 : 1) + filters.length) % filters.length]!);
    } else if ((e.key === 'Backspace' && q === '' && stack.length) || (e.key === 'Escape' && stack.length)) {
      // the dialog would close on Escape: a sub-page goes back instead
      e.preventDefault();
      back();
    }
  };

  let index = -1;
  const empty = page ? tr('nav.palette.emptyPage') : tr('nav.palette.empty');
  return (
    <Dialog
      open
      onClose={onClose}
      hideClose
      instant
      label={tr('nav.palette.label')}
      className="palette mt-[10vh] max-h-[min(420px,calc(100vh-48px))] w-[min(640px,calc(100vw-48px))] self-start"
      bodyClassName="flex flex-col overflow-hidden p-0! [scrollbar-gutter:auto]"
    >
      <div className="palette-head hairline-b flex shrink-0 items-center gap-2.5 px-4">
        {page ? (
          <button type="button" aria-label={tr('common.back')} onClick={back} className="ab-pill squircle -ms-1 flex size-control-xs items-center justify-center rounded-control-sm text-muted outline-none hover:text-fg">
            <Icon icon={ArrowLeft} size={17} />
          </button>
        ) : (
          <Icon icon={Search} size={17} className="text-muted" />
        )}
        {page ? <span className="ab-pill squircle shrink-0 rounded-[6px] bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] px-1.5 py-0.5 text-note font-medium text-fg-2">{page.title}</span> : null}
        <input
          ref={input}
          autoFocus
          data-autofocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          placeholder={page ? page.placeholder : tr('nav.palette.placeholder')}
          aria-label={tr('common.search')}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={current ? `${listId}-${at}` : undefined}
          className="h-12 min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted"
        />
        {filters.length ? (
          <div className="palette-filters -me-1.5 shrink-0">
            <PanelTabs small items={filters.map((f) => ({ id: f, label: tr(FILTER_LABEL[f]) }))} value={filter} onChange={pickFilter} />
          </div>
        ) : null}
      </div>
      <div ref={list} id={listId} role="listbox" aria-label={tr('settings.results')} aria-busy={searching || undefined} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
        {(slow ? [] : view).map((g) => (
          <Fragment key={g.id}>
            {g.label ? <div role="presentation" className="px-2 pt-1.5 pb-1 text-note font-medium text-muted/80 first:pt-0.5">{g.label}</div> : null}
            {g.rows.map((r) => {
              const i = ++index;
              return (
                <button
                  key={r.key}
                  type="button"
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === at}
                  {...(r.checked !== undefined ? { 'aria-checked': r.checked } : {})}
                  tabIndex={-1}
                  data-index={i}
                  onMouseMove={() => { if (i !== at) setActive(i); }}
                  // the field keeps the focus (and its caret)
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(r)}
                  className={cn(PALETTE_ROW, i === at && PALETTE_ROW_ON)}
                >
                  {r.bot ? <BotAvatar bot={r.bot} size={20} /> : <span className="flex size-5 shrink-0 items-center justify-center text-fg-2"><Icon icon={r.icon ?? SlidersHorizontal} size={16} /></span>}
                  {r.hit ? (
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="truncate text-copy text-fg">{r.label}</span>
                        {r.sub ? <span className="max-w-[45%] shrink-0 truncate text-note text-muted/80">{r.sub}</span> : null}
                      </span>
                      <span className="truncate text-note text-muted">
                        <span className="font-medium text-fg-2">{r.hit.who}:</span> <Marked text={r.hit.text} ranges={r.hit.ranges} />
                      </span>
                    </span>
                  ) : (
                    <span className="flex min-w-0 flex-1 items-baseline gap-2">
                      <span className="max-w-[65%] shrink-0 truncate text-copy text-fg"><Marked text={r.label} ranges={r.ranges} /></span>
                      {r.sub ? <span className="min-w-0 truncate text-note text-muted">{r.sub}</span> : null}
                    </span>
                  )}
                  {r.time ? <span className="shrink-0 text-note tabular-nums text-muted">{timeAgo(r.time)}</span> : null}
                  {r.hint ? <Kbd>{r.hint}</Kbd> : null}
                  {r.checked ? <Icon icon={Check} size={16} className="shrink-0 text-fg-2" /> : null}
                  {r.page ? <Icon icon={ChevronRight} size={16} className="-me-0.5 shrink-0 text-muted/80" /> : null}
                </button>
              );
            })}
          </Fragment>
        ))}
        {/* a search that takes a moment: grey rows in place of an earlier query's results */}
        {slow ? <PaletteSkeleton /> : null}
        {!rows.length && !slow ? <div role="presentation" className="px-3 py-10 text-center text-copy text-muted">{empty}</div> : null}
      </div>
      {/* the footer: the keys the list answers to */}
      <PaletteFooter verb={slow || !current ? undefined : tr(VERB_KEY[current.verb])} escKeys={page ? ['⌫', 'esc'] : ['esc']} escLabel={page ? tr('common.back') : tr('common.close')} filter={filters.length > 0} />
    </Dialog>
  );
}
