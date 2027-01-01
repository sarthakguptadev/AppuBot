// A computer's warning about its own memory, processor or disk names the computer on screen, whichever core sent it.
import { beforeEach, expect, it, vi } from 'vitest';

(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } };

const { applyEvent } = await import('./events');
// the window's start tells the events whose computer is on screen
await import('./boot');
const { APP_SPOT, resetSaid, spotShown, useSaid } = await import('./said');
const { useCloudLink } = await import('../features/cloud/cloudClient');
const { useCloud } = await import('../features/cloud/cloudAccount');

const said = () => useSaid.getState().list.map((x) => [x.title, x.body]);
const tell = (more: object) => applyEvent('notification', { id: `n${Math.random()}`, title: '', body: '', level: 'warning', ts: 5, ...more } as never);
/** the same warning from a core of today and from one before it */
const now = { title: 'Your cloud computer’s memory (RAM) is 97% full', body: 'Sent', machine: { part: 'memory', percent: 97 } };
const before = { title: 'Memory is 97% full' };
const onScreen = (team?: string) => useCloudLink.setState({ computer: 'cloud', team });
const HERE = 'Close apps you don’t need here. You can turn this warning off in Settings › Notifications.';
const THERE = 'Ask a bot there to close what it doesn’t need. You can turn this warning off in Settings › Notifications.';

beforeEach(() => {
  vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true, querySelector: () => null });
  resetSaid(); spotShown(APP_SPOT, 'app');
  useCloudLink.setState({ computer: 'local', team: undefined });
  useCloud.setState({ view: { signedIn: true, servers: { included: 1, used: 1 }, computers: [{ id: 'srv1', kind: 'server', name: 'Attic server' }, { id: 'ws2', kind: 'cloud', name: 'Build box' }], teams: [{ team: { id: 'tm1', name: 'Acme' } }] } as never });
});

it.each([['a core of today', now], ['a core from before', before]])('names the computer on screen: %s', (_, n) => {
  const cases: [() => void, string, string][] = [
    [() => undefined, 'This computer’s memory (RAM) is 97% full', HERE],
    [() => onScreen(), 'Your cloud computer’s memory (RAM) is 97% full', THERE],
    [() => onScreen('c:ws2'), 'Build box: memory (RAM) 97% full', THERE],
    [() => onScreen('tm1'), 'Acme Cloud Computer: memory (RAM) 97% full', THERE],
    [() => onScreen('s:srv1'), 'Attic server: memory (RAM) 97% full', THERE],
  ];
  for (const [go, title, body] of cases) { resetSaid(); spotShown(APP_SPOT, 'app'); go(); tell(n); expect(said()).toEqual([[title, body]]); }
});

it('leaves the words as they came from a server the account doesn’t list, and every other warning', () => {
  onScreen('s:gone');
  tell({ ...now, title: 'Attic: memory (RAM) 97% full' });
  expect(said()).toEqual([['Attic: memory (RAM) 97% full', 'Sent']]);
  resetSaid(); spotShown(APP_SPOT, 'app');
  onScreen();
  tell({ title: 'The skill is too big to keep' });
  expect(said()[0]![0]).toBe('The skill is too big to keep');
});
