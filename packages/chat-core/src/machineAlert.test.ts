import { afterEach, describe, expect, it } from 'vitest';
import { LOCALES, addTranslations, setLocale } from './i18n';
import { TRANSLATIONS } from './i18n/translations';
import { machineAlertOf, machineAlertText, type MachinePart, type WhoseComputer } from './machineAlert';

const PARTS: MachinePart[] = ['cpu', 'memory', 'disk'];
const told = (title: string, more: object = {}) => machineAlertOf({ title, body: '', level: 'warning', ...more });
afterEach(() => setLocale('en'));

describe('a computer’s warning about itself', () => {
  it('says whose computer it is and what helps there', () => {
    expect(machineAlertText('memory', 97, 'here')).toEqual({ title: 'This computer’s memory (RAM) is 97% full', body: 'Close apps you don’t need here. You can turn this warning off in Settings › Notifications.' });
    expect(machineAlertText('memory', 97, 'cloud')).toEqual({ title: 'Your cloud computer’s memory (RAM) is 97% full', body: 'Ask a bot there to close what it doesn’t need. You can turn this warning off in Settings › Notifications.' });
    expect(machineAlertText('disk', 91, { name: 'Attic server' })).toEqual({ title: 'Attic server: disk 91% full', body: 'Delete files there that you don’t need. You can turn this warning off in Settings › Notifications.' });
  });

  it('does so in every language', () => {
    addTranslations(TRANSLATIONS);
    for (const { code } of LOCALES) {
      setLocale(code);
      for (const part of PARTS) {
        const of = (whose: WhoseComputer) => machineAlertText(part, 97, whose);
        const all = [of('here'), of('cloud'), of({ name: 'Attic' })];
        for (const a of all) { expect(a.title, code).toContain('97'); expect(a.title + a.body, code).not.toMatch(/[{}]/); }
        expect(new Set(all.map((a) => a.title)).size, code).toBe(3);
        expect(all[2]!.title, code).toContain('Attic');
        // closing apps here does nothing for a computer elsewhere
        expect(all[1]!.body, code).not.toBe(all[0]!.body);
        expect(all[2]!.body, code).toBe(all[1]!.body);
      }
    }
  });

  it('is known by its mark, and by the title of a core from before it', () => {
    expect(told('Whatever it says', { machine: { part: 'disk', percent: 91 } })).toEqual({ part: 'disk', percent: 91 });
    expect(told('CPU is at 99%')).toEqual({ part: 'cpu', percent: 99 });
    expect(told('Memory is 100% full')).toEqual({ part: 'memory', percent: 100 });
    expect(told('Disk is 92% full')).toEqual({ part: 'disk', percent: 92 });
  });

  it('is no other notice', () => {
    expect(told('The skill is too big to keep')).toBeNull();
    expect(told('Memory is 97% full of cats')).toBeNull();
    expect(told('Memory is 97% full', { body: 'Ada wrote this' })).toBeNull();
    expect(told('Memory is 97% full', { level: 'info' })).toBeNull();
  });
});
