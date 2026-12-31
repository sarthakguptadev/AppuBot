// A Marketplace item's picture, the same in its row and, larger, at the top of its sheet: a bot's face on its own colour,
// a skill's book on its gradient (cardLook.ts), an app's logo tile (AppRow's AppLogo).
import type { CSSProperties, ReactNode } from 'react';
import type { BotFile, SkillsIndex } from '@appubot/protocol';
import { BookOpen } from '../../components/ui/icons';
import { BotAvatar, Icon } from '../../components/ui';
import { useSkillsIndex } from '../../lib/directory';
import { artVars, lookFrom, skillLooks, skillSeed, type Look } from './cardLook';

/** the gradient, then the mark, on a small square */
export function Art({ seed, look, size, children }: { seed: string; look: Look; size: number; children: ReactNode }) {
  return (
    <span className="mk-art" style={{ ...artVars(seed, look), '--tile': `${size}px` } as CSSProperties} aria-hidden>
      <span className="mk-art-bg" />
      <span className="mk-art-mark">{children}</span>
    </span>
  );
}

const skillCache = new WeakMap<SkillsIndex, Map<string, Look>>();

/** a skill's look and seed, spread over the whole list */
export function useSkillLook(slug: string, color: string): { seed: string; look: Look } {
  const index = useSkillsIndex((s) => s.index);
  let all = index ? skillCache.get(index) : undefined;
  if (index && !all) skillCache.set(index, (all = skillLooks(index.skills)));
  return { seed: skillSeed(slug), look: all?.get(slug) ?? lookFrom(skillSeed(slug), [color]) };
}

/** a bot's face on a tint of its colour (40px in a row, 56 in its sheet) */
export function BotTile({ look, size = 40 }: { look: BotFile['look']; size?: number }) {
  return (
    <span className="mk-face" style={{ '--face': look.color, '--tile': `${size}px` } as CSSProperties}>
      <BotAvatar {...(look.character ? { figure: look.character } : { shape: look.shape })} color={look.color} accessory={look.accessory ?? null} size={size * 0.75} still />
    </span>
  );
}

/** a skill's gradient, with a book on it (40px in a row, 56 in its sheet) */
export function SkillTile({ slug, color, size = 40 }: { slug: string; color: string; size?: number }) {
  const { seed, look } = useSkillLook(slug, color);
  return <Art seed={seed} look={look} size={size}><Icon icon={BookOpen} size={size / 2} className="mk-art-icon" /></Art>;
}
