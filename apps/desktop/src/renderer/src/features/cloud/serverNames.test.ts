/** A person's own server is called by its name in sentences and on its screen's title: it is no team. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const view = { signedIn: true, paired: false, teams: [{ team: { id: 'team_1', name: 'Acme' } }], computers: [{ id: 'srv_1', name: 'Hetzner box', kind: 'server' }, { id: 'cmp_2', name: 'Research' }] };
const link = vi.hoisted(() => ({ computer: 'cloud', team: undefined as string | undefined }));
vi.mock('./cloudAccount', () => ({ useCloud: (f: (s: unknown) => unknown) => f({ view }) }));
vi.mock('./cloudClient', () => ({ useCloudLink: (f: (s: unknown) => unknown) => f(link) }));

const { useThisComputer } = await import('./thisComputer');
const { targetName } = await import('./cloudView');

it('names what is on screen', () => {
  const names = (team?: string) => {
    link.team = team;
    let name = '';
    renderToStaticMarkup(createElement(function Read() { name = useThisComputer().name; return null; }));
    return [name, targetName(view as never, team)];
  };
  expect(names('s:srv_1')).toEqual(['Hetzner box', 'Hetzner box']);
  expect(names('team_1')).toEqual(['Acme Cloud Computer', 'Acme Cloud Computer']);
});
