import { describe, expect, it } from 'vitest';
import { BotShape, type Part } from '@appubot/protocol';
import {
  BOT_BUSY, botBusy, busyAt, busyMs, busyReach, type BotBusy,
  BOT_ACT_NAMES, BOT_ACTS, BOT_BREATH, BOT_CLICK_ACTS, BOT_DOZE, BOT_IDLE, BOT_PART_LOOPS, BOT_WORK_MOTION, BOT_WORKS, botWorkKind,
  BOT_BASE, BOT_CHEER, BOT_DOT_LOOP, BOT_DOTS, BOT_EASE_CSS, BOT_GAZE, BOT_LOOPS, BOT_MIDDLE, BOT_MORPH, BOT_MOTION, BOT_POSES, BOT_WORK_MOODS, botGaze,
  botHandoff, botShown, botWorkMood, cheersAt, motionEase, poseEase, sampleTrack, squash, type BotMood, type BotTrack,
} from './botMotion';

const all: [string, BotTrack][] = [
  ...Object.entries(BOT_LOOPS).flatMap(([m, ts]) => ts!.map((t, i): [string, BotTrack] => [`${m}#${i}`, t])),
  ...BOT_CHEER.map((t, i): [string, BotTrack] => [`cheer#${i}`, t]),
  ...BOT_DOT_LOOP.tracks.map((t, i): [string, BotTrack] => [`dot#${i}`, t]),
];
const moods = Object.keys(BOT_POSES) as BotMood[];
const over = (t: BotTrack, c: 0 | 1 = 0, step = 10) => Array.from({ length: t.ms / step + 1 }, (_, i) => sampleTrack(t, i * step, false, c));

/** A CSS cubic-bezier(x1, y1, x2, y2) at x. */
function bezier(css: string, x: number): number {
  const [x1, y1, x2, y2] = css.slice(13, -1).split(',').map(Number) as [number, number, number, number];
  let t = x;
  for (let i = 0; i < 40; i++) {
    const bx = 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3;
    const dx = 3 * x1 * (1 - t) ** 2 + 6 * (x2 - x1) * t * (1 - t) + 3 * (1 - x2) * t * t;
    t = Math.min(1, Math.max(0, t - (bx - x) / Math.max(dx, 1e-6)));
  }
  return 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3;
}

const text = (t: string, said?: boolean): Part => ({ type: 'text', text: t, ...(said ? { said } : {}) });
const call = (status: 'pending' | 'in_progress' | 'completed'): Part => ({ type: 'tool_call', toolCallId: 'c', title: 'weather', kind: 'fetch', status, content: [], locations: [] });

describe('bot motion: tracks', () => {
  it('squashes and stretches without changing the volume', () => {
    for (const k of [-0.14, -0.02, 0, 0.06, 0.16]) {
      const [sx, sy] = squash(k);
      expect(sx * sy).toBeCloseTo(1, 2);
    }
    expect(squash(0.2)[1]).toBe(0.8);
  });

  it('keeps every track a clean timeline: from 0 to its length, in order, values of the right kind', () => {
    for (const [name, t] of all) {
      expect(t.keys[0]![0], name).toBe(0);
      expect(t.keys.at(-1)![0], name).toBe(t.ms);
      for (let i = 1; i < t.keys.length; i++) expect(t.keys[i]![0], name).toBeGreaterThan(t.keys[i - 1]![0]);
      const pair = t.prop === 'translate' || t.prop === 'scale';
      for (const k of t.keys) expect(typeof k[1] === 'number', name).toBe(!pair);
    }
  });

  it('loops seamlessly and ends the cheer at rest', () => {
    for (const [name, t] of all) expect(t.keys[0]![1], name).toEqual(t.keys.at(-1)![1]);
    for (const t of BOT_CHEER) {
      const rest = t.prop === 'scale' ? 1 : 0;
      expect(sampleTrack(t, t.ms, false, 0)).toBe(rest);
      expect(sampleTrack(t, t.ms + 500, false, 1)).toBe(rest);
    }
  });

  it('never animates one layer property twice in a mood, and keeps each kind of motion to its own layers', () => {
    for (const [mood, ts] of Object.entries(BOT_LOOPS)) {
      const seen = ts!.map((t) => `${t.layer}.${t.prop}`);
      expect(new Set(seen).size, mood).toBe(seen.length);
      for (const t of ts!) expect(['body', 'tilt']).toContain(t.layer);
    }
    for (const t of BOT_CHEER) expect(t.layer).toBe('joy');
    for (const t of BOT_DOT_LOOP.tracks) expect(t.layer).toBe('dot');
  });

  it('samples tracks with the CSS-like curves', () => {
    expect(motionEase('inOut', 0.5)).toBeCloseTo(0.5);
    expect(motionEase('out', 0.5)).toBeGreaterThan(0.5);
    expect(motionEase('in', 0.5)).toBeLessThan(0.5);
    const t: BotTrack = { layer: 'tilt', prop: 'rotate', ms: 100, ease: 'linear', keys: [[0, 0], [50, 10], [100, 0]] };
    expect(sampleTrack(t, 25, true)).toBe(5);
    expect(sampleTrack(t, 125, true)).toBe(5);
    expect(sampleTrack(t, -25, true)).toBe(5);
    expect(sampleTrack(t, 50, true)).toBe(10);
  });
});

describe('bot motion: measured', () => {
  it('eases every pose change with one first-order curve, and the CSS curve follows it', () => {
    expect(BOT_MOTION.snap).toBe(50);
    expect(BOT_MOTION.settle).toBe(125);
    expect(poseEase(0, 125)).toBe(0);
    expect(poseEase(125, 125)).toBeCloseTo(0.644, 2);
    expect(poseEase(500, 125)).toBe(1);
    for (let i = 0; i <= 100; i++) expect(Math.abs(bezier(BOT_EASE_CSS, i / 100) - poseEase((i / 100) * 500, 125))).toBeLessThan(0.01);
  });

  it('rests still, upright and facing you with its eyes in the middle: no loop at all and no blinks', () => {
    expect(BOT_LOOPS.rest).toBeUndefined();
    expect(BOT_POSES.rest).toEqual({ turn: 0, pitch: 0, gaze: [0, 0], eye: [1, 1], face: 'open', form: 'bot' });
  });

  it('gives each mood its pose: eyes a little bigger listening, the resting pose on a tool (its loop moves it), turned a little typing, ^ ^ happy', () => {
    expect(BOT_POSES.listening).toMatchObject({ turn: 0, eye: [1.06, 1.06], face: 'open', form: 'bot' });
    expect(BOT_POSES.listening.gaze[1]).toBeLessThan(0);
    expect(BOT_POSES.tool).toEqual(BOT_POSES.rest);
    expect(BOT_POSES.typing).toMatchObject({ turn: 14, eye: [1.05, 1.05] });
    expect(BOT_POSES.thinking.turn).toBe(0);
    expect(BOT_POSES.happy).toMatchObject({ turn: 0, face: 'happy' });
    expect(BOT_POSES['needs-you'].gaze[1]).toBeLessThan(0);
    expect(BOT_POSES.thinking.form).toBe('dots');
    expect(BOT_POSES.working).toEqual(BOT_POSES.thinking);
    for (const m of moods) if (m !== 'thinking' && m !== 'working') expect(BOT_POSES[m].form, m).toBe('bot');
  });

  it('stays calm: the body never rolls, the head turns at most 20° and nods at most 8° toward the pointer, the eyes stay in the visor', () => {
    const loops = [...Object.values(BOT_LOOPS), BOT_CHEER].flat() as BotTrack[];
    for (const t of loops) expect(t.prop, t.layer + '.' + t.prop).not.toBe('rotate');
    for (const m of moods) expect(Math.abs(BOT_POSES[m].turn), m).toBeLessThanOrEqual(20);
    for (const g of [botGaze(80, 0, 100)!, botGaze(-30, -70, 100)!, botGaze(10, 90, 100)!]) {
      expect(Math.abs(g.turn)).toBeLessThanOrEqual(20);
      expect(Math.abs(g.pitch)).toBeLessThanOrEqual(8);
      expect(Math.abs(g.x)).toBeLessThanOrEqual(BOT_GAZE.x);
    }
  });

  it('thinks in three dots lit left to right, each for a third of 1.38 s, swelling to 1.21 and rising', () => {
    expect(BOT_DOTS.ms).toBe(1380);
    const [opacity, scale, lift] = BOT_DOT_LOOP.tracks as [BotTrack, BotTrack, BotTrack];
    const litFrom = (offset: number) => Array.from({ length: 1380 }, (_, t) => sampleTrack(opacity, t + offset, true)).findIndex((o) => o > 0.99);
    const starts = BOT_DOT_LOOP.offsets.map(litFrom);
    expect(starts[0]).toBeLessThan(starts[1]!);
    expect(starts[1]).toBeLessThan(starts[2]!);
    expect(starts[1]! - starts[0]!).toBeCloseTo(460, -1);
    const lit = Array.from({ length: 1380 }, (_, t) => sampleTrack(opacity, t, true)).filter((o) => o > BOT_DOTS.dim).length;
    expect(lit).toBeGreaterThan(440);
    expect(lit).toBeLessThan(480);
    expect(Math.max(...over(scale))).toBeCloseTo(1.21, 2);
    expect(Math.min(...over(lift, 1))).toBeCloseTo(-2.1, 2);
    expect(BOT_DOTS.dim).toBe(0.55);
  });

  it('collapses into the dots and grows back on the measured timeline', () => {
    expect(BOT_MORPH.collapse + 4 * BOT_MOTION.settle).toBeGreaterThan(BOT_MORPH.lit);
    expect(BOT_MORPH.sides[0]).toBeGreaterThan(BOT_MORPH.collapse);
    expect(BOT_MORPH.fadeBack[0] + BOT_MORPH.fadeBack[1]).toBeLessThan(4 * BOT_MOTION.settle);
    expect(BOT_DOTS.r * 2).toBeCloseTo(88 * BOT_DOTS.scale, 0);
  });

  it('cheers with one soft hop once it has grown back: up 4 units, squashing a little, settled within the second', () => {
    const [scale, lift] = BOT_CHEER as [BotTrack, BotTrack];
    expect(BOT_CHEER).toHaveLength(2);
    expect(sampleTrack(scale, 259, false, 0)).toBe(1);
    const ys = over(lift, 1);
    const hops = ys.filter((y, i) => i > 0 && i < ys.length - 1 && y < ys[i - 1]! && y <= ys[i + 1]!).length;
    expect(hops).toBe(1);
    expect(Math.min(...ys)).toBe(-4);
    expect(ys.slice(0, 39).every((y) => y === 0)).toBe(true);
    for (const v of over(scale)) expect(Math.abs(v - 1)).toBeLessThan(0.07);
    expect(sampleTrack(scale, 1100, false, 0)).toBe(1);
    expect(BOT_MOTION.cheer).toBeLessThan(BOT_MOTION.happy);
  });
});

describe('bot motion: the state machine', () => {
  it('reads a live turn: listening, then thinking, a tool, typing', () => {
    expect(botWorkMood(undefined)).toBe('listening');
    expect(botWorkMood([])).toBe('listening');
    expect(botWorkMood([{ type: 'thought', text: 'hm' }])).toBe('thinking');
    expect(botWorkMood([{ type: 'thought', text: 'hm' }, call('in_progress')])).toBe('tool');
    expect(botWorkMood([call('completed')])).toBe('tool');
    expect(botWorkMood([call('completed'), text('Checking now.', true)])).toBe('tool');
    expect(botWorkMood([call('completed'), text('It is 12°C')])).toBe('typing');
    expect(botWorkMood([text('  ')])).toBe('listening');
  });

  it('cheers only when work is done', () => {
    for (const m of BOT_WORK_MOODS) expect(cheersAt(m, 'rest'), m).toBe(true);
    expect(cheersAt('needs-you', 'rest')).toBe(false);
    expect(cheersAt(undefined, 'rest')).toBe(false);
    expect(cheersAt('rest', 'thinking')).toBe(false);
    expect(cheersAt('happy', 'rest')).toBe(false);
  });

  it('shows happy after work, keeps the dots through typing, and shows working as thinking', () => {
    const run = (asked: BotMood[]) => asked.reduce<BotMood[]>((shown, m) => [...shown, botShown(shown.at(-1), m)], []);
    expect(run(['rest', 'listening', 'thinking', 'typing', 'rest'])).toEqual(['rest', 'listening', 'thinking', 'thinking', 'happy']);
    expect(run(['rest', 'listening', 'tool', 'typing', 'rest'])).toEqual(['rest', 'listening', 'tool', 'typing', 'happy']);
    expect(run(['working', 'typing', 'rest'])).toEqual(['thinking', 'thinking', 'happy']);
    expect(run(['happy', 'rest', 'listening'])).toEqual(['happy', 'happy', 'listening']);
    expect(run(['needs-you', 'rest'])).toEqual(['needs-you', 'rest']);
  });

  it('hands off by collapsing into the dots, growing out of them, or easing between poses', () => {
    expect(botHandoff('listening', 'thinking')).toBe('collapse');
    expect(botHandoff('thinking', 'happy')).toBe('grow');
    expect(botHandoff('thinking', 'tool')).toBe('grow');
    expect(botHandoff('rest', 'listening')).toBe('ease');
    expect(botHandoff('thinking', 'working')).toBe('ease');
  });

  it('looks at a pointer within reach: turning its face a little toward it, eyes following, staying upright', () => {
    expect(botGaze(200, 0, 100)).toBeNull();
    expect(botGaze(0, 0, 0)).toBeNull();
    expect(botGaze(80, 0, 100)).toEqual({ turn: 20, pitch: 0, x: 2.5, y: 0 });
    expect(botGaze(-80, 0, 100)).toEqual({ turn: -20, pitch: 0, x: -2.5, y: 0 });
    // above it: the head nods up 8° and the eyes look up
    expect(botGaze(0, -60, 100)).toEqual({ turn: 0, pitch: 8, x: 0, y: -BOT_GAZE.up });
    expect(botGaze(0, 60, 100)!.y).toBe(BOT_GAZE.down);
    expect(botGaze(10, 0, 90)!.turn).toBeCloseTo(20 / 3, 2);
    expect(botGaze(0, 104, 100)).not.toBeNull();
  });

  it('knows where every body stands and where its middle is', () => {
    for (const s of BotShape.options) expect(BOT_BASE[s]).toBeGreaterThan(70);
    for (const s of BotShape.options) expect(Math.abs(BOT_MIDDLE[s] - 50), s).toBeLessThan(12);
    expect(Math.abs(BOT_MIDDLE.circle - 50)).toBeLessThan(2);
    expect(BOT_MIDDLE.drop).toBeGreaterThan(55);
  });
});

describe('bot motion: livelier', () => {
  const tool = (kind: string, title = 'x'): Part => ({ type: 'tool_call', toolCallId: 'c', title, kind: kind as 'other', status: 'in_progress', content: [], locations: [] });
  const livelier: [string, BotTrack][] = [
    ...BOT_BREATH.map((t, i): [string, BotTrack] => [`breath#${i}`, t]),
    ...BOT_DOZE.map((t, i): [string, BotTrack] => [`doze#${i}`, t]),
    ...Object.entries(BOT_WORK_MOTION).flatMap(([w, m]) => m.body.map((t, i): [string, BotTrack] => [`${w}#${i}`, t])),
    ...Object.entries(BOT_PART_LOOPS).flatMap(([p, ts]) => ts.map((t, i): [string, BotTrack] => [`${p}#${i}`, t])),
  ];
  const acts = Object.entries(BOT_ACTS).flatMap(([a, m]) => m.tracks.map((t, i): [string, BotTrack] => [`${a}#${i}`, t]));

  it('keeps every new track a clean timeline, its loops seamless and its acts ending at rest', () => {
    for (const [name, t] of [...livelier, ...acts]) {
      expect(t.keys[0]![0], name).toBe(0);
      expect(t.keys.at(-1)![0], name).toBe(t.ms);
      for (let i = 1; i < t.keys.length; i++) expect(t.keys[i]![0], name).toBeGreaterThan(t.keys[i - 1]![0]);
      const pair = t.prop === 'translate' || t.prop === 'scale';
      for (const k of t.keys) expect(typeof k[1] === 'number', name).toBe(!pair);
    }
    for (const [name, t] of livelier) expect(t.keys[0]![1], name).toEqual(t.keys.at(-1)![1]);
    for (const [name, t] of acts) {
      const rest = t.prop === 'scale' || t.prop === 'opacity' ? 1 : 0;
      expect(sampleTrack(t, t.ms, false, 0), name).toBe(rest);
      expect(sampleTrack(t, t.ms, false, 1), name).toBe(rest);
    }
  });

  it('breathes slightly and calmly: under 2% taller, never rolling, each motion on its own layer', () => {
    const [sx, sy] = [Math.min(...over(BOT_BREATH[0]!, 0)), Math.max(...over(BOT_BREATH[0]!, 1))];
    expect(sy).toBeLessThan(1.02);
    expect(sx).toBeGreaterThan(0.98);
    for (const [name, t] of [...livelier.filter(([n]) => !BOT_PART_LOOPS[n.split('#')[0] as keyof typeof BOT_PART_LOOPS]), ...acts]) {
      expect(t.prop, name).not.toBe('rotate');
    }
    for (const t of [...BOT_BREATH, ...BOT_DOZE, ...Object.values(BOT_WORK_MOTION).flatMap((m) => m.body)]) expect(t.layer).toBe('body');
    for (const [, t] of acts) expect(t.layer).toBe('act');
    for (const ts of Object.values(BOT_PART_LOOPS)) for (const t of ts) expect(t.layer).toBe('part');
    for (const m of [{ body: BOT_BREATH }, { body: BOT_DOZE }, ...Object.values(BOT_WORK_MOTION), ...Object.values(BOT_ACTS).map((a) => ({ body: a.tracks }))]) {
      const keys = m.body.map((t) => `${t.layer}.${t.prop}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('tells what a tool step is about: reading, writing, browsing or running', () => {
    expect(botWorkKind(undefined)).toBeUndefined();
    expect(botWorkKind([text('hi')])).toBeUndefined();
    expect(botWorkKind([tool('read')])).toBe('read');
    expect(botWorkKind([tool('search')])).toBe('read');
    expect(botWorkKind([tool('edit')])).toBe('write');
    expect(botWorkKind([tool('delete')])).toBe('write');
    expect(botWorkKind([tool('execute')])).toBe('run');
    expect(botWorkKind([tool('fetch')])).toBe('browse');
    expect(botWorkKind([tool('computer')])).toBe('browse');
    expect(botWorkKind([tool('other', 'mcp__appubot__browser_open')])).toBe('browse');
    expect(botWorkKind([tool('other', 'WebSearch')])).toBe('browse');
    expect(botWorkKind([tool('other', 'Remember')])).toBe('read');
    expect(botWorkKind([tool('execute'), text('done'), tool('edit')])).toBe('write');
    for (const w of BOT_WORKS) expect(BOT_WORK_MOTION[w].body.length, w).toBeGreaterThan(0);
  });

  it('has every act, short enough to stay a gesture', () => {
    expect(Object.keys(BOT_ACTS).sort()).toEqual([...BOT_ACT_NAMES].sort());
    for (const a of BOT_ACT_NAMES) {
      expect(BOT_ACTS[a].ms, a).toBeLessThanOrEqual(2600);
      for (const b of BOT_ACTS[a].look?.beats ?? []) expect(Math.abs(b[1]), a).toBeLessThanOrEqual(20);
    }
    for (const a of BOT_CLICK_ACTS) expect(BOT_ACT_NAMES).toContain(a);
    expect(BOT_IDLE.doze).toBeGreaterThan(BOT_IDLE.yawn);
  });
});

describe('bot motion: busy in a list', () => {
  const kinds = Object.keys(BOT_BUSY) as BotBusy[];

  it('has a motion for every mood of a turn at work, and none for the others', () => {
    for (const m of moods) expect(!!botBusy(m), m).toBe(BOT_WORK_MOODS.includes(m));
    for (const w of BOT_WORKS) expect(botBusy('tool', w)).toBe(w);
    expect(botBusy('tool')).toBe('read');
  });

  it('comes round without a jump, each track fitting the longest one, one track for each property', () => {
    for (const b of kinds) {
      const ts = BOT_BUSY[b];
      expect(new Set(ts.map((t) => t.prop)).size, b).toBe(ts.length);
      for (const t of ts) {
        expect(t.layer, b).toBe('tilt');
        expect(busyMs(b) % t.ms, b).toBe(0);
        expect(t.keys[0]![1], b).toEqual(t.keys.at(-1)![1]);
        for (let i = 1; i < t.keys.length; i++) expect(t.keys[i]![0], b).toBeGreaterThan(t.keys[i - 1]![0]);
      }
    }
  });

  it('is seen in a row and stays calm: a pixel or more of the body at 36 px, never past 10 degrees', () => {
    for (const b of kinds) {
      const at = Array.from({ length: busyMs(b) / 20 }, (_, i) => busyAt(b, i * 20));
      const head = at.map((p) => p.y - 88 * p.sy + 88);
      const turns = at.map((p) => p.turn);
      const px = Math.max(Math.max(...head) - Math.min(...head), ((Math.max(...turns) - Math.min(...turns)) * Math.PI * 88) / 180) * 0.36;
      expect(px, b).toBeGreaterThan(1);
      expect(Math.max(...turns.map(Math.abs)), b).toBeLessThanOrEqual(10);
    }
  });

  it('goes further in a tab than in a row, and less far on a pinned tile', () => {
    expect(busyReach(36)).toBe(1);
    expect(busyReach(20)).toBeGreaterThan(1.3);
    expect(busyReach(56)).toBeLessThan(0.8);
    expect(busyAt('ponder', 1500, 1.5).turn).toBeCloseTo(-13.5);
  });
});
