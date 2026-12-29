/**
 * Hey Appu's helper on a real Windows desktop (CI's Windows runners; skipped elsewhere): a small window with a name
 * field, a password field and a button, read through the UI Automation reader and Cua's driver, acted on through the
 * helper, a saved item typed into the field of its kind only, and the global hook seeing Esc twice.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { silentLogger } from '../../../util';
import { CuaBackend } from '../../cuaBackend';
import type { HelperEvent } from '../contracts';
import { DesktopHeyAppuHelper } from './helper';
import { CuaCallError, type CuaCall, type DesktopHost } from './ports';
import { buildTable, type WalkedNode } from './table';
import { UIA_READER_PS, UiaReader } from './uia';

const win = process.platform === 'win32';
const POWERSHELL = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const FIXTURE = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Hey Appu fixture'; $f.Width = 520; $f.Height = 320; $f.StartPosition = 'Manual'; $f.Left = 200; $f.Top = 150; $f.TopMost = $true
$name = New-Object System.Windows.Forms.TextBox; $name.AccessibleName = 'User name'; $name.Left = 20; $name.Top = 20; $name.Width = 220
$pw = New-Object System.Windows.Forms.TextBox; $pw.UseSystemPasswordChar = $true; $pw.AccessibleName = 'Password'; $pw.Left = 20; $pw.Top = 60; $pw.Width = 220; $pw.Text = 'hunter2'
$b = New-Object System.Windows.Forms.Button; $b.Text = 'Sign in'; $b.Left = 20; $b.Top = 110; $b.Width = 120; $b.Height = 36
$b.Add_Click({ [Console]::Out.WriteLine('clicked'); [Console]::Out.Flush() })
$script:n = 0; $script:p = 0
$name.Add_TextChanged({ $script:n++; if ($script:n -eq 6) { [System.Threading.Thread]::Sleep(3000) }; [Console]::Out.WriteLine('name:' + $name.Text); [Console]::Out.Flush() })
$pw.Add_TextChanged({ $script:p++; if ($script:p -eq 6) { [System.Threading.Thread]::Sleep(3000) }; [Console]::Out.WriteLine('password:' + $pw.Text.Length); [Console]::Out.Flush() })
$f.Controls.AddRange(@($name, $pw, $b))
$f.Add_Shown({
  $f.Activate(); $f.ActiveControl = $pw
  $r = $pw.RectangleToScreen($pw.ClientRectangle); $br = $b.RectangleToScreen($b.ClientRectangle)
  $o = @{ hwnd = $f.Handle.ToInt64(); pid = $PID; pw = @{ x = $r.X; y = $r.Y; width = $r.Width; height = $r.Height }; button = @{ x = $br.X; y = $br.Y; width = $br.Width; height = $br.Height } } | ConvertTo-Json -Compress
  [Console]::Out.WriteLine($o); [Console]::Out.Flush()
})
[System.Windows.Forms.Application]::Run($f)
`;

interface Shown { hwnd: number; pid: number; pw: { x: number; y: number; width: number; height: number }; button: { x: number; y: number; width: number; height: number } }

describe.runIf(win)('Hey Appu on a real Windows desktop', () => {
  let dir = '';
  let fixture: ChildProcess;
  let shown: Shown;
  const lines: string[] = [];
  let reader: UiaReader;
  let cua: CuaCall;
  let driver: { callTool(n: string, a: string): Promise<{ text: string; isError: boolean; structuredJson?: string; errorCode?: string }> };
  const refusals: string[] = [];

  const said = async (want: string, ms = 15_000): Promise<void> => {
    const end = Date.now() + ms;
    while (Date.now() < end && !lines.includes(want)) await new Promise((r) => setTimeout(r, 50));
    expect(lines).toContain(want);
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'heyappu-e2e-'));
    writeFileSync(join(dir, 'fixture.ps1'), FIXTURE, 'utf8');
    writeFileSync(join(dir, 'reader.ps1'), UIA_READER_PS, 'utf8');
    fixture = spawn(POWERSHELL, ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', join(dir, 'fixture.ps1')], { stdio: ['ignore', 'pipe', 'inherit'] });
    shown = await new Promise<Shown>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the fixture window did not show')), 60_000);
      createInterface({ input: fixture.stdout! }).on('line', (line) => {
        lines.push(line.trim());
        if (line.startsWith('{')) { clearTimeout(timer); resolve(JSON.parse(line) as Shown); }
      });
    });
    reader = new UiaReader((exe, args) => spawn(exe, args, { stdio: ['pipe', 'pipe', 'inherit'] }), { exe: POWERSHELL, scriptPath: join(dir, 'reader.ps1'), startMs: 60_000 });
    const mod = (await import('@trycua/cua-driver')) as unknown as { CuaDriver: { create(o: { embedded: boolean }): { callTool(n: string, a: string): Promise<{ text: string; isError: boolean; structuredJson?: string; errorCode?: string }> } } };
    driver = mod.CuaDriver.create({ embedded: true });
    cua = async (name, args) => {
      const r = await driver.callTool(name, JSON.stringify(args));
      if (r.isError) { refusals.push(`${name} ${JSON.stringify(args)}: ${r.errorCode ?? ''} ${r.text}`); throw new CuaCallError(r.text, r.errorCode); }
      return { text: r.text, ...(r.structuredJson ? { structured: JSON.parse(r.structuredJson) as Record<string, unknown> } : {}) };
    };
  }, 120_000);

  afterAll(() => {
    reader?.stop();
    fixture?.kill();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('finds the password field\'s bounds, never its text, and reads processes', async () => {
    const rects = await reader.scan(shown.pid, 15_000);
    expect(rects).toHaveLength(1);
    const r = rects[0]!;
    // UI Automation's bounds include the field's border around its client area
    expect(r.x).toBeLessThanOrEqual(shown.pw.x);
    expect(r.y).toBeLessThanOrEqual(shown.pw.y);
    expect(r.x + r.width).toBeGreaterThanOrEqual(shown.pw.x + shown.pw.width);
    expect(r.x).toBeGreaterThan(shown.pw.x - 6);
    const p = await reader.process(shown.pid, 5_000);
    expect(p.elevated).toBe(false);
    expect(p.started).toBeGreaterThan(Date.now() - 10 * 60_000);
    const front = await reader.front(5_000);
    expect(front).toBeDefined();
    const focus = await reader.focus(5_000).catch(() => undefined);
    if (focus?.pid === shown.pid) {
      expect(focus.secure).toBe(true);
      expect(focus.name).toBe('');
      expect(JSON.stringify(focus)).not.toContain('hunter2');
    }
  }, 60_000);

  it('lists the window\'s controls without the password field', async () => {
    const st = await cua('get_window_state', { pid: shown.pid, window_id: shown.hwnd, full_output: true, include_screenshot: false, timeout_ms: 30_000 });
    expect(st.structured?.truncated, `the window was not read to the end: ${String(st.structured?.truncation_reason)}`).toBe(false);
    const nodes: WalkedNode[] = ((st.structured?.elements ?? []) as Record<string, unknown>[]).map((e) => {
      const f = e.frame as { x: number; y: number; w: number; h: number } | undefined;
      return {
        index: e.element_index as number, token: e.element_token as string, role: e.role as string, label: e.label as string, value: e.value,
        parent: e.parent_index as number | undefined, ...(f ? { rect: { x: f.x, y: f.y, width: f.w, height: f.h } } : {}),
      };
    });
    const secure = await reader.scan(shown.pid, 15_000);
    const { rows } = buildTable({ nodes, platform: 'windows', area: { x: 0, y: 0, width: 4000, height: 3000, pixelsWide: 4000, pixelsHigh: 3000 }, secure });
    expect(rows.some((r) => r.row.role === 'button' && r.row.label === 'Sign in')).toBe(true);
    expect(rows.some((r) => r.row.label === 'User name')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('hunter2');
    expect(rows.some((r) => r.row.label === 'Password')).toBe(false);
  }, 60_000);

  it('acts through the helper: a row walked again, a pixel of the window, typing into a field', async () => {
    const host: DesktopHost = {
      screen: {
        displays: () => [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }],
        pointer: () => ({ x: 5, y: 5 }),
        capture: async (_id, size) => ({ width: size.width, height: size.height, stride: size.width * 4, data: new Uint8Array(size.width * size.height * 4) }),
        encode: () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        toPoints: (r) => r,
        toPixels: (p) => p,
        copyImage: async () => undefined,
      },
      hooks: { available: async () => ({ ok: true }), start: async () => () => undefined },
    };
    const helper = new DesktopHeyAppuHelper({ platform: 'windows', host, cua: async () => cua, uia: reader, ownPids: [process.pid], tickMs: 100 });
    const events: HelperEvent[] = [];
    helper.on((e) => events.push(e));
    try {
      await helper.startTap('standard');
      await helper.startStream({ seeAppu: false, private: { pid: shown.pid, name: 'fixture' } });
      for (let i = 0; i < 300 && !events.some((e) => e.kind === 'frame'); i++) await new Promise((r) => setTimeout(r, 100));
      const frame = events.find((e) => e.kind === 'frame');
      expect(frame, JSON.stringify(events.filter((e) => e.kind !== 'frame'))).toBeDefined();
      const meta = (frame as Extract<HelperEvent, { kind: 'frame' }>).frame.meta;
      expect(meta.private).toBe(true);
      expect(meta.masked).toBeGreaterThanOrEqual(1);
      const app = { pid: shown.pid, name: 'fixture' };
      const table = await helper.elements(app, meta.seq);
      const button = table.rows.find((r) => r.label === 'Sign in')!;
      const name = table.rows.find((r) => r.label === 'User name')!;
      expect(button).toBeDefined();
      const base = { runId: 'r', turn: 0, index: 0, origin: 'planner' as const, frameSeq: meta.seq };
      const pressed = await helper.send({ cmd: { ...base, id: 'r.0.0', line: { verb: 'elPress', el: button.n }, raw: 'press' }, mode: 'background', gen: 0, app });
      expect(pressed, JSON.stringify({ pressed, refusals })).toMatchObject({ ok: true });
      await said('clicked');
      lines.length = 0;
      const at = { x: shown.button.x + shown.button.width / 2, y: shown.button.y + shown.button.height / 2 };
      const clicked = await helper.send({ cmd: { ...base, id: 'r.0.1', line: { verb: 'click', x: 0, y: 0, button: 'left', count: 1 }, raw: 'click' }, mode: 'background', gen: 0, app, at });
      expect(clicked, JSON.stringify({ clicked, refusals })).toMatchObject({ ok: true });
      await said('clicked');
      const typed = await helper.send({ cmd: { ...base, id: 'r.0.2', line: { verb: 'elType', el: name.n, text: 'maya' }, raw: 'type' }, mode: 'background', gen: 0, app });
      expect(typed, JSON.stringify({ typed, refusals })).toMatchObject({ ok: true });
      await said('name:maya');
    } finally {
      helper.close();
    }
  }, 180_000);

  it('types a saved item into the field of its kind only', async () => {
    const backend = new CuaBackend({ log: silentLogger, defaultDim: () => 2048, load: async () => ({ CuaDriver: { create: () => driver } }) as never, passwordRects: (pid) => reader.scan(pid, 15_000) });
    await backend.init();
    const at = { pid: shown.pid, windowId: shown.hwnd };
    const { geometry } = await backend.windowSnapshot({ ...at, maxElements: 300, maxWidth: 2048 });
    const all = [...geometry.elements].map(([token, e]) => ({ token, ...e }));
    const found = JSON.stringify(all.map((e) => [e.token, e.role, e.label, e.pt]));
    const name = all.find((e) => e.label === 'User name' && e.role === 'Edit')!;
    const password = all.find((e) => e.role === 'Edit' && e.token !== name?.token)!;
    expect(name, found).toBeDefined();
    expect(password, found).toBeDefined();
    expect([...await backend.passwordFields!(at.pid, at.windowId, [name, password])], found).toEqual([password.token]);
    const type = (e: typeof name, into: 'password' | 'field') => backend.act({ type: 'type', ...at, element: e.token, text: 'made-up-1234' }, { desktop: false, front: true, pt: e.pt, into });
    // typing stops when the window doesn't read a letter within 2 s, which a busy test machine can cause: that one refusal is tried again
    let held = 0;
    const typed = async (e: typeof name, into: 'password' | 'field') => {
      for (let left = 2; ; left--) {
        held = Number(lines.filter((l) => l.startsWith('password:')).at(-1)?.slice(9) ?? 7);
        try { return await type(e, into); } catch (err) { if (!left || !String(err).includes('text_delivery_stalled')) throw err; }
        await new Promise((r) => setTimeout(r, 3000));
      }
    };
    lines.length = 0;
    await expect(type(name, 'password')).rejects.toThrow('nothing was typed');
    await new Promise((r) => setTimeout(r, 500));
    expect(lines).toEqual([]);
    await typed(password, 'password');
    // over what it held, or after it (and after the one letter a stalled try can still land late)
    const full = () => ['password:12', `password:${held + 12}`, `password:${held + 13}`].includes(lines.at(-1) ?? '');
    for (let i = 0; i < 100 && !full(); i++) await new Promise((r) => setTimeout(r, 50));
    expect(full(), `${held} before, then ${lines.join(' ')}`).toBe(true);
    expect(lines.filter((l) => l.startsWith('name:'))).toEqual([]);
    const was = lines.length;
    await typed(name, 'field');
    for (let i = 0; i < 100 && !lines.at(-1)?.includes('made-up-1234'); i++) await new Promise((r) => setTimeout(r, 50));
    expect(lines.at(-1)).toMatch(/^name:.*made-up-1234/);
    expect(lines.slice(was).filter((l) => l.startsWith('password:'))).toEqual([]);
  }, 120_000);

  it('sees Esc pressed twice through the global hook', async () => {
    const mod = (await import('uiohook-napi')) as unknown as { uIOhook?: { on(e: string, f: (x: { keycode: number }) => void): void; start(): void; stop(): void }; default?: { uIOhook: { on(e: string, f: (x: { keycode: number }) => void): void; start(): void; stop(): void } } };
    const hook = mod.uIOhook ?? mod.default!.uIOhook;
    const seen: number[] = [];
    hook.on('keydown', (e) => seen.push(e.keycode));
    hook.start();
    try {
      await new Promise((r) => setTimeout(r, 500));
      const press = `Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, System.UIntPtr e);'
foreach ($i in 1..2) { [W.K]::keybd_event(0x1B, 0, 0, [UIntPtr]::Zero); [W.K]::keybd_event(0x1B, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 200 }`;
      const file = join(dir, 'esc.ps1');
      writeFileSync(file, press, 'utf8');
      await new Promise<void>((resolve) => spawn(POWERSHELL, ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { stdio: 'inherit' }).on('exit', () => resolve()));
      for (let i = 0; i < 40 && seen.filter((k) => k === 1).length < 2; i++) await new Promise((r) => setTimeout(r, 50));
      expect(seen.filter((k) => k === 1).length).toBeGreaterThanOrEqual(2);
    } finally {
      hook.stop();
    }
  }, 60_000);
});
