import { useEffect, useRef, useState } from 'react';
import type { Bot } from '@appubot/protocol';
import { BotAvatar } from '../ui/BotAvatar';
import { cn } from '../ui';
import { native } from '../../lib/native';
import { shortcut } from '../../lib/platform';
import { quitHintLine } from '../../lib/quit';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';

/** how many working bots' pictures the hint shows */
const FACES = 3;

/**
 * ⌘Q while a bot is working (macOS; main's quitHold.ts): a pill over the dimmed, blurred window with up to three working
 * bots and how to quit. It stays while ⌘Q is held and fades out once main says so.
 */
export function QuitHint() {
  const t = useT();
  const [hint, setHint] = useState<{ botIds: string[]; working: number } | null>(null);
  useEffect(() => native().onQuitHint(setHint), []);
  // keeps its content while it fades out
  const last = useRef(hint);
  if (hint) last.current = hint;
  const bots = useStore((s) => s.bots);
  const shown = last.current;
  const working = (shown?.botIds ?? []).map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  return (
    <div
      aria-hidden={!hint}
      className={cn(
        'fixed inset-0 z-[90] grid place-items-center bg-black/25 backdrop-blur-[8px] transition-opacity duration-[120ms] ease-out',
        hint ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      {shown ? (
        <div role="status" className="glass-popover flex items-center gap-4 rounded-full py-3 ps-3 pe-8">
          {working.length ? (
            <div className="flex shrink-0">
              {working.slice(0, FACES).map((b, i) => <BotAvatar key={b.id} bot={b} size={40} still className={cn(i > 0 && '-ms-2')} />)}
            </div>
          ) : null}
          <div className="min-w-0">
            {working.length ? <div className="truncate text-copy font-medium text-fg">{quitHintLine(working.map((b) => b.name))}</div> : null}
            <div className="text-note text-muted">{t('app.quitHint.hold', { keys: shortcut('Q') })}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
