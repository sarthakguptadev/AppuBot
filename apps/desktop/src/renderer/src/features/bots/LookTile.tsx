/**
 * One look to pick, drawn as the bot would wear it: a shape or a saved character in the chosen colour (and wearing
 * the accessory to pick, in the accessories' row), on a tile whose
 * light fill shows it under the pointer and marks it once chosen (a rounded rect, concentric with the tile; no ring
 * round the figure, which would stay put while the figure moves). Used wherever a look is picked: the New bot dialog
 * and the look picker under a bot's avatar.
 */
import type { ButtonHTMLAttributes } from 'react';
import type { BotAccessory } from '@appubot/protocol';
import type { BotFigure } from '@appubot/chat-core';
import { BotAvatar, cn } from '../../components/ui';

export function LookTile({ figure, color, accessory, selected, size = 36, tile = Math.round(size * 4 / 3), fit, label, className, ...rest }: {
  figure: BotFigure;
  color: string;
  /** what it wears (none unless given) */
  accessory?: BotAccessory | null;
  selected: boolean;
  /** the avatar's size */
  size?: number;
  /** the tile's, a third larger unless given */
  tile?: number;
  /** drawn this much smaller and lower (px), to stand in line with the others of its row */
  fit?: { scale: number; drop: number };
  label: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'>) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={label}
      {...rest}
      style={{ width: tile, height: tile }}
      className={cn(
        'ab-press relative inline-flex shrink-0 items-center justify-center rounded-[14px] outline-none',
        selected ? 'bg-[color-mix(in_srgb,var(--ab-fg)_9%,transparent)]' : 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]',
        className,
      )}
    >
      <span className="inline-flex shrink-0" style={fit ? { transform: `translateY(${fit.drop}px) scale(${fit.scale})` } : undefined}>
        <BotAvatar figure={figure} color={color} accessory={accessory ?? null} size={size} still />
      </span>
    </button>
  );
}
