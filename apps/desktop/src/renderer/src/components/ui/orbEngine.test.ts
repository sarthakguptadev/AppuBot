/**
 * The status orb (orbEngine.ts, StatusOrb.tsx): each state's look is its own (a swirl, an open ring, a check, a grey
 * square), done and stopped play their beats and come to rest, reduced motion shows a still frame, and where it can't
 * draw (this test DOM) it is an empty box of its size that only a loader announces.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ORB_TARGET, orbGoal, orbStill, orbsSupported } from './orbEngine';
import { StatusOrb } from './StatusOrb';

describe('status orb', () => {
  it('gives each state its own shape', () => {
    expect(ORB_TARGET.working.spin).toBeGreaterThan(1);
    expect(ORB_TARGET.waiting.hole).toBeGreaterThan(0.4);
    expect(ORB_TARGET.done.check).toBe(1);
    expect(ORB_TARGET.stopped.square).toBe(1);
    expect(ORB_TARGET.stopped.sat).toBeLessThan(0.2);
    for (const s of ['working', 'waiting', 'done'] as const) expect(ORB_TARGET[s].sat).toBe(1);
  });

  it('gathers in before the check draws, then comes to rest', () => {
    expect(orbGoal('done', 0.1)).toMatchObject({ spread: 0, check: 0 });
    expect(orbGoal('done', 0.1).scale).toBeLessThan(1);
    expect(orbGoal('done', 0.5).check).toBeGreaterThan(0.5);
    expect(orbGoal('done', 3)).toMatchObject({ check: 1, spin: 0, scale: 1 });
  });

  it('winds down before its square shows', () => {
    expect(orbGoal('stopped', 0.5).square).toBe(0);
    expect(orbGoal('stopped', 2)).toMatchObject({ square: 1, spin: 0 });
  });

  it('holds still under reduced motion', () => {
    for (const s of ['working', 'waiting', 'done', 'stopped'] as const) expect(orbStill(s)).toMatchObject({ spin: 0, breathe: 0, wob: 0 });
    expect(orbStill('done').check).toBe(1);
  });

  it('takes its own size without drawing where there is no canvas', () => {
    expect(orbsSupported()).toBe(false);
    const html = renderToStaticMarkup(createElement(StatusOrb, { state: 'working', size: 28 }));
    expect(html).toContain('width:28px;height:28px');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('<canvas');
    expect(renderToStaticMarkup(createElement(StatusOrb, { state: 'working', loading: true }))).toContain('role="status"');
  });
});
