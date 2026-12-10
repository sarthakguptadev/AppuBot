/**
 * Every bot shape and every motion on one page, for working on the avatars: `?view=avatars` in a dev or mock build only
 * (main.tsx leaves it out of the app's own build). `&theme=dark` for the dark theme, `&moods=0` for the shapes alone.
 * Click an avatar for its reaction.
 */
import { useEffect, useState } from 'react';
import { BOT_COLORS, BotShape } from '@appubot/protocol';
import { BOT_ACT_NAMES, BOT_WORKS, type BotAct, type BotMood, type BotWork } from '@appubot/chat-core';
import { BotAvatar, Button, cn } from '../components/ui';
import { dozeBots } from '../components/ui/BotAvatar';
import { playBotAct } from '../lib/botActs';

const SHAPES = BotShape.options;
const color = (i: number) => BOT_COLORS[i % BOT_COLORS.length]!;
const MOODS: readonly { label: string; mood: BotMood; work?: BotWork }[] = [
  { label: 'rest', mood: 'rest' },
  { label: 'listening', mood: 'listening' },
  { label: 'thinking', mood: 'thinking' },
  ...BOT_WORKS.map((w) => ({ label: w, mood: 'tool' as const, work: w })),
  { label: 'typing', mood: 'typing' },
  { label: 'happy', mood: 'happy' },
  { label: 'needs you', mood: 'needs-you' },
];
const SIZES = [24, 40, 72] as const;

export default function AvatarGallery() {
  const [size, setSize] = useState<(typeof SIZES)[number]>(72);
  const [dark, setDark] = useState(() => new URLSearchParams(location.search).get('theme') === 'dark');
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); }, [dark]);
  const moods = new URLSearchParams(location.search).get('moods') !== '0';
  const play = (act: BotAct) => { for (const s of SHAPES) playBotAct('gallery-' + s, act); };
  return (
    <div className="h-screen overflow-y-auto bg-bg text-fg">
      <div className="mx-auto flex max-w-[1100px] flex-col gap-8 px-8 py-8">
        <div className="flex flex-wrap items-center gap-2">
          {SIZES.map((s) => <Button key={s} size="sm" variant={s === size ? 'primary' : 'secondary'} onClick={() => setSize(s)}>{s}</Button>)}
          <Button size="sm" variant="secondary" onClick={() => setDark((d) => !d)}>{dark ? 'Light' : 'Dark'}</Button>
          <span className="w-4" />
          {BOT_ACT_NAMES.map((a) => <Button key={a} size="sm" variant="secondary" data-act-button={a} onClick={() => play(a)}>{a}</Button>)}
          <Button size="sm" variant="secondary" data-act-button="doze" onClick={() => setTimeout(dozeBots, 300)}>doze</Button>
        </div>
        <section className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3">
          {SHAPES.map((s, i) => (
            <div key={s} className="flex flex-col items-center gap-2 rounded-2xl bg-surface-2 px-3 py-4" data-shape={s}>
              <div className="flex h-[80px] items-center justify-center"><BotAvatar bot={{ id: 'gallery-' + s, shape: s, color: color(i) }} size={size} /></div>
              <span className="text-note text-muted">{s}</span>
            </div>
          ))}
        </section>
        {moods ? <section className="flex flex-col gap-3">
          {(['cat', 'robot', 'star', 'circle'] as const).map((s, r) => (
            <div key={s} className="grid grid-cols-[repeat(10,minmax(0,1fr))] gap-3">
              {MOODS.map((m) => (
                <div key={m.label} className={cn('flex flex-col items-center gap-2 rounded-2xl bg-surface-2 px-2 py-4')} data-mood-cell={m.label}>
                  <div className="flex h-[80px] items-center justify-center"><BotAvatar shape={s} color={color(r * 5 + 3)} size={size} mood={m.mood} work={m.work} cheer={false} /></div>
                  <span className="text-note text-muted">{m.label}</span>
                </div>
              ))}
            </div>
          ))}
        </section> : null}
      </div>
    </div>
  );
}
