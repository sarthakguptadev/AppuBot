import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOT_DOTS, BOT_EASE_CSS, BOT_MORPH, BOT_MOTION } from '@appubot/chat-core';
import { BOT_MOTION_CSS, botVariety } from './botAvatarMotion';

const rule = (selector: string) => {
  const at = BOT_MOTION_CSS.indexOf(`${selector}{`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return BOT_MOTION_CSS.slice(at + selector.length + 1, BOT_MOTION_CSS.indexOf('}', at));
};
const avatarCss = readFileSync(new URL('./botAvatar.css', import.meta.url), 'utf8');

describe('bot avatar motion CSS', () => {
  it('turns and scales every whole-body motion round the middle of the avatar, so it stays centred where it sits', () => {
    expect(avatarCss).toContain('.ab-bot :is(.ab-bot-joy, .ab-bot-body, .ab-bot-tilt) { transform-origin: 50px calc(var(--ab-cy, 50) * 1px); }');
    expect(avatarCss).not.toMatch(/\.ab-bot-(joy|body|tilt)[^{]*\{[^}]*50% 100%/);
  });

  it('leaves the face to the springs: no CSS turns, looks, blinks or 3D', () => {
    expect(BOT_MOTION_CSS).not.toMatch(/ab-bot-(look|eye|visor|ball|flat|gaze)|--ab-yaw|rotateY|data-moment|data-look/);
    expect(avatarCss).not.toMatch(/preserve-3d|perspective|@property/);
  });

  it('at rest only breathes (or dozes), on the body, and only on screen', () => {
    const rest = BOT_MOTION_CSS.split('}').filter((r) => r.includes("[data-mood='rest']") && r.includes('animation:'));
    expect(rest).toHaveLength(2);
    for (const r of rest) expect(r).toMatch(/^\n?\.ab-bot\[data-seen\]\[data-mood='rest'\](:not\(\[data-doze\]\)|\[data-doze\]) \.ab-bot-body\{animation:/);
  });

  it('runs every loop of its own (a tool step, a moving part) only on screen, and plays acts once', () => {
    for (const w of ['read', 'write', 'browse', 'run']) expect(rule(`.ab-bot[data-seen][data-mood='tool'][data-work='${w}'] .ab-bot-body`)).toContain('infinite');
    for (const p of ['ear-l', 'ear-r', 'antenna', 'petals', 'points']) expect(rule(`.ab-bot[data-seen] .ab-bot-part-${p}`)).toContain('--ab-beat');
    for (const a of ['appear', 'hop', 'sad', 'yawn']) {
      const r = rule(`.ab-bot[data-act='${a}'] .ab-bot-act`);
      expect(r).toContain('linear both');
      expect(r).not.toContain('infinite');
    }
    expect(avatarCss).toContain('.ab-bot .ab-bot-act { transform-origin: 50px calc(var(--ab-cy, 50) * 1px); }');
    expect(avatarCss).toContain('.ab-bot[data-watched]:not([data-seen]) :is(.ab-bot-body, .ab-bot-dot) { animation-play-state: paused !important; }');
  });

  it('runs every loop on transforms and opacity alone, so the compositor plays it off the main thread', () => {
    for (const block of BOT_MOTION_CSS.match(/@keyframes [^{]+\{(?:[^{}]*\{[^}]*\})*\}/g)!) {
      expect(block, block.slice(0, 60)).not.toMatch(/[{;]--ab-|clip-path|width|height|left|top/);
    }
  });

  it('collapses into the dots on the measured timeline and lights them left to right', () => {
    const dots = ".ab-bot:not([data-compact]):is([data-mood='thinking'],[data-mood='working'])";
    expect(rule(`${dots} .ab-bot-morph`)).toBe(`scale:${BOT_DOTS.scale};transition:scale ${4 * BOT_MOTION.settle}ms ${BOT_EASE_CSS} ${BOT_MORPH.collapse}ms`);
    expect(rule(`${dots} .ab-bot-dots`)).toBe(`opacity:1;transition:opacity 0s ${BOT_MORPH.sides[0]}ms`);
    expect(rule(`${dots} .ab-bot-mid`)).toBe(`opacity:1;transition:opacity 0s ${BOT_MORPH.lit}ms`);
    const delays = [0, 1, 2].map((d) => Number(/ab-bot-k-dot-0 1380ms linear (-?\d+)ms/.exec(rule(`${dots} .ab-bot-dot-${d}`))![1]));
    expect(delays).toEqual([BOT_MORPH.lit - 920, BOT_MORPH.lit - 460, BOT_MORPH.lit]);
  });

  it('never turns into dots in a small place', () => {
    const compact = ".ab-bot[data-compact]:is([data-mood='thinking'],[data-mood='working'])";
    expect(BOT_MOTION_CSS).not.toContain(`${compact} .ab-bot-morph`);
    expect(BOT_MOTION_CSS).not.toMatch(/\.ab-bot\[data-grow\] \.ab-bot-core/);
    expect(BOT_MOTION_CSS).toContain('.ab-bot:not([data-compact])[data-grow] .ab-bot-core{');
  });

  it('hops for attention from each bot\'s own point, and cheers once when done', () => {
    expect(rule(".ab-bot[data-mood='needs-you'] .ab-bot-body")).toContain('--ab-seed');
    expect(rule('.ab-bot[data-cheer] .ab-bot-joy')).toContain(`${BOT_MOTION.cheer}ms linear both`);
  });

  it('gives each bot its own tempo, from its seed', () => {
    expect(botVariety(0.2)).toEqual({ '--ab-seed': 0.2, '--ab-tempo': expect.any(Number), '--ab-beat': 0 });
    expect(botVariety(0.6)['--ab-beat']).toBe(0.5);
    for (const s of [0, 0.13, 0.5, 0.99, 1]) {
      const t = botVariety(s)['--ab-tempo'];
      expect(t).toBeGreaterThanOrEqual(0.88);
      expect(t).toBeLessThanOrEqual(1.12);
    }
  });
});
