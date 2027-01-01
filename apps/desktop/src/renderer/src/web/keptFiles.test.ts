/** What this browser keeps of a person's chats besides their words (web/keptFiles.ts): whose it is, how much, and when it goes. */
import { beforeEach, expect, it, vi } from 'vitest';

const kv = new Map<string, unknown>();
let broken = false;
let mine = true;
vi.mock('./ownStorage', () => ({ storageIsMine: () => mine, pagePerson: () => null }));
vi.mock('./webNative', () => ({
  kvGet: async (k: string) => { if (broken) throw new Error('blocked'); return structuredClone(kv.get(k)); },
  kvChange: async (k: string, edit: (was: unknown) => Record<string, unknown>) => {
    if (broken) throw new Error('blocked');
    for (const [key, v] of Object.entries(edit(structuredClone(kv.get(k))))) { if (v === undefined) kv.delete(key); else kv.set(key, structuredClone(v)); }
  },
}));
const { KEPT_MAX, KEPT_ONE_MAX, KeptFiles } = await import('./keptFiles');

const page = (data: string | Uint8Array = '<p>hi</p>') => ({ data, type: 'text/html', checkedAt: 1 });
const of = (account: string | null) => { const k = new KeptFiles(() => 'https://x.test/frame'); k.account = account; return k; };
beforeEach(() => { kv.clear(); broken = false; mine = true; vi.useFakeTimers(); vi.setSystemTime(1_000); });

it('gives a file back to the account it is kept for and no other', async () => {
  await of('ada').save('own', 'file_1', page());
  expect(await of('ada').read('own', 'file_1')).toEqual(page());
  expect(await of('bob').read('own', 'file_1')).toBeNull();
  expect(await of(null).read('own', 'file_1')).toBeNull();
  expect(await of('ada').read('team-t', 'file_1')).toBeNull();
  // every key is under the prefix a sign-out clears
  expect([...kv.keys()].every((k) => k.startsWith('page:ada'))).toBe(true);
});

it('keeps and shows nothing once the page’s person is gone', async () => {
  const k = of('ada');
  await k.save('own', 'file_1', page());
  mine = false;
  expect(await k.read('own', 'file_1')).toBeNull();
  await k.save('own', 'file_2', page());
  expect(kv.has('page:ada:own:file_2')).toBe(false);
});

it('stays under its limit, the longest unseen out first', async () => {
  const k = of('ada');
  const big = (): Uint8Array => new Uint8Array(KEPT_ONE_MAX);
  const fits = Math.floor(KEPT_MAX / KEPT_ONE_MAX);
  for (let i = 0; i < fits; i++) { vi.setSystemTime(1_000 + i); await k.save('own', `file_${i}`, page(big())); }
  // the first one is seen again on a later visit: the second is the oldest now
  vi.setSystemTime(5_000);
  await of('ada').read('own', 'file_0');
  vi.setSystemTime(6_000);
  await k.save('own', 'file_new', page(big()));
  expect(['file_0', 'file_1', 'file_2', 'file_new'].map((id) => kv.has(`page:ada:own:${id}`))).toEqual([true, false, true, true]);
  await k.save('own', 'file_huge', page(new Uint8Array(KEPT_ONE_MAX + 1)));
  expect(kv.has('page:ada:own:file_huge')).toBe(false);
});

it('lets go of what the saved chats no longer mention, of a deleted file, and of a cloud the person left', async () => {
  const k = of('ada');
  for (const [c, id] of [['own', 'file_1'], ['own', 'file_2'], ['team-t', 'file_3'], ['team-t', 'file_4']] as const) await k.save(c, id, page());
  await k.follow('own', '{"convo":{"thr":{"messages":[{"file":{"id":"file_1"}}]}}}');
  expect([...kv.keys()].sort()).toEqual(['page:ada', 'page:ada:own:file_1', 'page:ada:team-t:file_3', 'page:ada:team-t:file_4']);
  await k.forget('team-t', ['file_4']);
  await k.only((computer) => computer === 'own');
  expect([...kv.keys()].sort()).toEqual(['page:ada', 'page:ada:own:file_1']);
  await k.follow('own', '');
  expect(kv.size).toBe(0);
});

it('is as if nothing were kept when storage is blocked or holds something else', async () => {
  kv.set('page:ada:own:file_1', { data: 7 });
  expect(await of('ada').read('own', 'file_1')).toBeNull();
  broken = true;
  const k = of('ada');
  await expect(k.save('own', 'file_1', page())).resolves.toBeUndefined();
  expect(await k.read('own', 'file_1')).toBeNull();
});
