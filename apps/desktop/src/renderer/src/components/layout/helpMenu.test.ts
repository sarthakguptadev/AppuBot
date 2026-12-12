import { describe, expect, it, vi } from 'vitest';
import type { ReleaseNotes } from '@appubot/chat-core';
import type { MenuItem } from '../ui/Menu';
import { HELP_HEADLINE, HELP_RELEASES, helpMenuItems, problemReportMail, shortHeadline } from './helpMenu';

const note = (version: string, headline: string): ReleaseNotes => ({ version, headline, features: [] });
const releases = [note('2026.1205.1', 'Notes'), note('2026.1208.2', 'Newest'), note('2026.1207.1', 'Older'), note('2026.1208.1', 'Second')];

function menu() {
  const a = { releases, openRelease: vi.fn(), openAllReleases: vi.fn(), chat: vi.fn(), email: vi.fn(), report: vi.fn() };
  return { a, items: helpMenuItems(a) };
}

describe('the help menu', () => {
  it('opens What\'s new, names the latest releases newest first, each with its date, then every update', () => {
    const { a, items } = menu();
    const rows = items.slice(0, HELP_RELEASES + 2) as MenuItem[];
    expect(rows.slice(1, HELP_RELEASES + 1).map((s) => s.label)).toEqual(['Newest', 'Second', 'Older']);
    expect(rows[1]!.hint).toBeTruthy();
    rows[0]!.onSelect();
    expect(a.openRelease).toHaveBeenLastCalledWith();
    rows[2]!.onSelect();
    expect(a.openRelease).toHaveBeenLastCalledWith('2026.1208.1');
    rows[HELP_RELEASES + 1]!.onSelect();
    expect(a.openAllReleases).toHaveBeenCalled();
    expect(items[HELP_RELEASES + 2]).toBe('separator');
  });

  it('keeps the chat and email, and adds a problem report', () => {
    const { a, items } = menu();
    const rest = items.slice(HELP_RELEASES + 3) as MenuItem[];
    expect(rest).toHaveLength(3);
    rest.forEach((r) => r.onSelect());
    expect(a.chat).toHaveBeenCalled();
    expect(a.email).toHaveBeenCalled();
    expect(a.report).toHaveBeenCalled();
  });

  it('still offers What\'s new and every update with no releases to name', () => {
    const items = helpMenuItems({ releases: [], openRelease: () => {}, openAllReleases: () => {}, chat: () => {}, email: () => {}, report: () => {} });
    expect(items).toHaveLength(6);
    expect(items[2]).toBe('separator');
  });

  it('cuts a long headline at a word, and leaves a short one whole', () => {
    expect(shortHeadline('Drag bots')).toBe('Drag bots');
    const long = 'Drag bots into your order, and see every computer\'s bots work live';
    const cut = shortHeadline(long);
    expect(cut.length).toBeLessThanOrEqual(HELP_HEADLINE);
    expect(cut).toBe('Drag bots into your order…');
    expect(shortHeadline('x'.repeat(50))).toBe(`${'x'.repeat(HELP_HEADLINE - 1)}…`);
  });

  it('writes the problem report with the version and system', () => {
    const url = problemReportMail('help@example.com', '2026.1208.2', 'darwin');
    expect(url.startsWith('mailto:help@example.com?subject=AppuBot%20problem%20report&body=')).toBe(true);
    expect(decodeURIComponent(url.split('body=')[1]!)).toContain('AppuBot 2026.1208.2 · darwin');
  });
});
