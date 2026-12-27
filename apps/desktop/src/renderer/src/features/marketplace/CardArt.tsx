// A Marketplace item's picture. In a row: a bot's face on its own colour, a skill's book on its gradient, an app's logo
// tile (AppRow's AppLogo). At the top of a sheet: the item's gradient (cardLook.ts) with its mark in the middle.
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { AppToolkit, DirectoryBot, DirectoryIndex, SkillsIndex } from '@appubot/protocol';
import { BookOpen } from '../../components/ui/icons';
import { BotAvatar, Icon, cn } from '../../components/ui';
import { useDirectory, useSkillsIndex } from '../../lib/directory';
import { appLook, artVars, botLooks, lookFrom, markOn, skillLooks, skillSeed, type Look } from './cardLook';
import looks from './appLooks.json';

const APP_LOOKS = looks as Record<string, string>;

/** the gradient, then the mark, on a small square */
export function Art({ seed, look, children }: { seed: string; look: Look; children: ReactNode }) {
  return (
    <span className="mk-art" style={artVars(seed, look)} aria-hidden>
      <span className="mk-art-bg" />
      <span className="mk-art-mark">{children}</span>
    </span>
  );
}

const botCache = new WeakMap<DirectoryIndex, Map<string, Look>>();
const skillCache = new WeakMap<SkillsIndex, Map<string, Look>>();

/** a bot's look, spread over the whole list (the same whatever is filtered) */
export function useBotLook(slug: string, color: string): Look {
  const index = useDirectory((s) => s.index);
  let all = index ? botCache.get(index) : undefined;
  if (index && !all) botCache.set(index, (all = botLooks(index.bots)));
  return all?.get(slug) ?? lookFrom(slug, [color]);
}

/** a skill's look and seed, spread over the whole list */
export function useSkillLook(slug: string, color: string): { seed: string; look: Look } {
  const index = useSkillsIndex((s) => s.index);
  let all = index ? skillCache.get(index) : undefined;
  if (index && !all) skillCache.set(index, (all = skillLooks(index.skills)));
  return { seed: skillSeed(slug), look: all?.get(slug) ?? lookFrom(skillSeed(slug), [color]) };
}

/** a row's bot: its face on a tint of its colour */
export function BotTile({ look }: { look: DirectoryBot['look'] }) {
  return (
    <span className="mk-face" style={{ '--face': look.color } as CSSProperties}>
      <BotAvatar shape={look.shape} color={look.color} accessory={look.accessory ?? null} size={30} still />
    </span>
  );
}

/** a skill's gradient, with a book on it */
export function SkillTile({ slug, color, size = 24 }: { slug: string; color: string; size?: number }) {
  const { seed, look } = useSkillLook(slug, color);
  return <Art seed={seed} look={look}><Icon icon={BookOpen} size={size} className="mk-art-icon" /></Art>;
}

/** an app's picture: its logo in its own colours on a gradient of them, or its initial when there's none */
export function AppArt({ toolkit }: { toolkit: Pick<AppToolkit, 'slug' | 'name' | 'logo'> }) {
  const [broken, setBroken] = useState(false);
  const { look, seed } = appLook(toolkit.slug, APP_LOOKS[toolkit.slug]);
  const logo = toolkit.logo && !broken ? toolkit.logo : null;
  return (
    <Art seed={seed} look={look}>
      {logo
        ? <img src={logo} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} className={cn('mk-art-logo', look.mark === 't' && 'mk-art-sq')} />
        : <span className="mk-art-letter" style={{ color: markOn(look.colors[0]) }}>{toolkit.name.trim().charAt(0).toUpperCase()}</span>}
    </Art>
  );
}
