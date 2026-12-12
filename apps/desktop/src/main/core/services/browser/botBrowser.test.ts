/**
 * A bot's own browser end to end on a real Chromium (the one on this computer, or APPUBOT_TEST_BROWSER): a page served
 * here, filled in, a file attached, sent, a download, a new tab, take control and hand back, and the move to the
 * person's own browser. Skipped where there is no browser.
 */
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrowserAction } from '@appubot/protocol';
import { BotBrowsers } from './botBrowser';
import { browserCandidates } from './chromium';

const binary = process.env.APPUBOT_TEST_BROWSER || browserCandidates()[0];

const PAGE = '<!doctype html><title>Shop</title><h1>Shop</h1>'
  + '<a href="/next" target="_blank">Next in a new tab</a> <a href="/file.txt" download>Get the file</a>'
  + '<form onsubmit="event.preventDefault(); const d = new FormData(this); document.getElementById(\'out\').textContent = \'Sent \' + d.get(\'email\') + \' \' + d.get(\'plan\') + \' \' + (d.get(\'doc\') && d.get(\'doc\').name);">'
  + '<label>Email <input name="email"></label><label>Plan <select name="plan"><option value="s">Starter</option><option value="p">Pro</option></select></label>'
  + '<label>File <input type="file" name="doc"></label><button>Send</button></form><p id="out"></p>';

// skipped on Windows CI runners, where Chrome at times starts slower than the app waits (AppuBot#257)
describe.skipIf(!binary || (process.platform === 'win32' && !!process.env.CI))('a bot\u2019s own browser', () => {
  let srv: Server;
  let origin: string;
  let data: string;
  let svc: BotBrowsers;
  const notes: { text: string }[] = [];
  const ref = (text: string, re: RegExp): string => /ref=(e\d+)/.exec(text.split('\n').find((l) => re.test(l)) ?? '')?.[1] ?? 'none';
  const act = (a: BrowserAction) => svc.act('b1', 't1', a);

  beforeAll(async () => {
    srv = createServer((req, res) => {
      if (req.url === '/file.txt') { res.setHeader('content-type', 'text/plain'); res.end('hello file'); return; }
      res.setHeader('content-type', 'text/html');
      res.end(req.url === '/next' ? '<title>Next</title><input aria-label="Search">' : PAGE);
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    origin = 'http://127.0.0.1:' + (srv.address() as { port: number }).port;
    data = mkdtempSync(join(tmpdir(), 'bot-browser-'));
    const bot = { id: 'b1', name: 'Ada', workspace: join(data, 'Ada'), computerUse: true };
    const ctx = {
      deps: {}, paths: { dataDir: data },
      log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      s: { bots: { get: () => bot }, chat: { appendPart: (_t: string, p: { text: string }) => { notes.push(p); return { messageId: 'm', partIndex: 0 }; } } },
      bus: { on: () => () => undefined },
    };
    svc = new BotBrowsers(ctx as never);
    svc.binaryPath = binary!;
    writeFileSync(join(data, 'cv.txt'), 'cv');
  });

  afterAll(async () => {
    await svc?.shutdown();
    srv?.close();
    rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('fills in a form, attaches a file and sends it', async () => {
    expect(svc.list()).toEqual([]);
    let r = await act({ do: 'open', url: origin + '/' });
    expect(r.ok, r.text).toBe(true);
    // devices offer its live view once it shows a page
    expect(svc.list()).toEqual([{ botId: 'b1', state: 'on' }]);
    expect(r.text).toContain('heading "Shop"');
    r = await act({ do: 'fill', fields: [{ ref: ref(r.text, /textbox "Email"/), value: 'a@b.co' }, { ref: ref(r.text, /combobox "Plan"/), value: 'Pro' }] });
    expect(r.ok).toBe(true);
    r = await act({ do: 'upload', ref: ref(r.text, /button "File"/), paths: [join(data, 'cv.txt')] });
    expect(r.ok).toBe(true);
    r = await act({ do: 'click', ref: ref(r.text, /button "Send"/) });
    expect(r.text).toContain('Sent a@b.co p cv.txt');
  }, 60_000);

  // another program on the computer (another person's bot on a team's computer) can't drive it or read its sign-ins
  it.skipIf(process.platform !== 'linux')('listens on no port: it is driven over its own pipes', () => {
    const listening = new Set<string>();
    for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
      for (const line of (existsSync(f) ? readFileSync(f, 'utf8') : '').split('\n').slice(1)) {
        const cols = line.trim().split(/\s+/);
        if (cols[3] === '0A') listening.add(cols[9]!);
      }
    }
    const browsers = readdirSync('/proc').filter((d) => /^\d+$/.test(d)).filter((pid) => {
      try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(data); } catch { return false; }
    });
    expect(browsers.length).toBeGreaterThan(0);
    for (const pid of browsers) {
      let fds: string[] = [];
      try { fds = readdirSync(`/proc/${pid}/fd`); } catch { continue; }
      for (const fd of fds) {
        let to = '';
        try { to = readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { continue; }
        const inode = /^socket:\[(\d+)\]$/.exec(to)?.[1];
        expect(inode && listening.has(inode), `process ${pid} listens on a port`).toBeFalsy();
      }
    }
  });

  it('saves downloads in the bot\u2019s folder and follows a new tab', async () => {
    let r = await act({ do: 'snapshot' });
    await act({ do: 'click', ref: ref(r.text, /link "Get the file"/) });
    const file = join(data, 'Ada', 'Downloads', 'file.txt');
    for (let i = 0; i < 50 && !existsSync(file); i++) await new Promise((ok) => setTimeout(ok, 100));
    r = await act({ do: 'downloads' });
    expect(r.text).toContain('file.txt');
    r = await act({ do: 'snapshot' });
    r = await act({ do: 'click', ref: ref(r.text, /link "Next in a new tab"/) });
    expect(r.text).toContain('textbox "Search"');
    r = await act({ do: 'tabs', action: 'list' });
    expect(r.text).toContain('Next');
  }, 60_000);

  it('waits while the person has control, then shows the page again, and moves a task to their own browser', async () => {
    const watcher = { id: 7, route: 'local', send: () => true };
    await svc.watch(watcher as never, 'b1', true);
    svc.control(watcher as never, 'b1', true, 'Sam');
    let done = false;
    const pending = act({ do: 'snapshot' }).then((r) => { done = true; return r; });
    await new Promise((ok) => setTimeout(ok, 300));
    expect(done).toBe(false);
    svc.control(watcher as never, 'b1', false, 'Sam');
    const after = await pending;
    expect(after.ok).toBe(false);
    expect(after.text).toContain('handed it back');
    expect(after.text).toContain('textbox "Search"');
    await act({ do: 'handoff', reason: 'Google refuses this browser', url: 'https://accounts.google.com' } as BrowserAction);
    expect(notes.at(-1)?.text).toContain('Google refuses this browser');
  }, 60_000);
});
