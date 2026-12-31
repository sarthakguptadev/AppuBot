/**
 * Dev-only: the Marketplace's tools (`&tools=1`; `&tools=free` on a plan without them, `&tools=failed` when the list
 * can't be read). Made-up services and prices.
 */
import { PLAN_REQUIRED, type PaidTool, type PaidToolRule } from '@appubot/protocol';
import { searchApps } from '@appubot/chat-core';
import { GatewayError } from '../lib/gateway';
import type { MockGateway } from './MockGateway';
import type { Handlers } from './mockHandlers';

const asked = (): string | null => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('tools'));
export const mockHasTools = (): boolean => !!asked();

const CATEGORIES = { 'lead-generation': 'Lead generation', 'social-market-intelligence': 'Social & market intelligence', 'seo-geo': 'SEO & GEO', 'content-creation': 'Content creation', 'compliance-finance': 'Compliance & finance' };
type Seed = [slug: string, name: string, category: keyof typeof CATEGORIES, about: string, rule: PaidToolRule, prices: [string, number][]];
const SEED: Seed[] = [
  ['email.find', 'Find a work email', 'lead-generation', 'Give a name and a company’s domain, or a profile link. Returns the person’s work email.', 'found', [['Finder One', 0.0495], ['Quick Lookup', 0.4834], ['Mailhunt', 2.45]]],
  ['email.verify', 'Check an email address', 'lead-generation', 'Give an address. Returns whether it takes mail.', 'call', [['Bouncecheck', 0.178], ['Finder One', 0.2175]]],
  ['web.search', 'Search the web', 'social-market-intelligence', 'Give a question. Returns the pages found, each with its title and link.', 'call', [['Smallfish', 0], ['Lightscrape', 0.015]]],
  ['web.scrape', 'Read a web page', 'social-market-intelligence', 'Give a page’s address. Returns its text.', 'call', [['Smallfish', 0]]],
  ['trend.get', 'Get a keyword’s search trend, by country and over the last five years', 'seo-geo', 'Give a keyword and a country. Returns interest over time.', 'result', [['Ranklab', 1.2]]],
  ['video.animate', 'Animate a character from a performance video', 'content-creation', 'Give a picture and a video of a person acting. Returns the video.', 'second', [['Runner', 5], ['Highfield Motion Control Professional', 12.6]]],
  ['image.generate', 'Generate an image', 'content-creation', 'Give a prompt. Returns the image.', 'done', [['Flux Small', 0.9], ['Seedpicture', 2]]],
  ['speech.generate', 'Read a text aloud', 'content-creation', 'Give a text and a voice. Returns the sound.', 'characters', [['Voicebox', 1.5]]],
  ['company.verify', 'Check a company’s registration', 'compliance-finance', 'Give a company and its country. Returns what the register has.', 'found', [['Registry', 14.5]]],
];
const paidFrom = (prices: [string, number][]): number | undefined => (prices[0]![1] === 0 ? prices.find(([, n]) => n > 0)?.[1] : undefined);
const TOOLS: PaidTool[] = SEED.map(([slug, name, category, about, rule, prices]) => ({
  slug, name, category, about, price: { credits: prices[0]![1], rule }, ...(prices.length > 1 ? { from: true } : {}), paidFrom: paidFrom(prices), providers: prices.map(([n, credits]) => ({ name: n, price: { credits, rule } })),
}));
const categories = Object.entries(CATEGORIES).map(([id, name]) => ({ id, name }));

type ToolHandlers = Pick<Handlers, 'tools.catalog' | 'tools.set' | 'agent.tools.find' | 'agent.tools.price' | 'agent.tools.run'>;
export function createToolsHandlers(g: MockGateway): ToolHandlers {
  let added = asked() === '1' ? ['email.verify'] : [];
  const unknown = (method: string) => () => { throw new GatewayError('unknown_method', `Unknown method ${method}`); };
  return {
    'tools.catalog': (p) => {
      if (!mockHasTools()) unknown('tools.catalog')();
      if (asked() === 'failed') throw new GatewayError('unavailable', 'The tools can’t be listed now.');
      const rest = { categories, added, ...(asked() === 'free' ? { locked: true } : {}) };
      if (p?.slugs?.length) { const tools = TOOLS.filter((t) => p.slugs!.includes(t.slug)); return { ...rest, tools, total: tools.length }; }
      const from = Number(p?.cursor ?? 0) || 0;
      const to = from + (p?.limit ?? 60);
      const of = TOOLS.filter((t) => !p?.category || t.category === p.category);
      const list = p?.search?.trim() ? searchApps(of.map((t) => ({ ...t, description: t.about, categories: [t.category] })), p.search, categories) : of;
      return { ...rest, tools: list.slice(from, to), total: list.length, ...(to < list.length ? { nextCursor: String(to) } : {}) };
    },
    'tools.set': (p) => {
      if (asked() === 'free' && p.on) throw new GatewayError(PLAN_REQUIRED, 'Tools come with a paid plan.');
      added = [...added.filter((x) => !p.slugs.includes(x)), ...(p.on ? p.slugs : [])];
      g.emit('tools.updated', { added });
      return { added };
    },
    'agent.tools.find': unknown('agent.tools.find'),
    'agent.tools.price': unknown('agent.tools.price'),
    'agent.tools.run': unknown('agent.tools.run'),
  };
}
