// A sponsored card under the chat's newest reply, in the web app, where the server that serves the page has it set up
// (its `<meta name="appubot-sponsored">`; without it nothing here runs). The card and the ad network's script run in a
// frame of no origin: they can't reach the app, and get one thing from it, the person's own last message
// (sponsored.ts). The frame says how tall its card is; until then, and for good when no ad comes, it takes no room.
import { useEffect, useRef, useState } from 'react';
import type { Bot, Thread } from '@appubot/protocol';
import { IS_WEB } from '../../lib/platform';
import { useStore } from '../../lib/store';
import { useIsDark } from '../../lib/theme';
import { useT } from '../../lib/i18n';
import { sponsoredAsk } from './sponsored';

/** the frame's own room round the card, for its shadow (the server's document) */
const EDGE = 2;
/** the card is never drawn taller than this, whatever the frame says */
const MAX_H = 420;
/** what is kept of the jar: a few short entries */
const JAR_ENTRIES = 5;
const JAR_CHARS = 1000;

const frameSrc = (): string | null => {
  const at = IS_WEB && typeof document !== 'undefined' ? document.querySelector?.<HTMLMetaElement>('meta[name="appubot-sponsored"]')?.content : undefined;
  return at && /^\/v1\/[\w/-]+(\?v=[\w-]+)?$/.test(at) ? `/app${at}` : null;
};
const SRC = frameSrc();

/** replies a card was asked for: once each, also when their chat is opened again */
const asked = new Set<string>();
/** a chat's name to the ad network: random, and gone with the tab */
const conversations = new Map<string, string>();
const conversationOf = (threadId: string): string => {
  let id = conversations.get(threadId);
  if (!id) conversations.set(threadId, id = crypto.randomUUID());
  return id;
};
/** what the network's script would keep in a cookie, kept here for the next card and never on disk */
let jar: [string, string][] = [];

/** the reply that gets a card now, with what is asked for it: only one that finished while its chat was open */
export function useSponsored(thread: Thread | undefined, bot: Bot | undefined): { id: string; question: string } | null {
  const conv = useStore((s) => (SRC && thread ? s.convo[thread.id] : undefined));
  const bots = useStore((s) => s.bots);
  const before = useRef<{ threadId: string; last: string | undefined } | null>(null);
  if (!SRC || !thread || !bot || !conv?.loaded) return null;
  if (before.current?.threadId !== thread.id) {
    const last = conv.ids[conv.ids.length - 1];
    before.current = { threadId: thread.id, last: last && conv.byId[last]?.status !== 'streaming' ? last : undefined };
  }
  const ask = sponsoredAsk({ thread, bot, ids: conv.ids, byId: conv.byId, botNames: bots.map((b) => b.name) });
  return ask && ask.id !== before.current.last ? ask : null;
}

const RGB = /^(rgb|color|oklch|oklab|lab|lch|#)/;
/** the card's colours: the ones on the chat it sits in */
function lookOf(el: HTMLElement, dark: boolean) {
  const probe = document.createElement('i');
  el.appendChild(probe);
  const read = (name: string, or: string) => { probe.style.color = ''; probe.style.color = `var(${name})`; const v = getComputedStyle(probe).color; return RGB.test(v) ? v : or; };
  const look = {
    dark,
    font: getComputedStyle(document.documentElement).getPropertyValue('--font-chat').trim() || 'system-ui, sans-serif',
    card: read('--ab-surface', dark ? '#1f1f1f' : '#ffffff'),
    line: read('--ab-border', dark ? '#393939' : '#e1e1e1'),
    ink: read('--ab-fg', dark ? '#fcfcfc' : '#1c1c1c'),
    'ink-2': read('--ab-muted', dark ? '#a8a8a8' : '#6b7280'),
    // its button's fill: the words on it are white in both
    accent: dark ? '#3d3d3d' : '#0d0d0d',
  };
  probe.remove();
  return look;
}

export function SponsoredCard({ id, question, threadId, gap, onRoom }: {
  id: string; question: string; threadId: string;
  /** the room over the card, once there is one */
  gap: number;
  /** the card is about to take room under the reply */
  onRoom?: () => void;
}) {
  const t = useT();
  const dark = useIsDark();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  const [again] = useState(() => asked.has(id));
  const now = useRef({ dark, onRoom });
  now.current = { dark, onRoom };
  useEffect(() => {
    if (again) return;
    const onMessage = (e: MessageEvent) => {
      const el = frame.current;
      if (!el || e.source !== el.contentWindow) return;
      const d = e.data as { appubotSponsored?: 1; ready?: boolean; height?: number; jar?: [string, string][] } | null;
      if (d?.appubotSponsored !== 1) return;
      if (d.ready && !asked.has(id)) {
        asked.add(id);
        // '*': a frame of no origin has none to name; the page's policy lets it hold this one document
        el.contentWindow!.postMessage({ question, conversation: conversationOf(threadId), look: lookOf(el.parentElement!, now.current.dark), jar }, '*');
      }
      if (Array.isArray(d.jar)) jar = d.jar.slice(0, JAR_ENTRIES).filter((x) => Array.isArray(x) && x.length === 2 && x.every((v) => typeof v === 'string' && v.length <= JAR_CHARS));
      if (typeof d.height === 'number' && d.height >= 0) {
        now.current.onRoom?.();
        setHeight(Math.min(MAX_H, Math.ceil(d.height)));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [id, threadId, question, again]);
  // the theme changed with the card up
  useEffect(() => {
    const el = frame.current;
    if (!el || !height) return;
    // the page takes its colours a moment after (useThemeSync)
    const frameId = requestAnimationFrame(() => { if (el.parentElement) el.contentWindow?.postMessage({ look: lookOf(el.parentElement, dark) }, '*'); });
    return () => cancelAnimationFrame(frameId);
  }, [dark]); // eslint-disable-line react-hooks/exhaustive-deps
  if (again || !SRC) return null;
  return (
    <div data-sponsored className="relative max-w-[600px]" style={{ height, marginTop: height ? gap : 0 }}>
      <iframe
        ref={frame}
        src={SRC}
        aria-label={t('chat.sponsored')}
        aria-hidden={!height}
        tabIndex={height ? undefined : -1}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        scrolling="no"
        className="block border-0 bg-transparent outline-none"
        // out of the way until it has a card, at the width the card will have
        style={{ position: 'absolute', top: -EDGE, insetInlineStart: -EDGE, width: `calc(100% + ${EDGE * 2}px)`, height: Math.max(1, height), colorScheme: dark ? 'dark' : 'light', ...(height ? {} : { opacity: 0, pointerEvents: 'none' }) }}
      />
    </div>
  );
}
