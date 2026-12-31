import { describe, expect, it } from 'vitest';
import { LinuxFocus } from './cuaLinuxFocus';

/* Which field has the keyboard, read from `dbus-send`'s own answers. */

const A = 'org.a11y.atspi.';
const root = '/org/a11y/atspi/accessible/';
/** state words as the bus gives them: 0x980 is enabled, focusable, editable; 0x1000 focused; 0x2 active */
const states = (low: number): string => `   array [\n      uint32 ${low}\n      uint32 64\n   ]\n`;
const at = (path: string): string => `   struct {\n      :1.7      ${root}${path}   }\n`;

function bus(o: { list?: boolean; active?: boolean; focused?: boolean | 'given'; role?: string; name?: string; selection?: number[]; attributes?: string; chars?: string; gone?: boolean } = {}) {
  const calls: string[] = [];
  let given = false;
  const run = async (args: string[]): Promise<string> => {
    const [path, method, ...rest] = args.slice(args.findIndex((a) => a.startsWith('--dest=')) + 1) as [string, string, ...string[]];
    calls.push([path.replace(root, ''), method.replace(A, ''), ...rest].join(' '));
    if (method === 'org.a11y.Bus.GetAddress') return '   unix:path=/tmp/a11y,guid=1\n';
    expect(args[0]).toBe('--bus=unix:path=/tmp/a11y,guid=1');
    if (args.includes('--dest=org.a11y.atspi.Registry')) return `   array [\n      struct {\n         :1.3         ${root}root      }\n      struct {\n         :1.7         ${root}root      }\n   ]\n`;
    if (method.endsWith('GetConnectionUnixProcessID')) return `   uint32 ${rest[0] === 'string::1.7' ? 42 : 9}\n`;
    expect(args).toContain('--dest=:1.7');
    if (method === `${A}Accessible.GetChildren`) return `   array [\n      struct {\n         :1.7         ${root}1      }\n${o.list ? `      struct {\n         :1.7         ${root}2      }\n` : ''}   ]\n`;
    if (method === `${A}Component.GetAccessibleAtPoint`) return path.endsWith('/2') ? at('22') : path.endsWith('/1') && !o.list ? at('11') : at('null');
    if (method === `${A}Component.GrabFocus`) { given = true; return '   boolean true\n'; }
    if (method === `${A}Accessible.GetState` && o.gone) return states(0x40);
    if (method === `${A}Accessible.GetState`) return states(path.endsWith('/1') ? (o.active === false ? 0 : 2) : 0x980 | (o.focused === true || (o.focused === 'given' && given) ? 0x1000 : 0));
    if (method === `${A}Accessible.GetRoleName`) return `   ${o.role ?? 'password text'}\n`;
    if (rest[1] === 'string:Name') return `   variant       ${o.name ?? 'Password'}\n`;
    if (rest[1] === 'string:CharacterCount') { if (!o.chars) throw new Error('no text here'); return `   variant       int32 ${o.chars}\n`; }
    if (method === `${A}Text.GetSelection`) return `   int32 ${o.selection?.[0]}\n   int32 ${o.selection?.[1]}\n`;
    if (method === `${A}Accessible.GetAttributes`) return `   array [\n      dict entry(\n         ${o.attributes}      )\n   ]\n`;
    if (rest[1] === 'string:Parent') return `   variant ${at('1')}`;
    throw new Error(`not asked in this test: ${method}`);
  };
  return { focus: new LinuxFocus(run), calls };
}

describe('the field with the keyboard (Linux)', () => {
  it('names the element at a point when it has the keyboard', async () => {
    const b = bus({ focused: true });
    expect(await b.focus.at(42, { x: 215.4, y: 312 })).toEqual({ role: 'password text', name: 'Password', editable: true });
    expect(b.calls).toContain('1 Component.GetAccessibleAtPoint int32:215 int32:312 uint32:0');
    expect(b.calls.some((c) => c.includes('GrabFocus'))).toBe(false);
  });

  it('gives it the keyboard first when asked', async () => {
    expect(await bus({ focused: 'given' }).focus.at(42, { x: 1, y: 1 })).toBeUndefined();
    expect(await bus({ focused: 'given', role: 'entry', name: '' }).focus.at(42, { x: 1, y: 1 }, true)).toEqual({ role: 'entry', name: '', editable: true });
  });

  it('says of the element it named, without looking for it again, whether it still has the keyboard, what it holds and what more it takes', async () => {
    const o = { focused: true, active: true, selection: [2, 5], attributes: 'maxlength        8', chars: '12', gone: false };
    const b = bus(o);
    expect([await b.focus.still(), await b.focus.holds(), await b.focus.room()]).toEqual([undefined, undefined, { selected: 0 }]);
    await b.focus.at(42, { x: 1, y: 1 });
    const looked = b.calls.length;
    expect(await b.focus.still()).toEqual({ role: 'password text', name: 'Password', editable: true });
    expect(await b.focus.holds()).toBe(12);
    expect(await b.focus.room()).toEqual({ selected: 3, most: 8 });
    expect(b.calls.slice(looked).filter((c) => /GetChildren|GetAccessibleAtPoint|GrabFocus/.test(c))).toEqual([]);
    Object.assign(o, { selection: [0, 0], attributes: 'id        p', chars: undefined });
    expect([await b.focus.holds(), await b.focus.room()]).toEqual([undefined, { selected: 0 }]);
    o.active = false;
    expect(await b.focus.still()).toBeUndefined();
    Object.assign(o, { active: true, focused: false });
    expect(await b.focus.still()).toBeUndefined();
    o.gone = true;
    expect(await b.focus.holds()).toBe('gone');
  });

  it('says when a list of the app’s own is over it', async () => {
    expect(await bus({ list: true }).focus.at(42, { x: 1, y: 1 }, true)).toBe('covered');
  });

  it('names nothing in a window that is not the active one, or another app', async () => {
    expect(await bus({ focused: true, active: false }).focus.at(42, { x: 1, y: 1 })).toBeUndefined();
    expect(await bus({ focused: true }).focus.at(43, { x: 1, y: 1 })).toBeUndefined();
  });
});
