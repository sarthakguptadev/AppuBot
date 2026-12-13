import { describe, expect, it } from 'vitest';
import { REVEAL_COMMIT_GAP_MS, advanceReveal, extendsText, highlightCadenceMs, startReveal } from './reveal';

/** Runs a reveal at `fps` frames a second toward `length` text; the lengths it showed, and when. */
function play(length: number, fps = 60, from = 0, maxFrames = 2_000) {
  const r = startReveal(from);
  const shown: { at: number; count: number }[] = [];
  let showing = from;
  let frames = 0;
  for (let now = 1_000; frames < maxFrames; frames++, now += 1_000 / fps) {
    const step = advanceReveal(r, now, length, showing);
    if (step.show !== null) { showing = step.show; shown.push({ at: now, count: step.show }); }
    if (step.resting) break;
  }
  return { shown, frames, seconds: frames / fps };
}

describe('streaming text reveal', () => {
  it('shows a burst over several frames, only ever forward, and ends exactly on its last character', () => {
    const { shown } = play(400);
    expect(shown.length).toBeGreaterThan(4);
    expect(shown[0]!.count).toBeLessThan(400);
    expect(shown.at(-1)!.count).toBe(400);
    for (let i = 1; i < shown.length; i++) expect(shown[i]!.count).toBeGreaterThan(shown[i - 1]!.count);
  });

  it('catches up with a typical burst within about half a second, at 60 and 120 frames a second', () => {
    for (const fps of [60, 120]) {
      expect(play(120, fps).seconds).toBeLessThan(0.6);
      expect(play(400, fps).seconds).toBeLessThan(0.7);
    }
  });

  it('never flashes a huge paste in: it shows at most about 2,000 characters a second', () => {
    const { shown, seconds } = play(6_000, 60, 0, 10_000);
    expect(seconds).toBeGreaterThan(2.9);
    for (let i = 1; i < shown.length; i++) {
      const rate = (shown[i]!.count - shown[i - 1]!.count) / ((shown[i]!.at - shown[i - 1]!.at) / 1_000);
      expect(rate).toBeLessThan(2_000 * 1.05);
    }
  });

  it('asks for a re-render at most every 40ms, except the one that reaches the end', () => {
    const { shown } = play(3_000, 120, 0, 10_000);
    for (let i = 1; i < shown.length - 1; i++) expect(shown[i]!.at - shown[i - 1]!.at).toBeGreaterThanOrEqual(REVEAL_COMMIT_GAP_MS - 1e-6);
  });

  it('rests at once when nothing is behind, and when the text shrinks', () => {
    expect(advanceReveal(startReveal(50), 1_000, 50, 50)).toEqual({ show: null, resting: true });
    const r = startReveal(80);
    expect(advanceReveal(r, 1_000, 30, 80)).toEqual({ show: null, resting: true });
    expect(r.at).toBe(30);
  });

  it('treats a long pause between frames (a hidden window) as one short frame', () => {
    const r = startReveal(0);
    advanceReveal(r, 1_000, 1_000, 0);
    const step = advanceReveal(r, 61_000, 1_000, 0);
    expect(step.show).not.toBeNull();
    expect(step.show!).toBeLessThan(150);
  });

  it('carries on when more text arrives mid-reveal, without jumping', () => {
    const r = startReveal(0);
    let showing = 0;
    let now = 1_000;
    const counts: number[] = [];
    for (let f = 0; f < 120; f++, now += 1_000 / 60) {
      const length = f < 10 ? 100 : 300;
      const step = advanceReveal(r, now, length, showing);
      if (step.show !== null) { counts.push(step.show - showing); showing = step.show; }
      if (step.resting && length === 300) break;
    }
    expect(showing).toBe(300);
    expect(Math.max(...counts)).toBeLessThan(120);
  });
});

describe('extendsText', () => {
  it('is true only when the new text adds to the end of the old', () => {
    expect(extendsText('Hel', 'Hello')).toBe(true);
    expect(extendsText('Hello', 'Hello')).toBe(true);
    expect(extendsText('Hello', 'Help')).toBe(false);
    expect(extendsText('Hello', 'Hell')).toBe(false);
  });
});

describe('highlightCadenceMs', () => {
  it('highlights short streaming code blocks often and long ones up to once a second', () => {
    expect(highlightCadenceMs(0)).toBe(160);
    expect(highlightCadenceMs(500)).toBe(160);
    expect(highlightCadenceMs(8_000)).toBe(160);
    expect(highlightCadenceMs(44_000)).toBeGreaterThan(160);
    expect(highlightCadenceMs(44_000)).toBeLessThan(1_000);
    expect(highlightCadenceMs(80_000)).toBe(1_000);
    expect(highlightCadenceMs(200_000)).toBe(1_000);
  });
});
