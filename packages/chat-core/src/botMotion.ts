/**
 * How bot avatars move, for every place one is drawn: one state machine (the moods, botShown, botHandoff), the pose
 * each mood holds (BOT_POSES), and the body's keyframe tracks in ms over the avatar's 100×100 box (the hops, the cheer,
 * the dots). The face's motion (the head's turn and nod, where the eyes look, blinks, the happy eyes) is springs, in
 * botRig.ts. The desktop turns the tracks into CSS (components/ui/botAvatarMotion.ts, also used by the agent cursor's
 * overlay); the phone samples them on the UI thread. Change the motion here, never in one app.
 *
 * Every timing below in ms, every distance in viewBox units. It is calm: the silhouette never rolls, wobbles or
 * deforms; only the face moves over it (botRig.ts), and the body only hops and squashes.
 * What it does:
 *   rest       upright and facing you, breathing (BOT_BREATH); now and then it blinks or glances to one side
 *              (BOT_GLANCE_BEATS, BOT_MOMENTS), in a quiet while yawns or stretches, and after a long one dozes (BOT_IDLE).
 *   look       the pointer near a resting avatar: the head turns a little toward it (up to 20° at the side, nodding
 *              up to 8°) and the eyes follow it within the visor (botGaze).
 *   listening  you sent something and the turn has started: facing you, eyes a little bigger, looking up at you.
 *   thinking   the avatar shrinks into the middle of three dots, which then light up left to right (a typing indicator
 *              made of the bot). `working` (busy, step unknown) shows the same. In small places (`compact`: a sidebar
 *              row, the chat header, a pinned tile) it never collapses: it stays itself and ponders, looking up to one
 *              side, then the other (BOT_BEATS.ponder).
 *   tool       a tool is running: it looks down to one side as if reading, reads along to the other side, looks back
 *              up at you (BOT_BEATS.tool); each kind of step moves its own way (BOT_WORK_MOTION).
 *   typing     the reply is coming in: turned 14° toward the text, eyes a little bigger.
 *   happy      the reply is done: happy eyes (^ ^) and one soft hop; the happy face stays for BOT_MOTION.happy ms.
 *   needs-you  looks up at you and gives a small hop every few seconds.
 *
 * Body layers, outside in (each a transform layer of its own, so tracks on different layers or properties compose):
 *   joy    the one-shot happy hop                                                     translate, scale
 *   act    a one-shot act (BOT_ACTS)                                                  translate, scale, opacity
 *   body   a mood's loop (the attention hop)                                         translate, scale
 *   tilt   the pose's lean (none: the silhouette stays upright)                       rotate
 *   dot    each of the three dots, while thinking                                    translate, scale, opacity
 *   part   a body's moving part (BOT_PART_LOOPS), round its own pivot                  rotate, scale
 * Joy, act, body and tilt scale round the avatar's middle, so it stays centred in its place whatever it does.
 * Squash and stretch keep the volume: `squash(k)` is (1/(1-k), 1-k).
 */
import type { BotShape, Part } from '@appubot/protocol';
import type { BotBeats } from './botRig';
import { BOT_SHAPES } from './botShapes';
import { bridgeTool, toolIconKey } from './toolText';

/**
 * What an avatar is doing (above). `working` is busy with the step unknown (a presence badge alone): it shows as
 * `thinking`. `happy` is what `rest` shows for a while after work ends (botShown); asking for it shows it at once.
 */
export type BotMood = 'rest' | 'happy' | 'listening' | 'thinking' | 'tool' | 'typing' | 'working' | 'needs-you';

/** The moods of a turn at work. */
export const BOT_WORK_MOODS: readonly BotMood[] = ['listening', 'thinking', 'tool', 'typing', 'working'];

export type MotionEase = 'inOut' | 'in' | 'out' | 'linear';
export type BotLayer = 'joy' | 'act' | 'body' | 'tilt' | 'dot' | 'part';
export type MotionValue = number | readonly [number, number];
/** [ms into the track, value, easing of the segment that starts here (default: the track's, else inOut)] */
export type MotionKey = readonly [number, MotionValue, MotionEase?];

/** One property of one layer over `ms`. Values: `translate` [x, y] in viewBox units, `scale` [sx, sy], `rotate` degrees, `opacity`. */
export interface BotTrack {
  layer: BotLayer;
  prop: 'translate' | 'scale' | 'rotate' | 'opacity';
  ms: number;
  ease?: MotionEase;
  keys: readonly MotionKey[];
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** Volume-preserving squash (k > 0: wider and shorter) or stretch (k < 0), as [sx, sy]. */
export function squash(k: number): readonly [number, number] {
  return [r3(1 / (1 - k)), r3(1 - k)];
}
const sq = squash;
const ONE = [1, 1] as const;
const O = [0, 0] as const;
const up = (y: number) => [0, -y] as const;

/**
 * How far the eyes can look from the visor's middle, in viewBox units: sideways, up and down, kept small enough that
 * the tall eyes stay inside the visor.
 */
export const BOT_GAZE = { x: 5, up: 2.6, down: 2.2 } as const;

/** A pose: what the avatar eases to in a mood. */
export interface BotPose {
  /** the head's turn, degrees (positive: to the right as you look at it; botRig) */
  turn: number;
  /** the head's nod, degrees (positive: up; botRig) */
  pitch: number;
  /** where the eyes look, viewBox units from the visor's middle */
  gaze: readonly [number, number];
  /** each eye's scale */
  eye: readonly [number, number];
  /** the eyes' shape: our pill, or the happy ^ (happy) */
  face: 'open' | 'happy';
  /** the bot, or the three dots it collapses into */
  form: 'bot' | 'dots';
}

const pose = (p: Partial<BotPose>): BotPose => ({ turn: 0, pitch: 0, gaze: O, eye: ONE, face: 'open', form: 'bot', ...p });

/** Every mood's pose (the face's springs ease to it: botRig.ts). */
export const BOT_POSES: Readonly<Record<BotMood, BotPose>> = {
  // upright, facing you, eyes in the middle
  rest: pose({}),
  // eyes a little bigger, looking up at you
  listening: pose({ gaze: [0, -1.2], eye: [1.06, 1.06] }),
  // facing you as it shrinks into the dots (in small places it stays itself and ponders: BOT_COMPACT_LOOPS)
  thinking: pose({ form: 'dots' }),
  working: pose({ form: 'dots' }),
  // facing you: its beats (botRig BOT_BEATS.tool) turn its head
  tool: pose({}),
  // turned a little toward the text, eyes a little bigger
  typing: pose({ turn: 14, gaze: [1.2, -0.4], eye: [1.05, 1.05] }),
  happy: pose({ face: 'happy' }),
  // looking up at you
  'needs-you': pose({ gaze: [0, -1.6], eye: [1.06, 1.06] }),
};

/* thinking: the dots light up left to right, each for a third of DOTS ms */
const DOTS = 1380;
const LIT = DOTS / 3;

/**
 * The three dots (thinking), in viewBox units: each `r` round, `gap` apart, on the visor's line; the middle one is
 * the body itself shrunk to `scale`. A dot not lit is `dim` opaque.
 */
export const BOT_DOTS = { r: 9.8, gap: 31.4, scale: 0.223, dim: 0.55, ms: DOTS } as const;

/**
 * The collapse into the dots and the growing back, ms from the change of mood.
 * Collapsing: the eyes turn and thin (the thinking pose), the body shrinks into the middle dot from
 * `collapse` ms (eased with BOT_MOTION.settle) and gives way to a plain dot over `fade` ms, the side dots grow in
 * (`sides`: from, for), the dots start lighting up at `lit`. Growing back: the side dots go (`sidesBack` ms), the
 * dot grows back into the body and gives way to it, face and all (`fadeBack`: from, for).
 */
export const BOT_MORPH = {
  collapse: 200,
  fade: 90,
  sides: [270, 70],
  lit: 620,
  sidesBack: 100,
  fadeBack: [70, 100],
} as const;

/** One dot's loop: dim, then lit for its last third (swelling to 1.21 and rising), dim again. */
const DOT: BotTrack[] = [
  { layer: 'dot', prop: 'opacity', ms: DOTS, ease: 'linear', keys: [[0, BOT_DOTS.dim], [DOTS - LIT, BOT_DOTS.dim], [DOTS - LIT + 20, 1], [DOTS - 20, 1], [DOTS, BOT_DOTS.dim]] },
  {
    layer: 'dot', prop: 'scale', ms: DOTS, keys: [
      [0, ONE], [DOTS - LIT, ONE], [DOTS - LIT + 20, [1.07, 1.07]], [DOTS - LIT + 190, [1.21, 1.21]], [DOTS - LIT + 320, [1.21, 1.21]], [DOTS - 20, [1.07, 1.07]], [DOTS, ONE],
    ],
  },
  { layer: 'dot', prop: 'translate', ms: DOTS, keys: [[0, O], [DOTS - LIT, O], [DOTS - LIT + 190, up(2.1)], [DOTS - LIT + 320, up(2.1)], [DOTS, O]] },
];
/** The dots' tracks, and how far into them each dot starts (left lit first, then the middle, then the right). */
export const BOT_DOT_LOOP = { tracks: DOT, offsets: [LIT * 2, LIT, 0] as const };

/** Every mood's body loops. Two tracks never share a layer and property within one mood (CSS runs one animation per
 *  property). They start at a per-avatar point (`motionSeed` × ms). */
export const BOT_LOOPS: Readonly<Partial<Record<BotMood, readonly BotTrack[]>>> = {
  'needs-you': [
    // a small hop for attention: a soft crouch, up 3.5 units, a soft landing, then a pause
    { layer: 'body', prop: 'translate', ms: 2600, keys: [[0, O], [160, O, 'out'], [400, up(3.5), 'in'], [620, O], [2600, O]] },
    { layer: 'body', prop: 'scale', ms: 2600, keys: [[0, ONE], [160, sq(0.05), 'out'], [300, sq(-0.04)], [620, sq(0.04), 'out'], [800, ONE], [2600, ONE]] },
  ],
};

/* the happy hop: HOP ms after the reply is done (once it has grown back out of the dots) */
const HOP = 260;
const CHEER = 1200;
const h = (ms: number) => HOP + ms;

/**
 * The happy hop, once, when work ends (or `cheerKey` changes): a soft crouch, up 4 units, a soft landing, settled in
 * under a second. No roll and no wobble.
 */
export const BOT_CHEER: readonly BotTrack[] = [
  {
    layer: 'joy', prop: 'scale', ms: CHEER, keys: [
      [0, ONE], [h(0), ONE], [h(130), sq(0.06), 'out'], [h(280), sq(-0.05)], [h(470), ONE, 'in'], [h(560), sq(0.04), 'out'], [h(760), ONE], [CHEER, ONE],
    ],
  },
  { layer: 'joy', prop: 'translate', ms: CHEER, keys: [[0, O], [h(130), O, 'out'], [h(330), up(4), 'in'], [h(530), O], [CHEER, O]] },
];

/* ---------------------------------------------------------------- livelier (2026-12-10) */

/**
 * At rest it breathes: a slow, slight stretch taller and back (the body layer, round the middle). One track on purpose:
 * a second (a rise with it) tripled what a screen of resting bots costs the page. Only while it is on screen (the apps'
 * business), so bots scrolled away cost nothing.
 */
export const BOT_BREATH: readonly BotTrack[] = [
  { layer: 'body', prop: 'scale', ms: 4200, keys: [[0, ONE], [1900, sq(-0.018)], [4200, ONE]] },
];

/** Dozing (a long quiet, BOT_IDLE.doze): slower, deeper breaths, settling wider on each one out. */
export const BOT_DOZE: readonly BotTrack[] = [
  { layer: 'body', prop: 'scale', ms: 5600, keys: [[0, sq(0.03)], [2600, sq(-0.012)], [5600, sq(0.03)]] },
];

/** What a tool step is about, for the avatar's motion while it runs (botWorkKind). */
export type BotWork = 'read' | 'write' | 'browse' | 'run';
export const BOT_WORKS: readonly BotWork[] = ['read', 'write', 'browse', 'run'];

/**
 * What the newest tool call of a live turn is about: `write` for an edit, `run` for a command, `browse` for the web, a
 * browser or the screen, `read` for reading, searching and anything else. Undefined with no call at all.
 */
export function botWorkKind(parts: readonly Part[] | undefined): BotWork | undefined {
  for (let i = (parts?.length ?? 0) - 1; i >= 0; i--) {
    const p = parts![i]!;
    if (p.type !== 'tool_call') continue;
    const bridge = bridgeTool(p.title);
    if (bridge && (bridge.startsWith('browser_') || bridge.startsWith('computer_') || bridge === 'web_search')) return 'browse';
    switch (toolIconKey(p)) {
      case 'edit': return 'write';
      case 'command': return 'run';
      case 'fetch': case 'computer': return 'browse';
      default: return /\bweb ?search\b|\bbrows/i.test(p.title) ? 'browse' : 'read';
    }
  }
  return undefined;
}

/**
 * Each kind of step's motion while a tool runs. `body`: its loop on the body layer; `face`: its looks over the loop
 * (botRig.ts, in place of BOT_BEATS.tool); `eye`: the eyes' scale meanwhile.
 *   read    looks down to one side, reads along to the other, back up at you (BOT_BEATS.tool), nodding a little per line
 *   write   looks down at its work, eyes stepping along, with quick little taps
 *   browse  looks round, up to one side and the other, eyes wide, swaying a little as it looks
 *   run     eyes narrowed in focus, ahead, jogging on the spot
 */
export const BOT_WORK_MOTION: Readonly<Record<BotWork, { body: readonly BotTrack[]; face?: BotBeats; eye?: readonly [number, number] }>> = {
  read: {
    body: [{ layer: 'body', prop: 'translate', ms: 2400, keys: [[0, O], [300, [0, 0.7]], [700, O], [2400, O]] }],
  },
  write: {
    body: [
      { layer: 'body', prop: 'translate', ms: 1500, keys: [[0, O], [90, [0, 0.9], 'out'], [190, O], [330, [0, 0.9], 'out'], [430, O], [620, [0, 0.9], 'out'], [720, O], [1500, O]] },
      { layer: 'body', prop: 'scale', ms: 1500, keys: [[0, ONE], [90, sq(0.025), 'out'], [190, ONE], [330, sq(0.025), 'out'], [430, ONE], [620, sq(0.025), 'out'], [720, ONE], [1500, ONE]] },
    ],
    face: { ms: 6000, beats: [[0, -6, -7, -2.2, 2], [1500, -2, -7, -0.6, 2], [3000, 3, -7, 1, 2], [4500, 6, -7, 2.2, 2]] },
  },
  browse: {
    body: [{ layer: 'body', prop: 'translate', ms: 4800, keys: [[0, O], [1200, [-1.4, 0]], [3600, [1.4, 0]], [4800, O]] }],
    face: { ms: 4800, beats: [[0, 0, 0, 0, 0], [500, -14, 5, -3, -1], [1900, -4, 2, -0.8, 0.6], [2900, 14, 5, 3, -1], [4200, 0, 0, 0, 0]] },
    eye: [1.08, 1.08],
  },
  run: {
    body: [
      { layer: 'body', prop: 'translate', ms: 700, keys: [[0, O], [170, up(1.5), 'in'], [350, O], [520, up(1.5), 'in'], [700, O]], ease: 'out' },
      { layer: 'body', prop: 'scale', ms: 700, keys: [[0, sq(0.03)], [90, ONE], [350, sq(0.03)], [440, ONE], [700, sq(0.03)]] },
    ],
    face: { ms: 4000, beats: [[0, 4, 0, 1, -0.4], [2000, -4, 0, -1, -0.4]] },
    eye: [1, 0.8],
  },
};

/* ---------------------------------------------------------------- busy in a list (2026-12-27) */

/** What a bot does with its whole body while it works in a small place (BOT_BUSY): by its mood, and on a tool step by the step's kind. */
export type BotBusy = 'listen' | 'ponder' | 'type' | BotWork;

/** The busy motion of a mood shown in a small place: none at rest, happy or waiting on you. */
export function botBusy(mood: BotMood, work?: BotWork): BotBusy | undefined {
  switch (mood) {
    case 'listening': return 'listen';
    case 'thinking': case 'working': return 'ponder';
    case 'typing': return 'type';
    case 'tool': return work ?? 'read';
    default: return undefined;
  }
}

/** One soft bob over `ms`: down into a squash `k`, up `y` units and a little taller, down again. */
const bobs = (ms: number, y: number, k: number): BotTrack[] => [
  { layer: 'tilt', prop: 'translate', ms, keys: [[0, O], [ms * 0.14, O, 'out'], [ms * 0.52, up(y), 'in'], [ms * 0.9, O], [ms, O]] },
  { layer: 'tilt', prop: 'scale', ms, keys: [[0, sq(k)], [ms * 0.28, sq(-k * 0.6)], [ms * 0.6, ONE], [ms * 0.88, ONE, 'out'], [ms, sq(k)]] },
];

/**
 * Working in a small place (a list's row, a tab, a pinned tile, a group's tile) the whole body moves, so it reads at a
 * glance there: the face alone is a pixel or two. On the `tilt` layer, turning and squashing on the body's foot
 * (`botAvatarLook`'s `base`), times busyReach for its size. Each track's length divides the longest one's.
 *   listen  a slow stretch up toward you
 *   ponder  leans to the side it looks to, then the other (in step with BOT_BEATS.ponder), bobbing as it goes
 *   type    quick light bounces, rocking a little
 *   read    leans along the line it reads (in step with BOT_BEATS.tool), nodding at each
 *   write   leans over its work: three taps and a pause
 *   browse  sways wide from one side to the other (in step with its looks)
 *   run     hops from foot to foot
 */
export const BOT_BUSY: Readonly<Record<BotBusy, readonly BotTrack[]>> = {
  listen: bobs(1500, 2.5, 0.05),
  ponder: [
    { layer: 'tilt', prop: 'rotate', ms: 5200, keys: [[0, 2], [700, -2], [1500, -9], [2600, -7], [3500, 9], [4500, 7], [5200, 2]] },
    ...bobs(1300, 3.5, 0.05),
  ],
  type: [
    { layer: 'tilt', prop: 'rotate', ms: 1840, keys: [[0, -4], [920, 4], [1840, -4]] },
    ...bobs(920, 5, 0.08),
  ],
  read: [
    { layer: 'tilt', prop: 'rotate', ms: 9600, keys: [[0, 0], [1300, 0], [2200, -8], [3000, -6], [4900, 8], [5900, 7], [6900, 0], [7700, -1], [8500, -6], [9600, 0]] },
    ...bobs(1200, 2.5, 0.06),
  ],
  write: [
    { layer: 'tilt', prop: 'rotate', ms: 6000, keys: [[0, -7], [3000, 0], [5300, 7], [6000, -7]] },
    { layer: 'tilt', prop: 'scale', ms: 1500, keys: [[0, ONE], [130, sq(0.1), 'out'], [270, ONE], [400, sq(0.1), 'out'], [540, ONE], [670, sq(0.1), 'out'], [860, sq(-0.03)], [1500, ONE]] },
  ],
  browse: [
    { layer: 'tilt', prop: 'rotate', ms: 4800, keys: [[0, 0], [500, 0], [1400, -9], [2100, -6], [3400, 9], [4100, 7], [4800, 0]] },
    ...bobs(1200, 2.5, 0.04),
  ],
  run: [
    { layer: 'tilt', prop: 'rotate', ms: 1640, keys: [[0, -5], [820, 5], [1640, -5]] },
    ...bobs(820, 6, 0.09),
  ],
};

/** How much further the busy motion goes in a small avatar and less far in a large one: 1 in a list's row (36 px). */
export const busyReach = (size: number): number => Math.min(1.6, Math.max(0.7, r3((36 / size) ** 0.7)));

/** Where a bot busy with `b` holds its body `t` ms into its loop: viewBox units, degrees and scales, `reach` (busyReach) applied. */
export function busyAt(b: BotBusy, t: number, reach = 1): { x: number; y: number; turn: number; sx: number; sy: number } {
  const at = { x: 0, y: 0, turn: 0, sx: 1, sy: 1 };
  for (const tr of BOT_BUSY[b]) {
    const v = sampleTrack(tr, t, true, 0);
    if (tr.prop === 'rotate') at.turn = v * reach;
    else if (tr.prop === 'translate') { at.x = v * reach; at.y = sampleTrack(tr, t, true, 1) * reach; }
    else if (tr.prop === 'scale') { at.sx = 1 + (v - 1) * reach; at.sy = 1 + (sampleTrack(tr, t, true, 1) - 1) * reach; }
  }
  return at;
}

/** How long a busy loop takes to come round, ms. */
export const busyMs = (b: BotBusy): number => Math.max(...BOT_BUSY[b].map((t) => t.ms));

/** The parts a body can move on its own (botAvatar.ts BOT_PARTS, drawn in scripts/bot-shapes.mjs). */
export type BotPartName = 'ear-l' | 'ear-r' | 'antenna' | 'petals' | 'points' | 'leaves' | 'tips';

/**
 * How each part moves, on a loop of its own, each round its own pivot: an ear twitches now and then (the two apart),
 * the antenna sways, the petals turn a little one way and back, the star's points twinkle, a sprout's leaves rock in a breeze, a crown's
 * tips rise a little and settle.
 */
export const BOT_PART_LOOPS: Readonly<Record<BotPartName, readonly BotTrack[]>> = {
  'ear-l': [{ layer: 'part', prop: 'rotate', ms: 5200, keys: [[0, 0], [3600, 0], [3690, -14, 'out'], [3800, 2], [3920, -8, 'out'], [4150, 0], [5200, 0]] }],
  'ear-r': [{ layer: 'part', prop: 'rotate', ms: 7100, keys: [[0, 0], [2300, 0], [2390, 14, 'out'], [2500, -2], [2720, 0], [7100, 0]] }],
  antenna: [{ layer: 'part', prop: 'rotate', ms: 3000, keys: [[0, -8], [1500, 8], [3000, -8]] }],
  petals: [{ layer: 'part', prop: 'rotate', ms: 9000, keys: [[0, -7], [4500, 7], [9000, -7]] }],
  leaves: [{ layer: 'part', prop: 'rotate', ms: 4400, keys: [[0, -6], [2200, 6], [4400, -6]] }],
  tips: [{ layer: 'part', prop: 'scale', ms: 5600, keys: [[0, ONE], [2800, [1.04, 1.04]], [5600, ONE]] }],
  points: [
    { layer: 'part', prop: 'rotate', ms: 6400, keys: [[0, -4], [3200, 4], [6400, -4]] },
    { layer: 'part', prop: 'scale', ms: 3200, keys: [[0, ONE], [1600, [1.035, 1.035]], [3200, ONE]] },
  ],
};

/**
 * One-shot acts: something happens and the avatar plays it once, then goes back to what it was doing.
 *   appear   a new bot: pops in from nothing, a little past its size and back
 *   hop      you're back: one hop
 *   nod      a reaction to its message: nods twice
 *   wave     its chat opens: sways side to side, happy, turning to you
 *   love     a heart on its message: happy eyes and two beats, like a heart
 *   proud    a long job done: stands tall, chin up, happy
 *   sad      a turn failed: sinks, eyes down and droopy, then picks itself up
 *   yawn     a quiet while: stretches up slowly as its eyes close, then shakes it off
 *   stretch  a quiet while: a crouch, a long stretch up, a little bounce back
 * `tracks` run on the act layer (once, from the act's start); `look`: the face's looks over it ([ms, yaw, pitch, eyes x,
 * eyes y], held from each to the next); `lid`: how closed the eyes are (0..1, keyed in ms); `eye`: the eyes' scale;
 * `happy`: the happy eyes throughout.
 */
export type BotAct = 'appear' | 'hop' | 'nod' | 'wave' | 'love' | 'proud' | 'sad' | 'yawn' | 'stretch';
export const BOT_ACT_NAMES: readonly BotAct[] = ['appear', 'hop', 'nod', 'wave', 'love', 'proud', 'sad', 'yawn', 'stretch'];

export interface BotActMotion {
  ms: number;
  tracks: readonly BotTrack[];
  look?: BotBeats;
  lid?: readonly MotionKey[];
  eye?: readonly MotionKey[];
  happy?: boolean;
}

const act = (ms: number, m: Omit<BotActMotion, 'ms' | 'tracks'> & { tracks: readonly Omit<BotTrack, 'layer' | 'ms'>[] }): BotActMotion => ({
  ...m, ms, tracks: m.tracks.map((t) => ({ ...t, layer: 'act', ms })),
});

export const BOT_ACTS: Readonly<Record<BotAct, BotActMotion>> = {
  appear: act(640, {
    tracks: [
      { prop: 'scale', keys: [[0, [0.2, 0.2]], [300, [1.08, 1.08], 'inOut'], [460, [0.97, 0.97]], [640, ONE]], ease: 'out' },
      { prop: 'opacity', keys: [[0, 0], [140, 1], [640, 1]], ease: 'linear' },
    ],
  }),
  hop: act(900, {
    tracks: [
      { prop: 'scale', keys: [[0, ONE], [120, sq(0.07), 'out'], [260, sq(-0.06)], [470, ONE, 'in'], [560, sq(0.05), 'out'], [740, ONE], [900, ONE]] },
      { prop: 'translate', keys: [[0, O], [120, O, 'out'], [330, up(6), 'in'], [540, O], [900, O]] },
    ],
    look: { ms: 900, beats: [[0, 0, 4, 0, -1], [700, 0, 0, 0, 0]] },
  }),
  nod: act(1000, {
    tracks: [{ prop: 'translate', keys: [[0, O], [160, [0, 1.2]], [340, O], [540, [0, 1.2]], [720, O], [1000, O]] }],
    look: { ms: 1000, beats: [[0, 0, -10, 0, 1.4], [200, 0, 4, 0, -0.6], [380, 0, -10, 0, 1.4], [580, 0, 2, 0, 0], [780, 0, 0, 0, 0]] },
  }),
  wave: act(1500, {
    tracks: [{ prop: 'translate', keys: [[0, O], [220, [-2.6, 0]], [520, [2.6, 0]], [820, [-2.2, 0]], [1120, [1.4, 0]], [1500, O]] }],
    look: { ms: 1500, beats: [[0, -8, 3, -1.2, 0], [340, 8, 3, 1.2, 0], [680, -6, 3, -1, 0], [1000, 0, 2, 0, 0], [1300, 0, 0, 0, 0]] },
    happy: true,
  }),
  love: act(1500, {
    tracks: [{ prop: 'scale', keys: [[0, ONE], [140, [1.09, 1.09], 'out'], [300, ONE], [440, [1.07, 1.07], 'out'], [620, ONE], [1500, ONE]] }],
    look: { ms: 1500, beats: [[0, 0, 4, 0, -0.8], [1200, 0, 0, 0, 0]] },
    happy: true,
  }),
  proud: act(1900, {
    tracks: [
      { prop: 'scale', keys: [[0, ONE], [140, sq(0.05), 'out'], [460, sq(-0.07)], [1300, sq(-0.07)], [1600, sq(0.02)], [1900, ONE]] },
      { prop: 'translate', keys: [[0, O], [140, O], [460, up(2.4)], [1300, up(2.4)], [1600, O], [1900, O]] },
    ],
    look: { ms: 1900, beats: [[0, 0, 0, 0, 0], [300, 0, 10, 0, -1.6], [1450, 0, 0, 0, 0]] },
    happy: true,
  }),
  sad: act(2600, {
    tracks: [
      { prop: 'scale', keys: [[0, ONE], [600, sq(0.05)], [1900, sq(0.05)], [2600, ONE]] },
      { prop: 'translate', keys: [[0, O], [600, [0, 2.6]], [1900, [0, 2.6]], [2600, O]] },
    ],
    look: { ms: 2600, beats: [[0, 0, -10, 0, 2], [1150, -6, -10, -1.4, 2], [1700, 0, -10, 0, 2], [2200, 0, 0, 0, 0]] },
    lid: [[0, 0], [500, 0.38], [2000, 0.38], [2600, 0]],
    eye: [[0, ONE], [500, [0.96, 0.82]], [2000, [0.96, 0.82]], [2600, ONE]],
  }),
  yawn: act(2600, {
    tracks: [
      { prop: 'scale', keys: [[0, ONE], [900, sq(-0.08)], [1500, sq(-0.08)], [1750, sq(0.04)], [1900, sq(-0.02)], [2050, sq(0.02)], [2300, ONE], [2600, ONE]] },
      { prop: 'translate', keys: [[0, O], [900, up(1.6)], [1500, up(1.6)], [1750, O], [2600, O]] },
    ],
    look: { ms: 2600, beats: [[0, 0, 8, 0, -1], [1600, 0, 0, 0, 0]] },
    lid: [[0, 0], [800, 0.9], [1550, 0.9], [1800, 0], [2600, 0]],
  }),
  stretch: act(2000, {
    tracks: [
      { prop: 'scale', keys: [[0, ONE], [260, sq(0.07), 'out'], [700, sq(-0.1)], [1300, sq(-0.1)], [1500, sq(0.04)], [1680, sq(-0.02)], [2000, ONE]] },
      { prop: 'translate', keys: [[0, O], [260, [0, 1.4]], [700, up(3)], [1300, up(3)], [1500, O], [2000, O]] },
    ],
    look: { ms: 2000, beats: [[0, 0, 0, 0, 0], [300, 0, 10, 0, -1.8], [1450, 0, 0, 0, 0]] },
    lid: [[0, 0], [400, 0.7], [1300, 0.7], [1500, 0], [2000, 0]],
  }),
};

/** What a click on an avatar plays, one after the other. */
export const BOT_CLICK_ACTS: readonly BotAct[] = ['hop', 'nod', 'love', 'wave'];

/**
 * The quiet that brings the resting acts, ms with no input: from `yawn` on, a resting moment (BOT_MOMENTS) is a yawn
 * or a stretch one time in `yawns`; after `doze` the bots on screen doze; the next input wakes them, and they hop.
 */
export const BOT_IDLE = { yawn: 45_000, yawns: 6, doze: 180_000 } as const;

/** Dozing's face: eyes nearly closed, looking down, head drooped. */
export const BOT_DOZE_FACE = { lid: 0.86, gy: 1.6, pitch: -7 } as const;

/** Timings outside the tracks. */
export const BOT_MOTION = {
  /**
   * The ease every pose change uses: `x(t) = 1 − e^(−t/τ)`. `snap` is τ for the eyes' shape and the head's lean,
   * `settle` for where the eyes look and the body's size.
   */
  snap: 50,
  settle: 125,
  /** the cheer's length */
  cheer: CHEER,
  /** how long the happy face stays after work ends before it rests */
  happy: 6000,
  /** how near the pointer makes a resting avatar look at it, from its middle, in avatar sizes */
  lookRadius: 1.05,
  /** the face's turn toward the pointer, degrees per unit of looking sideways */
  lookTurn: 20,
  /** the head's nod toward the pointer, degrees per unit of looking up or down */
  lookPitch: 8,
  /** how far the eyes look sideways within the visor on top of the turn */
  lookX: 2.5,
  /** one blink (the agent cursor's own blinks) */
  blink: 160,
  /** how much the agent cursor's eyes swell when it takes a look */
  eyeSwell: 1.14,
  /** the sweep of light over a working bot's body (the site) */
  sweep: 1800,
  /** the agent cursor's click squash */
  boing: 680,
} as const;

const drawn = Object.keys(BOT_SHAPES) as BotShape[];

/** Where each body's bottom is (viewBox y): the ground it squashes onto. */
export const BOT_BASE: Readonly<Record<BotShape, number>> = Object.fromEntries(drawn.map((s) => [s, BOT_SHAPES[s].box.y1])) as Record<BotShape, number>;

/**
 * Where each body's middle is (viewBox y: the centroid of its area). A bot is drawn with it on the box's middle, and
 * every whole-body motion turns round it, so a drop or a gumdrop (heavy at the bottom) sits centred in its place, on the
 * middle of the text beside it, instead of low. One wearing something on its head sits as drawn (botAvatarLook's
 * `middle` says where for a look).
 */
export const BOT_MIDDLE: Readonly<Record<BotShape, number>> = Object.fromEntries(drawn.map((s) => [s, BOT_SHAPES[s].middle])) as Record<BotShape, number>;

/** The mood a presence badge implies (no badge: resting). */
export function botMood(presence: 'working' | 'needs-you' | null | undefined): BotMood {
  return presence ?? 'rest';
}

/**
 * A live turn's mood from what it holds so far: `listening` before anything, `typing` once its reply comes in after
 * its last call, `thinking` over a thought, `tool` over a call (running or just done).
 */
export function botWorkMood(parts: readonly Part[] | undefined): BotMood {
  for (let i = (parts?.length ?? 0) - 1; i >= 0; i--) {
    const p = parts![i]!;
    if (p.type === 'text') {
      // a message the bot sent on its own (`said`) is a bubble along the way, not its reply
      if (p.said || !p.text.trim()) continue;
      return 'typing';
    }
    if (p.type === 'thought') return 'thinking';
    if (p.type === 'tool_call') return 'tool';
  }
  return 'listening';
}

/** Whether a change of mood earns the cheer and the happy face: work done, back to rest. */
export function cheersAt(from: BotMood | undefined, to: BotMood): boolean {
  return !!from && BOT_WORK_MOODS.includes(from) && to === 'rest';
}

/**
 * The mood an avatar shows next, from the one it shows (`shown`) and the one it is asked for: work ending in rest
 * shows `happy` (rest again after BOT_MOTION.happy ms: the app's timer), `typing` straight after the dots keeps the
 * dots, `working` shows as `thinking`.
 */
export function botShown(shown: BotMood | undefined, asked: BotMood): BotMood {
  if (asked === 'working') return 'thinking';
  if (asked === 'typing' && (shown === 'thinking' || shown === 'working')) return 'thinking';
  if (cheersAt(shown, asked)) return 'happy';
  if (asked === 'rest' && shown === 'happy') return 'happy';
  return asked;
}

/**
 * How a change of shown mood plays (BOT_MORPH): `collapse` into the dots, `grow` back out of them, or `ease` from
 * one pose to the next.
 */
export function botHandoff(from: BotMood, to: BotMood): 'collapse' | 'grow' | 'ease' {
  const a = BOT_POSES[from].form;
  const b = BOT_POSES[to].form;
  return a === b ? 'ease' : b === 'dots' ? 'collapse' : 'grow';
}

/**
 * Where a resting avatar looks with the pointer `dx`, `dy` px from its middle (`size` px across): null beyond
 * BOT_MOTION.lookRadius sizes, else the face's turn toward it (degrees), the eyes' place within the visor
 * (viewBox units: BOT_GAZE's reach up and down, BOT_MOTION.lookX sideways, all of it from a third of a size out) and
 * the head's nod toward it (`pitch`).
 */
export function botGaze(dx: number, dy: number, size: number): { turn: number; pitch: number; x: number; y: number } | null {
  const dist = Math.hypot(dx, dy);
  if (!(size > 0) || dist > BOT_MOTION.lookRadius * size) return null;
  const k = 1 / Math.max(dist, size / 3);
  const ux = dx * k;
  const uy = dy * k;
  return {
    turn: r3(ux * BOT_MOTION.lookTurn) || 0,
    pitch: r3(-uy * BOT_MOTION.lookPitch) || 0,
    x: r3(ux * BOT_MOTION.lookX) || 0,
    y: r3(uy * (uy < 0 ? BOT_GAZE.up : BOT_GAZE.down)) || 0,
  };
}

/** 0..1 from any string, so each avatar starts its loops at its own point and a row of bots never moves together. */
export function motionSeed(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/** The CSS curve for the pose ease over 4τ (where it is 98% of the way): within 0.008 of it everywhere. */
export const BOT_EASE_CSS = 'cubic-bezier(.125,.5,.3,1)';

/** The pose ease's progress `t` ms into a change with time constant `tau`: 0..1, reaching 1 at 4τ like the CSS. */
export function poseEase(t: number, tau: number): number {
  if (t <= 0) return 0;
  if (t >= 4 * tau) return 1;
  return (1 - Math.exp(-t / tau)) / (1 - Math.exp(-4));
}

/** The eased progress of a segment, matching the CSS curves the desktop uses (botAvatarMotion.ts). */
export function motionEase(e: MotionEase, p: number): number {
  if (e === 'in') return p * p * p;
  if (e === 'out') return 1 - (1 - p) ** 3;
  if (e === 'linear') return p;
  return 0.5 - 0.5 * Math.cos(Math.PI * p);
}

/**
 * A track's value at `t` ms (component `c` of a pair). Loops wrap; one-shots hold their ends. The phone runs a
 * worklet copy of this; this one is for tests and anything off the UI thread.
 */
export function sampleTrack(tr: BotTrack, t: number, loop: boolean, c: 0 | 1 = 0): number {
  const x = loop ? ((t % tr.ms) + tr.ms) % tr.ms : Math.max(0, Math.min(t, tr.ms));
  const k = tr.keys;
  let i = 0;
  while (i < k.length - 2 && k[i + 1]![0] <= x) i++;
  const a = k[i]!;
  const b = k[i + 1] ?? a;
  const va = typeof a[1] === 'number' ? a[1] : a[1][c];
  const vb = typeof b[1] === 'number' ? b[1] : b[1][c];
  const span = b[0] - a[0];
  const p = span > 0 ? motionEase(a[2] ?? tr.ease ?? 'inOut', Math.max(0, Math.min(1, (x - a[0]) / span))) : 1;
  return va + (vb - va) * p;
}

/**
 * How the app spaces resting moments, for the whole window at once: every `tick` ms, with chance `chance`, one resting
 * avatar on screen (picked at random) has one, at least `gap` ms after the last one ended. So there is a moment about
 * every gap + tick / chance ms (8.5 s) however many bots are showing, and a screen full of them costs no more than one;
 * a moment is a blink `blink` of the time, else a glance.
 */
export const BOT_MOMENTS = { tick: 1000, chance: 0.2, gap: 3500, blink: 0.8 } as const;
