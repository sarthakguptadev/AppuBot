/**
 * Dev-only: a scripted Hey Appu session in the mock gateway, for building the island without a computer to act on.
 * `?heyappu=on` turns it on whatever the settings say. A request starting with "scroll" runs as an instant command, a
 * question ("what…", or ending in "?") answers, one with "send" asks on the confirm pill, and anything else plays a
 * few planned steps.
 */
import { heyAppuIdle, type HeyAppuState, type HeyAppuStep } from '@appubot/protocol';
import type { Handlers } from './mockHandlers';
import type { MockGateway } from './MockGateway';

type HeyAppuHandlers = Pick<Handlers, 'heyAppu.get' | 'heyAppu.warm' | 'heyAppu.check' | 'heyAppu.fix' | 'heyAppu.held' | 'heyAppu.listen' | 'heyAppu.start' | 'heyAppu.stop' | 'heyAppu.confirm' | 'heyAppu.consent' | 'heyAppu.mode' | 'heyAppu.insert' | 'heyAppu.drawn' | 'heyAppu.live.start' | 'heyAppu.live.event' | 'heyAppu.live.next' | 'heyAppu.live.stop'>;

const forcedOn = (): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).get('heyappu') === 'on';
const OK = { ok: true as const };

export function createHeyAppuHandlers(g: MockGateway): HeyAppuHandlers {
  const enabled = () => forcedOn() || !!g.db.settings.heyAppu?.enabled;
  let state: HeyAppuState = heyAppuIdle(enabled(), g.db.settings.heyAppu?.mode ?? 'background');
  let run = 0;
  let pending: (() => void) | null = null;

  const set = (patch: Partial<HeyAppuState>) => {
    state = { ...state, ...patch, enabled: enabled() };
    g.emit('heyAppu.state', state);
  };
  const off = (): void => { if (!enabled()) throw new Error('Hey Appu is off on this computer'); };
  const step = (n: number, label: string, verb: string, s: HeyAppuStep['state']): HeyAppuStep => ({ cmdId: `mock_${run}_${n}`, label, verb, state: s, at: Date.now() });
  /** plays `frames` one after another, each `ms` apart, unless a newer run or a stop came */
  const play = (frames: Array<() => void>, ms = 450) => {
    const mine = run;
    frames.forEach((f, i) => g.later(() => { if (run === mine) f(); }, ms * (i + 1)));
  };
  const finish = (status: 'done' | 'answered' | 'denied' | 'stopped', message?: string) => {
    set({ status: status === 'denied' || status === 'stopped' ? 'idle' : 'done', confirm: undefined, result: { status, ...(message ? { message } : {}) } });
    g.later(() => set({ ...heyAppuIdle(enabled(), state.mode) }), 2_000);
  };

  return {
    'heyAppu.get': () => ({ ...state, enabled: enabled() }),
    'heyAppu.warm': () => { off(); return OK; },
    'heyAppu.check': () => { off(); return { planner: { label: 'Claude Haiku', company: 'Anthropic' }, consent: [] }; },
    'heyAppu.fix': () => { off(); return OK; },
    'heyAppu.held': () => { off(); return { modifiers: null }; },
    'heyAppu.listen': (p) => {
      off();
      if (p.phase === 'end') set({ status: 'heard', heard: p.text });
      else set({ status: 'listening', heard: p.text ?? '', result: undefined, steps: [] });
      return OK;
    },
    'heyAppu.start': (p) => {
      off();
      run += 1;
      pending = null;
      const text = p.text.trim();
      const runId = `mock_run_${run}`;
      set({ runId, status: 'thinking', request: { text, origin: p.origin, at: Date.now() }, heard: undefined, instant: undefined, steps: [], answer: undefined, result: undefined, confirm: undefined, screenTo: 'Anthropic' });
      if (/^scroll\b/i.test(text)) {
        set({ status: 'heard', instant: 'Scroll down' });
        play([() => finish('done')], 250);
      } else if (/^what\b|\?$/i.test(text)) {
        play([() => set({ status: 'answer', answer: { text: 'The total is ₹4,250, with ₹250 off for the coupon.' } }), () => finish('answered')], 700);
      } else {
        const search = step(0, 'Click "Search"', 'click', 'done');
        const typed = step(1, `Type "${text.slice(0, 40)}"`, 'type', 'done');
        const send = step(2, /\bsend\b/i.test(text) ? 'Click "Send"' : 'Press Return', /\bsend\b/i.test(text) ? 'click' : 'press', 'running');
        const frames: Array<() => void> = [
          () => set({ status: 'working', steps: [{ ...search, state: 'running' }] }),
          () => set({ steps: [search, { ...typed, state: 'running' }] }),
          () => set({ steps: [search, typed, send] }),
        ];
        if (/\bsend\b/i.test(text)) {
          frames.push(() => {
            const confirm = { confirmId: `mock_confirm_${run}`, cmdId: send.cmdId, summary: 'Click "Send"', reason: 'risky-name' as const, countdownS: g.db.settings.heyAppu?.countdownS ?? 3, startedAt: Date.now() };
            set({ status: 'asking', confirm, steps: [search, typed, { ...send, state: 'asking' }] });
            pending = () => { set({ status: 'working', confirm: undefined, steps: [search, typed, { ...send, state: 'done' }] }); g.later(() => finish('done'), 400); };
          });
        } else {
          frames.push(() => set({ steps: [search, typed, { ...send, state: 'done' }] }), () => finish('done'));
        }
        play(frames);
      }
      return { status: 'started' as const, runId };
    },
    'heyAppu.stop': () => { off(); run += 1; pending = null; finish('stopped'); return OK; },
    'heyAppu.confirm': (p) => {
      off();
      if (state.confirm?.confirmId !== p.confirmId) return OK;
      const go = pending;
      pending = null;
      if (p.allow && go) go();
      else finish('denied');
      return OK;
    },
    'heyAppu.consent': () => { off(); return OK; },
    'heyAppu.mode': (p) => { off(); set({ mode: p.mode }); return { ...state }; },
    'heyAppu.insert': () => { off(); return OK; },
    'heyAppu.drawn': () => { off(); return OK; },
    'heyAppu.live.start': () => { off(); throw new Error('Live mode needs a real call'); },
    'heyAppu.live.event': () => { off(); return OK; },
    'heyAppu.live.next': () => { off(); return { events: [] }; },
    'heyAppu.live.stop': () => { off(); return OK; },
  };
}
