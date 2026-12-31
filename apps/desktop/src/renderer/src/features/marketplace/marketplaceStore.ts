/**
 * What the Marketplace shows: All (some of each), Bots, Skills, Apps or Tools, the search, the category picked, and the bot, skill or app open in
 * its sheet.
 * Kept while the app runs, so going back to the page finds it as it was. A site Add (the desktop link, the web app's
 * address) opens an item here; nothing is added until its Add.
 */
import { create } from 'zustand';
import { filterDirectory } from '@appubot/chat-core';
import type { Bot, DirectoryIndex, MarketItem, MarketSkill, Skill, SkillsIndex } from '@appubot/protocol';
import { ui } from '../../lib/store';

export type MarketTab = 'all' | 'bots' | 'skills' | 'apps' | 'tools';
/** what a sheet shows: a bot or skill of the site's lists, an app of the apps directory, or one of the cloud's tools, by its slug */
export type MarketOpen = MarketItem | { kind: 'app' | 'tool'; slug: string };

interface MarketState {
  tab: MarketTab;
  query: string;
  /** a category id ('' all) */
  category: string;
  open: MarketOpen | null;
  /** Apps: every app, or the ones already connected */
  appsView: 'browse' | 'connected';
  /** the app open in its sheet is to be added once it is known (a link that asked to add it) */
  appsAdd: boolean;
}

export const useMarketplace = create<MarketState>()(() => ({ tab: 'all', query: '', category: '', open: null, appsView: 'browse', appsAdd: false }));

/** a kind's chip: that kind, every category (the one on screen pressed again leaves its category, or the connected apps) */
export const setMarketTab = (tab: MarketTab): void => useMarketplace.setState((s) => (s.tab === tab ? { category: '', appsView: 'browse' } : { tab, category: '' }));
export const setMarketQuery = (query: string): void => useMarketplace.setState(query.trim() ? { query, appsView: 'browse' } : { query });
export const setMarketCategory = (category: string): void => useMarketplace.setState({ category, appsView: 'browse' });
export const openMarketSheet = (open: MarketOpen | null): void => useMarketplace.setState({ open, appsAdd: false });
export const setMarketAppsView = (appsView: MarketState['appsView']): void => useMarketplace.setState({ appsView });
/** the search and the category both back to everything (an empty list's Clear) */
export const clearMarketSearch = (): void => useMarketplace.setState({ query: '', category: '' });

/** "bot:<slug>" or "skill:<slug>" as the item it names; null for anything else */
export function marketItemFromId(id: string): MarketItem | null {
  const m = /^(bot|skill):([a-z0-9-]{2,48})$/.exec(id);
  return m ? { kind: m[1] as MarketItem['kind'], slug: m[2]! } : null;
}

/** The Marketplace on screen with an item open (from a site Add): its tab, the whole list, its sheet. */
export function openMarketItem(item: MarketItem | string): void {
  const it = typeof item === 'string' ? marketItemFromId(item) : item;
  if (!it) return;
  useMarketplace.setState({ tab: it.kind === 'bot' ? 'bots' : 'skills', query: '', category: '', open: it, appsAdd: false });
  ui.openPage('marketplace');
}

/**
 * The Marketplace on screen on its Apps (Connect apps everywhere: the sidebar, Settings, a bot's panel, the palette, a
 * link to an app): every app, or the connected ones; with `slug`, that app's sheet open, and with `add` its Add started
 * once it is known.
 */
export function openMarketApps({ view = 'browse', slug, add = false }: { view?: MarketState['appsView']; slug?: string; add?: boolean } = {}): void {
  useMarketplace.setState({ tab: 'apps', query: '', category: '', appsView: slug ? 'browse' : view, open: slug ? { kind: 'app', slug } : null, appsAdd: !!slug && add });
  ui.openPage('marketplace');
}

/** The skills for a search and a category ('' all), newest on the list first. */
export function filterSkills(index: Pick<SkillsIndex, 'skills'>, query: string, category: string): MarketSkill[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return index.skills
    .filter((s) => {
      if (category && s.category !== category) return false;
      if (!words.length) return true;
      const hay = [s.name, s.line, s.author.name, s.category, s.folder].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => b.added.localeCompare(a.added));
}

/** The bots that have a Marketplace skill (by its slug), from every bot's skills on the computer. */
export function botsWithSkill(skills: readonly Skill[], slug: string): string[] {
  return [...new Set(skills.filter((k) => k.marketplace === slug && k.botId).map((k) => k.botId!))];
}

/** The bots on the computer added from a Marketplace bot (by its slug), the first added first. */
export function botsFromMarket(bots: readonly Bot[], slug: string): Bot[] {
  return bots.filter((b) => b.marketplace === slug).sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * What a skill's sheet shows: the skill once the list has it; until this run's read of the list has answered, that it
 * is on its way (a skill newer than the kept list); a list that couldn't be read, that (with Try again); else that the
 * skill isn't in the Marketplace.
 */
export function skillSheetState(found: boolean, list: { loading: boolean; failed: boolean; read: boolean }): 'skill' | 'loading' | 'failed' | 'missing' {
  if (found) return 'skill';
  if (list.loading || !list.read) return 'loading';
  return list.failed ? 'failed' : 'missing';
}

/** A tab's chips: its categories that hold something, with how many, in the list's own order (All has none; the Apps' and the Tools' come with their lists). */
export function categoryChips(tab: MarketTab, bots: DirectoryIndex | null, skills: SkillsIndex | null): { id: string; name: string; count: number }[] {
  if (tab === 'apps' || tab === 'tools' || tab === 'all') return [];
  const items: { category: string }[] = tab === 'bots' ? bots?.bots ?? [] : skills?.skills ?? [];
  const cats = tab === 'bots' ? bots?.categories ?? [] : skills?.categories ?? [];
  return cats.map((c) => ({ id: c.id, name: c.name, count: items.filter((x) => x.category === c.id).length })).filter((c) => c.count > 0);
}

export { filterDirectory as filterBots };
