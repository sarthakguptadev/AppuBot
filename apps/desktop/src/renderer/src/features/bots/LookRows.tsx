/**
 * What every look picker offers under its shapes (the New bot dialog, the side panel's avatar): what the bot wears and
 * its colour, each one row across the picker's whole width.
 */
import { useMemo } from 'react';
import { BOT_COLORS, BOT_COLOR_NAMES, type BotAccessory } from '@appubot/protocol';
import { botAvatarLook, type BotFigure } from '@appubot/chat-core';
import { cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { accessoryLabel } from './botForm';
import { LookTile } from './LookTile';

/**
 * A bot shrinks and sinks a little in its box to make room for what it wears. Here each is drawn so that the bodies are
 * one size and stand on one line, and only what they wear differs.
 */
export function wearFits(figure: BotFigure, color: string, wears: readonly (BotAccessory | '')[], size: number): { scale: number; drop: number }[] {
  const looks = wears.map((a) => botAvatarLook(figure, color, a || null));
  const wide = looks.map((l) => l.box.x1 - l.box.x0);
  const least = Math.min(...wide);
  const at = wide.indexOf(least);
  const foot = looks[at]!.base - looks[at]!.middle;
  return looks.map((l, i) => {
    const scale = least / wide[i]!;
    return { scale, drop: ((foot - (l.base - l.middle) * scale) * size) / 100 };
  });
}

export function WearRow({ figure, color, accessories, value, size, tile, onChange }: {
  figure: BotFigure;
  color: string;
  accessories: readonly BotAccessory[];
  value: BotAccessory | '';
  size: number;
  tile: number;
  onChange: (accessory: BotAccessory | '') => void;
}) {
  const t = useT();
  const wears = useMemo<(BotAccessory | '')[]>(() => ['', ...accessories], [accessories]);
  const fits = useMemo(() => wearFits(figure, color, wears, size), [figure, color, wears, size]);
  return (
    <div role="radiogroup" aria-label={t('bots.look.wears')} className="flex w-full shrink-0 items-center justify-between">
      {wears.map((a, i) => (
        <LookTile key={a} figure={figure} color={color} accessory={a || null} size={size} tile={tile} fit={fits[i]} className="min-w-0 shrink" label={accessoryLabel(a)} selected={value === a} onClick={() => onChange(a)} />
      ))}
    </div>
  );
}

export function ColourRow({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t('bots.look.colour')} className="flex w-full shrink-0 items-center justify-between">
      {BOT_COLORS.map((c, i) => {
        const on = value.toLowerCase() === c.toLowerCase();
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={t('bots.look.colourValue', { color: BOT_COLOR_NAMES[i] ?? c })}
            onClick={() => onChange(c)}
            className="ab-press flex h-8 w-8 min-w-0 items-center justify-center rounded-full outline-none"
          >
            <span
              style={{ backgroundColor: c }}
              className={cn(
                'block size-[22px] shrink-0 rounded-full outline-[1.5px] outline-offset-[3px] transition-[outline-color] duration-150',
                on ? 'outline-[color-mix(in_srgb,var(--ab-fg)_45%,transparent)]' : 'outline-transparent',
              )}
            />
          </button>
        );
      })}
    </div>
  );
}
