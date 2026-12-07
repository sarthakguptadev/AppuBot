/**
 * The bot avatar's body motion as CSS, from chat-core's state machine (botMotion.ts): the collapse into the three dots
 * and the growing back (BOT_MORPH, BOT_DOTS, BOT_DOT_LOOP), the body's loops (BOT_LOOPS: the attention hop), each bot at
 * its own tempo (--ab-tempo) and from its own point (--ab-seed), and the happy cheer (BOT_CHEER). The face (the head's
 * turn, where the eyes look, blinks, the happy eyes) is not CSS: BotAvatar.tsx moves it with chat-core's springs
 * (botRig.ts). botAvatar.css holds the rest (layers' origins, the press, still and reduced motion). Used by the app's
 * BotAvatar.tsx (injected once into the document) and by the agent cursor's overlay page in the main process (as text),
 * so both bots move alike. Pure TS on purpose: tsconfig.node.json includes it.
 */
import {
  BOT_ACTS, BOT_CHEER, BOT_DOT_LOOP, BOT_DOTS, BOT_EASE_CSS, BOT_LOOPS, BOT_MIDDLE, BOT_MORPH, BOT_MOTION as M, BOT_POSES, BOT_SHAPE_MOTION, BOT_WORK_LOOPS,
  type BotAct, type BotMood, type BotTrack, type BotWork, type MotionEase, type MotionValue,
} from '@appubot/chat-core';

/** The custom properties botAvatar.css and the overlay page use (the overlay puts them on :root). */
export const BOT_MOTION_VARS: Readonly<Record<`--ab-${string}`, string | number>> = {
  '--ab-sweep': `${M.sweep}ms`, '--ab-boing': `${M.boing}ms`,
};

/**
 * Each bot's own variety, from its seed (chat-core motionSeed, 0..1): its tempo (--ab-tempo, 0.88..1.12) on top of
 * where in each loop it starts (--ab-seed). So a row of bots never moves in step.
 */
export function botVariety(seed: number): Record<'--ab-seed' | '--ab-tempo', number> {
  const s = Math.min(1, Math.max(0, seed));
  return { '--ab-seed': s, '--ab-tempo': +(0.88 + 0.24 * ((s * 7.31) % 1)).toFixed(3) };
}

/** CSS curves matching chat-core's motionEase. */
const EASE: Record<MotionEase, string> = {
  inOut: 'cubic-bezier(.37,0,.63,1)', in: 'cubic-bezier(.32,0,.67,0)', out: 'cubic-bezier(.33,1,.68,1)', linear: 'linear',
};

const n = (v: number) => String(+v.toFixed(3));
const pair = (v: MotionValue): readonly [number, number] => (typeof v === 'number' ? [v, v] : v);
const one = (v: MotionValue): number => (typeof v === 'number' ? v : v[0]);
const ms = (v: number) => n(v) + 'ms';

function decl(t: BotTrack, v: MotionValue): string {
  switch (t.prop) {
    case 'translate': { const [x, y] = pair(v); return 'translate:' + n(x) + 'px ' + n(y) + 'px'; }
    case 'scale': { const [x, y] = pair(v); return 'scale:' + n(x) + ' ' + n(y); }
    case 'rotate': return 'rotate:' + n(one(v)) + 'deg';
    case 'opacity': return 'opacity:' + n(one(v));
  }
}

function keyframes(name: string, t: BotTrack): string {
  const body = t.keys.map(([at, v, e]) => n((at / t.ms) * 100) + '%{' + decl(t, v) + ';animation-timing-function:' + EASE[e ?? t.ease ?? 'inOut'] + '}');
  return '@keyframes ' + name + '{' + body.join('') + '}';
}

/** Loops run at the avatar's tempo from its own point in each (--ab-seed × the track's length); one-shots run once. */
const run = (name: string, t: BotTrack, loop: boolean) => {
  if (!loop) return name + ' ' + t.ms + 'ms linear both';
  return name + ' calc(' + t.ms + 'ms * var(--ab-tempo,1)) linear calc(var(--ab-seed,0) * -' + t.ms + 'ms) infinite';
};

const SETTLE = ms(4 * M.settle) + ' ' + BOT_EASE_CSS;
const DOTS = (Object.keys(BOT_POSES) as BotMood[]).filter((m) => BOT_POSES[m].form === 'dots');

/**
 * Thinking: the body shrinks into the middle dot and gives way to a plain dot, the side dots grow in, then they light
 * up left to right. Growing back (data-grow, set for the handoff by BotAvatar.tsx): the side dots go, the dot grows
 * into the body and gives way to it. In small places (data-compact) the bot stays itself (its face ponders: botRig.ts).
 */
function morph(frames: string[]): string[] {
  const at = '.ab-bot:not([data-compact]):is(' + DOTS.map((m) => "[data-mood='" + m + "']").join(',') + ')';
  const [sideAt, sideFor] = BOT_MORPH.sides;
  const [backAt, backFor] = BOT_MORPH.fadeBack;
  const lit = BOT_MORPH.lit;
  // the plain dot: shown from the collapse until the dots light up, and while the body grows back out of it
  frames.push('@keyframes ab-bot-core-in{0%{opacity:0}' + n((BOT_MORPH.collapse / lit) * 100) + '%{opacity:0;animation-timing-function:linear}' + n(((BOT_MORPH.collapse + BOT_MORPH.fade) / lit) * 100) + '%{opacity:1}99.9%{opacity:1}100%{opacity:0}}');
  frames.push('@keyframes ab-bot-core-out{0%{opacity:1}' + n((backAt / (backAt + backFor)) * 100) + '%{opacity:1;animation-timing-function:linear}100%{opacity:0}}');
  const rules = [
    '.ab-bot .ab-bot-morph{scale:1;transition:scale ' + SETTLE + '}',
    '.ab-bot .ab-bot-shape{opacity:1;transition:opacity ' + ms(backFor) + ' linear ' + ms(backAt) + '}',
    '.ab-bot .ab-bot-core{opacity:0}',
    '.ab-bot .ab-bot-dots,.ab-bot .ab-bot-mid{opacity:0;transition:opacity 0s}',
    '.ab-bot .ab-bot-side{scale:0;transition:scale ' + ms(BOT_MORPH.sidesBack) + ' ' + BOT_EASE_CSS + '}',
    '.ab-bot .ab-bot-dot{opacity:' + BOT_DOTS.dim + '}',
    at + ' .ab-bot-morph{scale:' + BOT_DOTS.scale + ';transition:scale ' + SETTLE + ' ' + ms(BOT_MORPH.collapse) + '}',
    at + ' .ab-bot-shape{opacity:0;transition:opacity ' + ms(BOT_MORPH.fade) + ' linear ' + ms(BOT_MORPH.collapse) + '}',
    at + ' .ab-bot-core{animation:ab-bot-core-in ' + ms(lit) + ' linear both}',
    at + ' .ab-bot-dots{opacity:1;transition:opacity 0s ' + ms(sideAt) + '}',
    at + ' .ab-bot-mid{opacity:1;transition:opacity 0s ' + ms(lit) + '}',
    at + ' .ab-bot-side{scale:1;transition:scale ' + ms(sideFor) + ' ' + BOT_EASE_CSS + ' ' + ms(sideAt) + '}',
    '.ab-bot:not([data-compact])[data-grow] .ab-bot-core{animation:ab-bot-core-out ' + ms(backAt + backFor) + ' linear both}',
  ];
  // in the dots, each dot lights up in turn once they're all there (left first)
  BOT_DOT_LOOP.tracks.forEach((t, i) => frames.push(keyframes('ab-bot-k-dot-' + i, t)));
  BOT_DOT_LOOP.offsets.forEach((offset, d) => {
    const list = BOT_DOT_LOOP.tracks.map((t, i) => 'ab-bot-k-dot-' + i + ' ' + t.ms + 'ms linear ' + ms(lit - offset) + ' infinite');
    rules.push(at + ' .ab-bot-dot-' + d + '{animation:' + list.join(',') + '}');
  });
  return rules;
}

/** Each track of a set on its own layer: one animation list per layer. */
function layers(at: string, prefix: string, tracks: readonly BotTrack[], loop: boolean, frames: string[]): string[] {
  const byLayer = new Map<string, string[]>();
  for (const t of tracks) {
    const name = prefix + '-' + t.layer + '-' + t.prop;
    frames.push(keyframes(name, t));
    byLayer.set(t.layer, [...(byLayer.get(t.layer) ?? []), run(name, t, loop)]);
  }
  return [...byLayer].map(([layer, list]) => at + ' .ab-bot-' + layer + '{animation:' + list.join(',') + '}');
}

function build(): string {
  const frames: string[] = [];
  const rules: string[] = [...morph(frames)];
  for (const [mood, all] of Object.entries(BOT_LOOPS) as [BotMood, readonly BotTrack[]][]) {
    rules.push(...layers(".ab-bot[data-mood='" + mood + "']", 'ab-bot-k-' + mood, all, true, frames));
  }
  rules.push(...layers('.ab-bot[data-cheer]', 'ab-bot-k-cheer', BOT_CHEER, false, frames));
  // a tool step's own loop by what it is about (data-work)
  for (const [work, all] of Object.entries(BOT_WORK_LOOPS) as [BotWork, readonly BotTrack[]][]) {
    rules.push(...layers(".ab-bot[data-mood='tool'][data-work='" + work + "']", 'ab-bot-k-work-' + work, all, true, frames));
  }
  // one-shot acts (data-act), on the tilt layer: over the mood's loop and the cheer
  for (const [act, def] of Object.entries(BOT_ACTS) as [BotAct, (typeof BOT_ACTS)[BotAct]][]) {
    rules.push(...layers(".ab-bot[data-act='" + act + "']", 'ab-bot-k-act-' + act, def.tracks, false, frames));
  }
  // each body's own motion (data-shape): the whole body round its pivot, and its parts round theirs
  for (const [shape, m] of Object.entries(BOT_SHAPE_MOTION)) {
    if (!m) continue;
    const at = ".ab-bot[data-shape='" + shape + "']:not([data-still])";
    const [ox, oy] = m.origin ?? [50, BOT_MIDDLE[shape as keyof typeof BOT_MIDDLE] ?? 50];
    if (m.turn) {
      rules.push(at + ' .ab-bot-turn{transform-origin:' + n(ox) + 'px ' + n(oy) + 'px}');
      rules.push(...layers(at, 'ab-bot-k-shape-' + shape, m.turn, true, frames));
    }
    m.parts?.forEach((tracks, i) => {
      const list = tracks.map((t) => {
        const name = 'ab-bot-k-part-' + shape + '-' + i + '-' + t.prop;
        frames.push(keyframes(name, t));
        return run(name, t, true);
      });
      rules.push(at + ' .ab-bot-part-' + i + '{animation:' + list.join(',') + '}');
    });
  }
  return [...frames, ...rules].join('\n');
}

/** Keyframes and rules for the body's motion; .ab-bot[data-still] and reduced motion (botAvatar.css) override them. */
export const BOT_MOTION_CSS = build();
