import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FilePace, refusedResponse } from './filePace';

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

/** An address that may ask `limit` times in 10 seconds and is shut out for 10 more once it asked oftener, as the cloud's is. */
function cloud(limit = 60) {
  const s = { asked: [] as number[], refused: 0, going: 0, most: 0, until: 0, order: [] as number[] };
  const ask = (id: number) => async (): Promise<Response> => {
    const now = Date.now();
    s.asked.push(now); s.order.push(id);
    if (s.asked.filter((t) => now - t < 10_000).length > limit) s.until = now + 10_000;
    const no = now < s.until;
    if (no) s.refused++;
    s.most = Math.max(s.most, ++s.going);
    await new Promise((r) => setTimeout(r, 200));
    s.going--;
    return new Response(no ? 'error code: 1015' : `${id}`, { status: no ? 429 : 200 });
  };
  return { s, ask };
}

describe('the pace of the cloud’s files', () => {
  test('a chat of 100 pictures never asks often enough to be shut out, and every one comes', async () => {
    const { s, ask } = cloud();
    const pace = new FilePace();
    const all = Promise.all(Array.from({ length: 100 }, (_, i) => pace.run(ask(i), refusedResponse).then((r) => r.status)));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await all).toEqual(Array(100).fill(200));
    expect(s.refused).toBe(0);
    expect(s.most).toBe(6);
    for (const t of s.asked) expect(s.asked.filter((x) => x >= t && x < t + 10_000).length).toBeLessThanOrEqual(30);
  });

  test('the last one asked goes first among those that wait', async () => {
    const { s, ask } = cloud();
    const pace = new FilePace({ atOnce: 1 });
    for (let i = 0; i < 4; i++) void pace.run(ask(i), refusedResponse);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(s.order).toEqual([0, 3, 2, 1]);
  });

  test('one turned away because of another device is asked again after the wait, and the rest wait with it', async () => {
    const { s, ask } = cloud();
    s.until = Date.now() + 10_000;
    const pace = new FilePace({ atOnce: 2 });
    const all = Promise.all([1, 2, 3, 4].map((i) => pace.run(ask(i), refusedResponse).then((r) => r.text())));
    await vi.advanceTimersByTimeAsync(10_900);
    expect(s.asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await all).toEqual(['1', '2', '3', '4']);
    expect(s.refused).toBe(2);
  });

  test('it waits as long as the answer says', async () => {
    const pace = new FilePace();
    const answers = [new Response('', { status: 429, headers: { 'retry-after': '3' } }), new Response('ok')];
    const got = pace.run(async () => answers.shift()!, refusedResponse).then((r) => r.status);
    await vi.advanceTimersByTimeAsync(2_900);
    expect(answers).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await got).toBe(200);
  });

  test('turned away every time, it gives the answer back; any other failure comes at once', async () => {
    const pace = new FilePace({ tries: 2 });
    const no = pace.run(async () => new Response('', { status: 429 }), refusedResponse).then((r) => r.status);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await no).toBe(429);
    await vi.advanceTimersByTimeAsync(12_000);
    await expect(pace.run(async () => { throw new Error('offline'); }, refusedResponse)).rejects.toThrow('offline');
  });

  test('the cloud’s own 429 comes back at once, as it was, and holds nothing else up', async () => {
    const pace = new FilePace({ atOnce: 1 });
    let asked = 0;
    const own = { error: { code: 'rate_limited', message: 'You’ve uploaded a lot of files this hour. Try again in 60 minutes.' } };
    const upload = pace.run(async () => { asked++; return Response.json(own, { status: 429, headers: { 'retry-after': '3600' } }); }, refusedResponse);
    const picture = pace.run(async () => new Response('picture'), refusedResponse);
    await vi.advanceTimersByTimeAsync(0);
    const answer = await upload;
    expect(answer.status).toBe(429);
    expect(await answer.json()).toEqual(own);
    expect(asked).toBe(1);
    expect(await (await picture).text()).toBe('picture');
  });

  test('an address shut out waits and is asked again, never longer than a little while', async () => {
    const pace = new FilePace();
    const answers = [new Response('error code: 1015', { status: 429, headers: { 'retry-after': '3600' } }), new Response('picture')];
    const got = pace.run(async () => answers.shift()!, refusedResponse).then((r) => r.text());
    await vi.advanceTimersByTimeAsync(14_900);
    expect(answers).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await got).toBe('picture');
  });

  test('a page opened again, and another tab, count what was asked before', async () => {
    const { s, ask } = cloud();
    let kept: number[] = [];
    const tab = () => { const p = new FilePace(); p.share({ read: () => [...kept], write: (starts) => { kept = [...starts]; } }); return p; };
    const first = tab();
    for (let i = 0; i < 84; i++) void first.run(ask(i), refusedResponse);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.asked).toHaveLength(30);
    const again = tab();
    for (let i = 0; i < 84; i++) void again.run(ask(i), refusedResponse);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(s.refused).toBe(0);
    for (const t of s.asked) expect(s.asked.filter((x) => x >= t && x < t + 10_000).length).toBeLessThanOrEqual(30);
  });
});
