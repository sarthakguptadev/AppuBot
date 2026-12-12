// A Marketplace item's picture (cardLook.ts): its gradient with the item's mark in the middle, on a card and, small,
// at the top of its sheet.
import { useState, type ReactNode } from 'react';
import type { AppToolkit, DirectoryIndex, SkillsIndex } from '@appubot/protocol';
import { cn } from '../../components/ui';
import { useDirectory, useSkillsIndex } from '../../lib/directory';
import { appLook, artVars, botLooks, lookFrom, markOn, skillLooks, skillSeed, type Look } from './cardLook';
import looks from './appLooks.json';

const APP_LOOKS = looks as Record<string, string>;

/** the gradient, then the mark; `tile` is the sheet's small square */
export function Art({ seed, look, tile, className, children }: { seed: string; look: Look; tile?: boolean; className?: string; children: ReactNode }) {
  return (
    <span className={cn('mk-art', tile && 'mk-art-tile', className)} style={artVars(seed, look)} aria-hidden>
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

/** a skill's name, in white; its longest word picks a step so it fits */
export function SkillName({ name }: { name: string }) {
  const longest = Math.max(...name.split(/\s+/).map((w) => w.length));
  return <span dir="auto" className="mk-art-name" data-fit={longest > 11 ? 'l' : longest > 8 ? 'm' : undefined}>{name}</span>;
}

/** an app's picture: its logo in its own colours on a gradient of them, or its initial when there's none */
export function AppArt({ toolkit, tile }: { toolkit: Pick<AppToolkit, 'slug' | 'name' | 'logo'>; tile?: boolean }) {
  const [broken, setBroken] = useState(false);
  const { look, seed } = appLook(toolkit.slug, APP_LOOKS[toolkit.slug]);
  const logo = toolkit.logo && !broken ? toolkit.logo : null;
  return (
    <Art seed={seed} look={look} tile={tile}>
      {logo
        ? <img src={logo} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} className={cn('mk-art-logo', look.mark === 't' && 'mk-art-sq')} />
        : <span className="mk-art-letter" style={{ color: markOn(look.colors[0]) }}>{toolkit.name.trim().charAt(0).toUpperCase()}</span>}
    </Art>
  );
}
