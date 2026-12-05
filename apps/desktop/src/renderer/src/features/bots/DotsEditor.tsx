/**
 * The look pickers' Dots tab (protocol dots.ts): a bot built from parts. A preview to play with (drag it sideways to
 * set the eyes apart, up and down to move them, scroll to size them) and the eight acts to watch it play, then the
 * body, the expression (eyes and brows), the mouth, the face's sliders, its ink and how it acts. Every pick applies at
 * once (the sliders a moment after they stop), like the rest of the picker.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type WheelEvent } from 'react';
import {
  DEFAULT_DOT, DOT_LIMITS, DOT_MOUTHS, DOT_SHAPES, DOT_STATES,
  type BotShape, type DotBrows, type DotEyes, type DotShape, type DotInk, type DotLook, type DotMoves, type DotState,
} from '@appubot/protocol';
import { Dice } from '../../components/ui/icons';
import { DotAvatar, Icon, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { Slider } from '../settings/Slider';

/** the expressions offered: eyes with brows, the common ones first */
export const DOT_EXPRESSIONS: readonly [DotEyes, DotBrows][] = [
  ['toon', 'none'], ['toon', 'angry'], ['toon', 'skeptical'], ['toon', 'worried'], ['toon', 'straight'],
  ['pills', 'none'], ['pills', 'straight'], ['dots', 'none'], ['dots', 'angry'], ['rings', 'none'],
  ['rings', 'worried'], ['happy', 'none'], ['happy', 'straight'], ['plus', 'none'], ['dashes', 'none'],
  ['slashes', 'none'], ['squint', 'none'], ['wink', 'none'],
];
/** the built-in shape nearest each body, worn too for the apps that predate dots (phones, older computers) */
export const DOT_FALLBACK: Record<DotShape, BotShape> = {
  round: 'circle', pebble: 'egg', capsule: 'pill', drop: 'drop', flame: 'drop', triangle: 'triangle',
  square: 'squircle', briefcase: 'square', star: 'flower', heart: 'heart', cloud: 'cloud', clover: 'flower',
};
const INKS: readonly DotInk[] = ['auto', 'dark', 'light'];
const MOVES: readonly DotMoves[] = ['auto', 'lively', 'calm'];

const clamp = (v: number, [a, b]: readonly [number, number]) => Math.max(a, Math.min(b, Math.round(v)));
const pick = <T,>(l: readonly T[]): T => l[Math.floor(Math.random() * l.length)]!;

/** A dot of its own: any body and expression, a mouth one time in three, the face a little off the middle. */
export function randomDot(): DotLook {
  const [eyes, brows] = pick(DOT_EXPRESSIONS);
  return {
    ...DEFAULT_DOT,
    shape: pick(DOT_SHAPES), eyes, brows,
    mouth: Math.random() < 0.33 ? pick(DOT_MOUTHS.filter((m) => m !== 'none')) : 'none',
    size: clamp(85 + Math.random() * 35, DOT_LIMITS.size),
    gap: clamp(85 + Math.random() * 30, DOT_LIMITS.gap),
    tilt: clamp((Math.random() - 0.5) * 12, DOT_LIMITS.tilt),
  };
}

/** A small tile to pick from: rounded, a light fill under the pointer, darker once picked. */
function Tile({ on, label, onClick, children, className }: { on: boolean; label: string; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'ab-press squircle relative inline-flex shrink-0 items-center justify-center rounded-[12px] outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]',
        on ? 'bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]' : 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** A row of words to pick one of. */
function Segments<T extends string>({ items, value, label, onChange }: { items: readonly { id: T; label: string }[]; value: T; label: string; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-[10px] bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] p-0.5">
      {items.map((x) => (
        <button
          key={x.id}
          type="button"
          role="radio"
          aria-checked={value === x.id}
          onClick={() => onChange(x.id)}
          className={cn(
            'ab-press h-6 flex-1 rounded-[8px] px-2 text-note font-medium whitespace-nowrap outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]',
            value === x.id ? 'bg-surface text-fg shadow-[0_1px_2px_rgba(0,0,0,.12)]' : 'text-muted hover:text-fg',
          )}
        >
          {x.label}
        </button>
      ))}
    </div>
  );
}

const Label = ({ children }: { children: ReactNode }) => <div className="mb-1.5 text-note font-semibold text-muted">{children}</div>;

export function DotsEditor({ value, color, onChange, wide }: {
  /** the dot worn, or null for none yet (the editor starts from DEFAULT_DOT, applied at the first pick) */
  value: DotLook | null;
  color: string;
  onChange: (dot: DotLook) => void;
  /** a roomier layout (the New bot dialog) */
  wide?: boolean;
}) {
  const t = useT();
  const [draft, setDraft] = useState<DotLook>(() => value ?? DEFAULT_DOT);
  const [preview, setPreview] = useState<DotState>('idle');
  const timer = useRef(0);
  const pending = useRef<DotLook | null>(null);
  // the worn dot changed elsewhere (another device, the bot itself): show it, unless an edit is on its way
  useEffect(() => { if (value && !pending.current) setDraft(value); }, [value]);
  const flush = () => {
    clearTimeout(timer.current);
    const d = pending.current;
    pending.current = null;
    if (d) onChange(d);
  };
  useEffect(() => flush, []);
  /** apply now (a tile), or a moment after the last change (a slider, a drag) */
  const set = (patch: Partial<DotLook>, soon = false) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    pending.current = next;
    if (soon) { clearTimeout(timer.current); timer.current = window.setTimeout(flush, 280); } else flush();
  };

  // the preview: drag sideways for the spacing, up and down for the height; scroll for the size
  const drag = useRef<{ x: number; y: number; gap: number; height: number } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, gap: draft.gap, height: draft.height };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    set({ gap: clamp(d.gap + (e.clientX - d.x) * 1.2, DOT_LIMITS.gap), height: clamp(d.height + (e.clientY - d.y) * 0.6, DOT_LIMITS.height) }, true);
  };
  const onUp = () => { drag.current = null; };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => set({ size: clamp(draft.size - e.deltaY / 12, DOT_LIMITS.size) }, true);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const k: Record<string, Partial<DotLook>> = {
      ArrowLeft: { gap: clamp(draft.gap - 5, DOT_LIMITS.gap) }, ArrowRight: { gap: clamp(draft.gap + 5, DOT_LIMITS.gap) },
      ArrowUp: { height: clamp(draft.height - 2, DOT_LIMITS.height) }, ArrowDown: { height: clamp(draft.height + 2, DOT_LIMITS.height) },
      '+': { size: clamp(draft.size + 5, DOT_LIMITS.size) }, '=': { size: clamp(draft.size + 5, DOT_LIMITS.size) }, '-': { size: clamp(draft.size - 5, DOT_LIMITS.size) },
    };
    if (k[e.key]) { e.preventDefault(); set(k[e.key]!, true); }
  };

  const sliders: { key: 'scale' | 'size' | 'gap' | 'height' | 'tilt'; label: string }[] = [
    { key: 'scale', label: t('dots.scale') },
    { key: 'size', label: t('dots.size') }, { key: 'gap', label: t('dots.gap') },
    { key: 'height', label: t('dots.height') }, { key: 'tilt', label: t('dots.tilt') },
  ];
  const tile = wide ? 34 : 28;
  return (
    <div className="flex flex-col gap-3.5">
      {/* the preview to play with, and the acts to watch it play */}
      <div className="flex items-center gap-3">
        <div
          role="img"
          tabIndex={0}
          aria-label={t('dots.previewAria')}
          title={t('dots.previewHint')}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onWheel={onWheel}
          onKeyDown={onKey}
          className="squircle grid size-[92px] shrink-0 cursor-grab touch-none place-items-center rounded-[18px] bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] active:cursor-grabbing"
        >
          <DotAvatar look={draft} color={color} size={78} state={preview} seed="preview" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div role="radiogroup" aria-label={t('dots.acts')} className="grid grid-cols-4 gap-1">
            {DOT_STATES.map((s) => (
              <Tile key={s} on={preview === s} label={t(`dots.state.${s}`)} onClick={() => setPreview(s)} className="h-9 w-full">
                <DotAvatar look={draft} color={color} size={24} state={s} still={preview !== s} seed={s} />
              </Tile>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-note text-muted">{t(`dots.state.${preview}`)}</span>
            <button
              type="button"
              onClick={() => { const r = randomDot(); set({ ...r, ink: draft.ink, moves: draft.moves }); }}
              className="ab-press flex h-6 shrink-0 items-center gap-1 rounded-[8px] px-1.5 text-note font-medium text-muted outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
            >
              <Icon icon={Dice} size={13} />{t('dots.surprise')}
            </button>
          </div>
        </div>
      </div>

      <div>
        <Label>{t('dots.shape')}</Label>
        <div role="radiogroup" aria-label={t('dots.shape')} className={cn('grid gap-1', wide ? 'grid-cols-12' : 'grid-cols-6')}>
          {DOT_SHAPES.map((s) => (
            <Tile key={s} on={draft.shape === s} label={t(`dots.shape.${s}`)} onClick={() => set({ shape: s })} className="aspect-square w-full">
              <DotAvatar look={{ ...draft, shape: s }} color={color} size={tile} still />
            </Tile>
          ))}
        </div>
      </div>

      <div>
        <Label>{t('dots.expression')}</Label>
        <div role="radiogroup" aria-label={t('dots.expression')} className={cn('grid gap-1', wide ? 'grid-cols-9' : 'grid-cols-6')}>
          {DOT_EXPRESSIONS.map(([eyes, brows]) => {
            const label = brows === 'none' ? t(`dots.eyes.${eyes}`) : `${t(`dots.eyes.${eyes}`)} · ${t(`dots.brows.${brows}`)}`;
            return (
              <Tile key={eyes + brows} on={draft.eyes === eyes && draft.brows === brows} label={label} onClick={() => set({ eyes, brows })} className="aspect-square w-full">
                <DotAvatar look={{ ...draft, shape: 'round', eyes, brows, mouth: 'none', tilt: 0, height: 0 }} color={color} size={tile} still />
              </Tile>
            );
          })}
        </div>
      </div>

      <div>
        <Label>{t('dots.mouth')}</Label>
        <div role="radiogroup" aria-label={t('dots.mouth')} className="grid grid-cols-5 gap-1">
          {DOT_MOUTHS.map((m) => (
            <Tile key={m} on={draft.mouth === m} label={t(`dots.mouth.${m}`)} onClick={() => set({ mouth: m })} className="h-11 w-full">
              <DotAvatar look={{ ...draft, mouth: m, tilt: 0 }} color={color} size={tile} still />
            </Tile>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
        {sliders.map(({ key, label }) => (
          <div key={key} className="flex min-w-0 flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2 text-note">
              <span className="truncate font-semibold text-muted">{label}</span>
              <span className="text-muted tabular-nums">{key === 'tilt' ? `${draft.tilt}°` : key === 'height' ? draft.height : `${draft[key] ?? 100}%`}</span>
            </div>
            <Slider value={draft[key] ?? 100} min={DOT_LIMITS[key][0]} max={DOT_LIMITS[key][1]} step={1} label={label} onChange={(v) => set({ [key]: v }, true)} className="w-full" />
          </div>
        ))}
      </div>

      <div>
        <Label>{t('dots.ink')}</Label>
        <Segments<DotInk> label={t('dots.ink')} value={draft.ink} onChange={(ink) => set({ ink })} items={INKS.map((id) => ({ id, label: t(`dots.ink.${id}`) }))} />
      </div>

      <div>
        <Label>{t('dots.moves')}</Label>
        <Segments<DotMoves> label={t('dots.moves')} value={draft.moves} onChange={(moves) => set({ moves })} items={MOVES.map((id) => ({ id, label: t(`dots.moves.${id}`) }))} />
        <p className="mt-1.5 text-note leading-snug text-muted">{t(`dots.moves.hint.${draft.moves}`)}</p>
      </div>
    </div>
  );
}
