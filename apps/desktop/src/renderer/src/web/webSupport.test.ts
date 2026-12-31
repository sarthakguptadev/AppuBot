// @vitest-environment happy-dom
/** The support chat in a browser: its frame over the panel, what it hears and from whom, and the conversation kept for each account. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./webCore', () => ({ supportIdentity: async () => ({ identifier: 'acc_1', identifier_hash: 'a'.repeat(64) }) }));
const { webSupport } = await import('./webSupport');

// no page is fetched for the frame: the tests speak for it
(window as unknown as { happyDOM: { settings: { disableIframePageLoading: boolean } } }).happyDOM.settings.disableIframePageLoading = true;

const SITE = 'https://app.chatwoot.com';
const bounds = { x: 9, y: 100, width: 378, height: 598 };
const frame = () => document.querySelector('iframe');
const told = { close: vi.fn(), unread: vi.fn(), failed: vi.fn() };
let sent: { event: string }[] = [];
const makePage = () => ({ postMessage: (m: string, to: string) => { expect(to).toBe(SITE); sent.push(JSON.parse(m.slice('chatwoot-widget:'.length)) as { event: string }); } });
let page = makePage();
const start = () => webSupport({ version: '1', platform: 'linux' }, told);
const says = (m: object, from: { origin?: string; source?: unknown } = {}) =>
  window.dispatchEvent(Object.assign(new Event('message'), { data: `chatwoot-widget:${JSON.stringify(m)}`, origin: from.origin ?? SITE, source: from.source ?? frame()!.contentWindow }));
const opens = (show: ReturnType<typeof start>, id = 'acc_1') => {
  show({ open: true, bounds, radius: 15, user: { id, email: 'a@b.co' }, plan: 'pro' });
  Object.defineProperty(frame()!, 'contentWindow', { configurable: true, value: page });
};

beforeEach(() => { vi.useFakeTimers(); page = makePage(); localStorage.clear(); sent = []; for (const f of Object.values(told)) f.mockClear(); });
afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); });

describe('the support chat in a browser', () => {
  it('shows its page over the panel once the page listens, and tells it who is writing', async () => {
    const show = start();
    opens(show);
    expect(frame()!.src).toMatch(/^https:\/\/app\.chatwoot\.com\/widget\?/);
    expect(frame()!.style.visibility).toBe('hidden');
    says({ event: 'loaded', config: { authToken: 'tok.1' } });
    await vi.advanceTimersByTimeAsync(1);
    expect(frame()!.style).toMatchObject({ visibility: 'visible', left: '9px', width: '378px' });
    expect(sent.map((m) => m.event)).toEqual(['config-set', 'set-color-scheme', 'toggle-close-button', 'toggle-open', 'set-user', 'set-custom-attributes']);
    expect(sent.find((m) => m.event === 'set-user')).toMatchObject({ identifier: 'acc_1', user: { identifier_hash: 'a'.repeat(64) } });
  });

  it('hears its own frame and site alone', () => {
    const show = start();
    opens(show);
    says({ event: 'loaded', config: { authToken: 'x' } }, { origin: 'https://elsewhere.test' });
    says({ event: 'loaded', config: { authToken: 'x' } }, { source: window });
    expect(frame()!.style.visibility).toBe('hidden');
    expect(localStorage.length).toBe(0);
  });

  it('closes on the page’s own ✕, stays loaded, and counts the replies that come meanwhile', () => {
    const show = start();
    opens(show);
    says({ event: 'loaded', config: {} });
    says({ event: 'closeWindow' });
    expect(told.close).toHaveBeenCalledOnce();
    show({ open: false });
    const was = frame();
    expect(was!.style.visibility).toBe('hidden');
    const reply = { event: 'onEvent', eventIdentifier: 'chatwoot:on-message', data: { message_type: 1 } };
    says(reply); says(reply);
    expect(told.unread).toHaveBeenLastCalledWith(2);
    opens(show);
    expect(frame()).toBe(was);
    expect(told.unread).toHaveBeenLastCalledWith(0);
  });

  it('goes on with an account’s conversation, and never with another’s', () => {
    opens(start());
    says({ event: 'loaded', config: { authToken: 'tok.1' } });
    document.body.innerHTML = '';
    opens(start());
    expect(new URL(frame()!.src).searchParams.get('cw_conversation')).toBe('tok.1');
    document.body.innerHTML = '';
    opens(start(), 'acc_2');
    expect(new URL(frame()!.src).searchParams.has('cw_conversation')).toBe(false);
  });

  it('says so when the page never answers, and Try again loads it afresh', () => {
    const show = start();
    opens(show);
    vi.advanceTimersByTime(20_000);
    expect(told.failed).toHaveBeenLastCalledWith(true);
    expect(frame()).toBeNull();
    opens(show);
    expect(told.failed).toHaveBeenLastCalledWith(false);
    expect(frame()).not.toBeNull();
  });
});
