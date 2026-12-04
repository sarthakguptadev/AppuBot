/**
 * Dev-only: a bot's own browser in the mock gateway. `?browser=on` starts the selected bot's browser open on a sign-in
 * page (`busy`: the bot is typing in it; `control`: this window holds it; `other`: someone else does;
 * `unavailable`: no browser can run here; `blank`: running on a blank tab, which offers no live view); without it the
 * browser is closed and the panel has no Browser tab.
 */
import type { BrowserView } from '@appubot/protocol';
import type { Handlers } from './mockHandlers';
import type { MockGateway } from './MockGateway';

type BrowserHandlers = Pick<Handlers, 'browser.act' | 'browser.status' | 'browser.watch' | 'browser.control' | 'browser.input' | 'browser.close'>;

const option = (): string | null => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('browser'));

/** A sign-in page drawn on a canvas, as the browser's picture (1280 × 800 CSS px). */
function pagePicture(typed: string): string {
  if (typeof document === 'undefined') return '';
  const c = document.createElement('canvas');
  c.width = 1280; c.height = 800;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f6f7f9'; g.fillRect(0, 0, 1280, 800);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1280, 64);
  g.fillStyle = '#e4e6ea'; g.fillRect(0, 64, 1280, 1);
  g.fillStyle = '#1f6feb'; g.beginPath(); g.arc(48, 32, 14, 0, Math.PI * 2); g.fill();
  g.font = '600 20px system-ui, sans-serif'; g.fillStyle = '#16181d'; g.fillText('Northwind', 72, 39);
  g.font = '15px system-ui, sans-serif'; g.fillStyle = '#5b616e';
  ['Pricing', 'Docs', 'Blog'].forEach((w, i) => g.fillText(w, 980 + i * 90, 38));
  const x = 440, y = 150, w = 400, h = 420;
  g.fillStyle = '#ffffff'; g.strokeStyle = '#e4e6ea'; g.lineWidth = 1;
  g.beginPath(); g.roundRect(x, y, w, h, 14); g.fill(); g.stroke();
  g.font = '600 26px system-ui, sans-serif'; g.fillStyle = '#16181d'; g.fillText('Sign in to Northwind', x + 40, y + 70);
  g.font = '15px system-ui, sans-serif'; g.fillStyle = '#5b616e'; g.fillText('Use your work email to continue.', x + 40, y + 100);
  const field = (top: number, label: string, value: string, focus = false) => {
    g.font = '500 14px system-ui, sans-serif'; g.fillStyle = '#2b2f36'; g.fillText(label, x + 40, top);
    g.fillStyle = '#ffffff'; g.strokeStyle = focus ? '#1f6feb' : '#d4d7dd'; g.lineWidth = focus ? 2 : 1;
    g.beginPath(); g.roundRect(x + 40, top + 10, w - 80, 44, 8); g.fill(); g.stroke();
    g.font = '15px system-ui, sans-serif'; g.fillStyle = '#16181d'; g.fillText(value, x + 54, top + 38);
  };
  field(y + 150, 'Email', typed, typed.length > 0 && typed.length < 18);
  field(y + 240, 'Password', '');
  g.fillStyle = '#1f6feb'; g.beginPath(); g.roundRect(x + 40, y + 330, w - 80, 46, 8); g.fill();
  g.font = '600 15px system-ui, sans-serif'; g.fillStyle = '#ffffff'; g.fillText('Continue', x + w / 2 - 30, y + 359);
  return c.toDataURL('image/jpeg', 0.88).split(',')[1] ?? '';
}

export function createBrowserHandlers(g: MockGateway): BrowserHandlers {
  const opt = option();
  const views = new Map<string, BrowserView>();
  const tabs = [
    { id: 't1', title: 'Sign in · Northwind', url: 'https://app.northwind.example/login', active: true },
    { id: 't2', title: 'Northwind pricing', url: 'https://northwind.example/pricing', active: false },
  ];
  const view = (botId: string): BrowserView => {
    let v = views.get(botId);
    if (!v) {
      const on = opt === 'on' || opt === 'busy' || opt === 'control' || opt === 'other';
      v = {
        botId,
        state: opt === 'unavailable' ? 'unavailable' : on || opt === 'blank' ? 'on' : 'off',
        ...(opt === 'unavailable' ? { why: 'Install Chrome or Chromium' } : {}),
        tabs: on ? tabs : opt === 'blank' ? [{ id: 't0', title: '', url: 'about:blank', active: true }] : [],
        control: opt === 'control' ? { name: 'This Mac', since: Date.now() } : opt === 'other' ? { name: 'Sarthak’s iPhone', since: Date.now() } : null,
        ...(opt === 'control' ? { mine: true } : opt === 'other' ? { mine: false } : {}),
        busy: opt === 'busy',
        ...(opt === 'busy' ? { last: 'Typing' } : {}),
      };
      views.set(botId, v);
    }
    return v;
  };
  const put = (v: BrowserView) => {
    views.set(v.botId, v);
    g.emit('browser.state', v);
    const running = [...views.values()].filter((x) => x.state === 'on' && x.tabs.some((t) => t.url && !t.url.startsWith('about:'))).map((x) => ({ botId: x.botId, state: 'on' as const, ...(x.control ? { control: true } : {}) }));
    g.db.computer = { ...g.db.computer, ...(running.length ? { browsers: running } : { browsers: undefined }) };
    g.emit('computer.status', g.db.computer);
    return v;
  };
  const frame = (botId: string) => {
    const data = pagePicture(opt === 'busy' ? 'sarthak@northw' : opt === 'control' ? '' : 'sarthak@northwind.example');
    if (data) g.emit('browser.frame', { botId, seq: Date.now(), data, width: 1280, height: 800, ts: Date.now() }, 60);
  };
  // a browser open from the start: the computer's status says so (the chat header offers to watch it)
  if (opt === 'on' || opt === 'busy' || opt === 'control' || opt === 'other') {
    setTimeout(() => {
      const first = g.db.bots[0];
      if (!first) return;
      g.db.computer = { ...g.db.computer, browsers: [{ botId: first.id, state: 'on' }] };
      g.emit('computer.status', g.db.computer);
    }, 0);
  }
  return {
    'browser.act': () => ({ ok: true, text: 'ok' }),
    'browser.status': (p) => view(p.botId),
    'browser.watch': (p) => {
      let v = view(p.botId);
      if (p.on && p.start && v.state === 'off') {
        v = put({ ...v, state: 'starting' });
        setTimeout(() => { put({ ...views.get(p.botId)!, state: 'on', tabs: [{ ...tabs[0]!, title: 'New tab', url: 'about:blank' }] }); }, 900);
        return v;
      }
      if (p.on && v.state === 'on') frame(p.botId);
      if (v.state === 'on') put(v);
      return v;
    },
    'browser.control': (p) => put({ ...view(p.botId), control: p.on ? { name: 'This Mac', since: Date.now() } : null, mine: p.on }),
    'browser.input': () => ({ ok: true as const }),
    'browser.close': (p) => put({ ...view(p.botId), state: 'off', tabs: [], control: null, busy: false }),
  };
}
