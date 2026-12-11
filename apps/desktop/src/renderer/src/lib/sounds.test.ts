import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tones: { type: string; from: number }[] = [];

class FakeContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  resume = vi.fn();
  createOscillator() {
    const osc = { type: '', frequency: { setValueAtTime: (v: number) => tones.push({ type: osc.type, from: v }), exponentialRampToValueAtTime: vi.fn() }, connect: (g: unknown) => g, start: vi.fn(), stop: vi.fn() };
    return osc;
  }
  createGain() {
    const gain = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: (d: unknown) => d };
    return gain;
  }
}

describe('interface sounds', () => {
  beforeEach(() => {
    tones.length = 0;
    vi.resetModules();
    vi.stubGlobal('AudioContext', FakeContext);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stays quiet until sounds are turned on, and plays the preview anyway', async () => {
    const { playSound } = await import('./sounds');
    playSound('select');
    playSound('error');
    expect(tones).toHaveLength(0);
    playSound('select', true);
    expect(tones.length).toBeGreaterThan(0);
  });

  it('plays a high tick on a choice and a lower fall on an error, once within 60 ms', async () => {
    vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'appubot:sounds' ? '1' : null), setItem: vi.fn(), removeItem: vi.fn() });
    const { playSound } = await import('./sounds');
    playSound('select');
    playSound('select');
    const tick = tones.length;
    expect(tones[0]!.from).toBeGreaterThan(1000);
    playSound('error');
    expect(tones.slice(tick).every((t) => t.from < 500)).toBe(true);
    expect(tick).toBe(2);
  });
});
