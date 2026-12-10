import { describe, expect, it } from 'vitest';
import { BOT_BODY, botAvatarLook } from './botAvatar';
import {
  BOT_BEATS, BOT_BLINK_MS, BOT_FACE_REST, BOT_LEAD, BotRig, beatAt, botBlink, botBoxPath, botFace, botFaceGeo, botPose, botRigState, botRigStep, botTicker,
} from './botRig';
import type { BotShape } from '@appubot/protocol';

const SHAPES = Object.keys(BOT_BODY) as BotShape[];
const run = (rig: BotRig, from: number, to: number, each?: (t: number) => void) => {
  for (let t = from; t <= to; t += 1000 / 60) { each?.(t); rig.step(t); }
};

describe('the face on its sphere', () => {
  it('facing you, it is exactly the flat drawing', () => {
    for (const shape of SHAPES) {
      const look = botAvatarLook(shape, '#ff7a1f');
      const v = botFace(botFaceGeo(look), BOT_FACE_REST);
      expect(v.visor.x0).toBeCloseTo(look.visor.x, 6);
      expect(v.visor.x1).toBeCloseTo(look.visor.x + look.visor.w, 6);
      expect(v.visor.y0).toBeCloseTo(look.visor.y, 6);
      expect(v.eyes[0].x0).toBeCloseTo(look.eyes[0].x, 6);
      expect(v.eyes[1].x1).toBeCloseTo(look.eyes[1].x + look.eyes[1].w, 6);
      expect(v.eyes[0].y1 - v.eyes[0].y0).toBeCloseTo(look.eyes[0].h, 6);
    }
  });

  it('turned, the visor slides toward the edge and narrows there, the eyes stay inside it, and it stays level', () => {
    for (const shape of SHAPES) {
      const look = botAvatarLook(shape, '#ff7a1f');
      const g = botFaceGeo(look);
      const flat = botFace(g, BOT_FACE_REST);
      const v = botFace(g, { ...BOT_FACE_REST, yaw: 20, gx: 5 });
      expect(v.visor.x0).toBeGreaterThan(flat.visor.x0);
      expect(v.visor.x1 - v.visor.x0).toBeLessThan(flat.visor.x1 - flat.visor.x0);
      // the far end narrows, the near end widens
      expect(v.visor.rr).toBeLessThan(flat.visor.rr);
      expect(v.visor.rl).toBeGreaterThan(flat.visor.rl);
      expect(v.visor.y0).toBeCloseTo(flat.visor.y0, 6);
      for (const e of v.eyes) {
        expect(e.x0).toBeGreaterThan(v.visor.x0);
        expect(e.x1).toBeLessThan(v.visor.x1);
      }
      // never past the sphere's edge, which sits inside the body
      expect(v.visor.x1).toBeLessThanOrEqual(g.cx + g.r + 1e-9);
    }
  });

  it('turns are capped so the far end never goes round the back', () => {
    for (const shape of SHAPES) {
      const g = botFaceGeo(botAvatarLook(shape, '#ff7a1f'));
      const a = botFace(g, { ...BOT_FACE_REST, yaw: 90 });
      const b = botFace(g, { ...BOT_FACE_REST, yaw: g.yaw });
      expect(a.visor.x1).toBeCloseTo(b.visor.x1, 6);
      expect(Math.asin(Math.min(1, (b.visor.x1 - g.cx) / g.r)) * 180 / Math.PI).toBeLessThanOrEqual(85);
    }
  });

  it('draws boxes as closed paths with no NaN', () => {
    const g = botFaceGeo(botAvatarLook('circle', '#ff7a1f'));
    for (const p of [BOT_FACE_REST, { ...BOT_FACE_REST, yaw: 28, pitch: -12, blink: 1 }, { ...BOT_FACE_REST, happy: 1 }]) {
      const v = botFace(g, p);
      for (const d of [botBoxPath(v.visor), ...v.eyes.map(botBoxPath)]) {
        expect(d).toMatch(/^M.*Z$/);
        expect(d).not.toContain('NaN');
      }
    }
  });
});

describe('the rig', () => {
  it('a blink closes and opens in BOT_BLINK_MS', () => {
    expect(botBlink(0)).toBe(0);
    expect(botBlink(90)).toBe(1);
    expect(botBlink(BOT_BLINK_MS)).toBe(0);
    expect(botBlink(BOT_BLINK_MS - 20)).toBeGreaterThan(0);
  });

  it('eases into a mood with no jump, settles, and then holds still', () => {
    const rig = new BotRig(0.3);
    rig.settle('rest', false, 0);
    expect(rig.still).toBe(true);
    rig.setMood('typing', false, 0);
    let last = rig.step(0).yaw;
    let maxStep = 0;
    run(rig, 16, 3000, (t) => { const y = rig.step(t).yaw; maxStep = Math.max(maxStep, Math.abs(y - last)); last = y; });
    expect(last).toBeCloseTo(botPose('typing').yaw, 0);
    expect(maxStep).toBeLessThan(2);
    rig.setMood('rest', false, 3000);
    run(rig, 3000, 6000);
    expect(rig.still).toBe(true);
  });

  it('calm: the head never overshoots a turn by more than a little', () => {
    const rig = new BotRig(0.5);
    rig.settle('rest', false, 0);
    rig.setMood('typing', false, 0);
    let top = 0;
    run(rig, 0, 3000, (t) => { top = Math.max(top, rig.step(t).yaw); });
    expect(top).toBeLessThan(botPose('typing').yaw * 1.06);
  });

  it('the eyes lead and the head follows', () => {
    const b = BOT_BEATS.tool;
    const t = b.beats[1]![0] + BOT_LEAD / 2;
    expect(beatAt(b, t, true, 0)).toBe(b.beats[1]);
    expect(beatAt(b, t, true, BOT_LEAD)).toBe(b.beats[0]);
  });

  it('blinks on its own while it works, each avatar on its own clock, the same every run', () => {
    const blinks = (seed: number) => {
      const s = botRigState(seed);
      const at: number[] = [];
      s.mood = 'rest';
      for (let t = 0; t < 30000; t += 1000 / 60) {
        if (t === 0) { s.mood = 'tool'; s.since = 0; s.nextBlink = 1000; }
        if (botRigStep(s, t).blink === 0 && s.blinkAt === t) at.push(t);
      }
      return at;
    };
    expect(blinks(0.2).length).toBeGreaterThan(4);
    expect(blinks(0.2)).toEqual(blinks(0.2));
    expect(blinks(0.2)).not.toEqual(blinks(0.7));
  });

  it('a glance turns the head and comes back', () => {
    const rig = new BotRig(0.1);
    rig.settle('rest', false, 0);
    rig.moment('glance-r', 0);
    let top = 0;
    run(rig, 0, 3500, (t) => { top = Math.max(top, rig.step(t).yaw); });
    expect(top).toBeGreaterThan(10);
    expect(rig.still).toBe(true);
  });

  it('the ticker steps only avatars that move, and lets them sleep', () => {
    let queued: ((now: number) => void) | null = null;
    let clock = 0;
    const tk = botTicker((cb) => { queued = cb; }, () => clock);
    const rig = new BotRig(0.4);
    rig.settle('rest', false, 0);
    let draws = 0;
    const sink = { rig, geo: botFaceGeo(botAvatarLook('circle', '#fff')), draw: () => { draws++; } };
    rig.moment('blink', 0);
    tk.wake(sink);
    for (let i = 0; i < 120 && queued; i++) { const q: (now: number) => void = queued; queued = null; clock += 16; q(clock); }
    expect(draws).toBeGreaterThan(5);
    expect(queued).toBe(null);
  });
});

describe('the rig: livelier', () => {
  it('plays an act on the face and then holds still again', () => {
    const rig = new BotRig(0.4);
    rig.settle('rest', false, 0);
    rig.act('sad', 100);
    expect(rig.still).toBe(false);
    let closed = 0;
    let down = 0;
    run(rig, 100, 1600, (t) => { const p = rig.step(t); closed = Math.max(closed, p.blink); down = Math.max(down, p.gy); });
    expect(closed).toBeGreaterThan(0.25);
    expect(down).toBeGreaterThan(1);
    run(rig, 1600, 6000);
    expect(rig.still).toBe(true);
    expect(rig.step(6000).blink).toBe(0);
  });

  it('shows happy eyes for a happy act, and looks as its kind of tool step does', () => {
    const rig = new BotRig(0.1);
    rig.settle('rest', false, 0);
    rig.act('love', 0);
    let happy = 0;
    run(rig, 0, 900, (t) => { happy = Math.max(happy, rig.step(t).happy); });
    expect(happy).toBeGreaterThan(0.8);
    const run2 = new BotRig(0.1);
    run2.setWork('run');
    run2.settle('tool', false, 0);
    expect(run2.step(0).sy).toBeLessThan(0.9);
  });

  it('dozes with its eyes nearly shut, settles still, and wakes', () => {
    const rig = new BotRig(0.2);
    rig.settle('rest', false, 0);
    rig.setDoze(true);
    run(rig, 0, 4000);
    expect(rig.step(4000).blink).toBeGreaterThan(0.8);
    expect(rig.still).toBe(true);
    rig.setDoze(false);
    run(rig, 4000, 8000);
    expect(rig.step(8000).blink).toBe(0);
  });
});
