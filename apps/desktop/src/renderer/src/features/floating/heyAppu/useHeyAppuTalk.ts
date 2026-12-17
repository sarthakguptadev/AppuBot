// Hey Appu's voice on the island. Main sends the talk key to the island on the pointer's screen (`onHeyAppuTalk`):
// held, the request goes when the keys come up: the island hears them (it holds the keyboard meanwhile, without
// bringing AppuBot forward), or main says their modifiers are up, as a quick press can be over before the keyboard
// reaches the island; where nobody can tell, a long quiet ends it. Tapped, or the mic button, it listens until the
// speech ends or the key comes again. The mic's samples go through the VAD and a `TalkTurn` (talkTurn.ts), which hears each phrase as it is said and starts nothing before the
// keys come up; the pointer at that moment goes with the request (for "click"). A second press while the last words are
// still being heard is refused, and a turn is cut at `HEY_APPU_LIMITS.talkSeconds`. The island main names as Hey Appu's
// voice reads answers aloud (Settings › Hey Appu › Speak answers), and stops reading when the person talks or stops.
//
// The island opens on the press itself, before main has heard anything. Nothing that keeps it from listening is
// silent: Hey Appu's speech model still to download (the download starts, and the island shows how far), the
// microphone not allowed, Accessibility or Screen Recording missing, or nothing that can plan; each is a `need` the
// island shows with its one-tap fix.
import { useEffect, useRef, useState } from 'react';
import { HEY_APPU_LIMITS, isCloudHearer, type HeyAppuFix, type HeyAppuState, type VoiceSttModelId } from '@appubot/protocol';
import { rpc } from '../../../lib/gateway';
import { native } from '../../../lib/native';
import { COMPUTER_PERMISSIONS } from '../../../lib/platform';
import { getState, setState, useStore } from '../../../lib/store';
import { capturePcm, closeStream, openMic, toBase64, type PcmCapture } from '../../voice/audio';
import { LEVEL_INTERVAL_MS, createLoudness, stepLoudness } from '../../voice/levels';
import { carefulHearing } from '../../voice/endpoint';
import { readiness } from '../../voice/models';
import { loadVad } from '../../voice/silero';
import { speaker } from '../../voice/speech';
import { VadFeed } from '../../voice/vad';
import { TalkTurn, talkKeysHeld } from './talkTurn';

/** a press shorter than this was a tap: it listens until the speech ends or the key comes again */
const TAP_MS = 350;
/** a held press whose island hasn't the keyboard by then can't hear the keys come up: it listens as a tap */
const FOCUS_MS = 400;
/** how often a held talk key's modifiers are asked about (main asks the helper), so its coming up ends the turn */
const KEYS_MS = 120;
const TICK_MS = 100;
/** a microphone that has given no sound by now isn't working */
const NO_SOUND_MS = 3000;
/** a check that something can plan holds this long */
const CHECK_MS = 60_000;

export type TalkPhase = 'idle' | 'opening' | 'listening' | 'hearing';

/** What Hey Appu's voice is doing on this island, and what keeps it from listening (shown with its fix). */
export interface Talk {
  phase: TalkPhase;
  need: HeyAppuFix | null;
  /** the need was just met (the speech model downloaded, a permission allowed): the island says so for a moment */
  met: HeyAppuFix | null;
  clearNeed(): void;
}

/** how long the island says a need was met */
const MET_MS = 4000;
/** a need nobody fixed goes after this long (the speech model's download stays until it is done) */
const NEED_MS = 45_000;

interface Live {
  stream: MediaStream;
  capture: PcmCapture;
  turn: TalkTurn;
  held: boolean;
  startedAt: number;
  /** the loudest the microphone was (dBFS), for the log */
  loudest: number;
  timer: ReturnType<typeof setInterval>;
  focusTimer: ReturnType<typeof setTimeout>;
}

/** a key of the shortcut: Space or a modifier (letting any of them go ends a held press) */
const shortcutKey = (e: KeyboardEvent): boolean => e.code === 'Space' || ['Alt', 'Control', 'Meta', 'Shift'].includes(e.key);

const taps = new Set<() => void>();
const cancels = new Set<() => void>();
/** The island's mic button: listen as a tap does (again: send what was said). */
export function talkTap(): void { for (const tap of taps) tap(); }
/** The island's Stop: what is being said is thrown away. */
export function talkCancel(): void { for (const cancel of cancels) cancel(); }

/** the microphone's loudness while listening, 0..1, for the island's meter (kept out of React: it changes every 80 ms) */
const levels = new Set<(level: number) => void>();
export function onTalkLevel(fn: (level: number) => void): () => void { levels.add(fn); return () => { levels.delete(fn); }; }
const setLevel = (level: number): void => { for (const fn of levels) fn(level); };

const call = (p: Promise<unknown>): void => { p.catch(() => undefined); };
const log = (msg: string, meta?: unknown): void => { console.info(`[hey appu] ${msg}${meta === undefined ? '' : ` ${typeof meta === 'string' ? meta : JSON.stringify(meta)}`}`); };

/** Hey Appu's speech model as this window knows it: ready, downloading, missing or failed (it hears through a service: ready). */
export function speechPhase(model: string | undefined): 'ready' | 'downloading' | 'missing' | 'error' {
  const { voice, settings } = getState();
  if (isCloudHearer(settings?.voice.hearWith)) return 'ready';
  const m = model ? voice?.models.find((x) => x.id === model) : undefined;
  if (m) return m.phase;
  const r = readiness(voice, settings, 'dictate').state;
  return r === 'ready' ? 'ready' : r === 'downloading' ? 'downloading' : r === 'error' ? 'error' : 'missing';
}

/** One tap on a need's fix: the microphone's prompt (System Settings once macOS no longer asks), the speech model's download, or main's. */
export async function fixNeed(fix: HeyAppuFix, speech: string | undefined): Promise<void> {
  log('fix', fix);
  if (fix === 'microphone') {
    const was = await native().microphoneAccess().catch(() => 'unknown' as const);
    if (was === 'denied') await native().openSystemSettings('microphone').catch(() => undefined);
    else await native().requestMicrophone().catch(() => undefined);
  } else if (fix === 'speech') {
    if (speech) await rpc('voice.models.download', { id: speech as VoiceSttModelId }).catch((e: unknown) => log('the speech model did not start downloading', String(e)));
    else call(rpc('voice.prepare', { only: 'speech' }));
  } else {
    await rpc('heyAppu.fix', { fix }).catch((e: unknown) => log('the fix failed', String(e)));
    if (fix === 'accessibility' || fix === 'screen-recording') await rpc('computer.status', {}).then((computer) => setState({ computer }), () => undefined);
  }
}

/** What is in the way of a run before anything is heard: the speech model, the microphone, the permissions. */
async function blocked(model: string | undefined): Promise<HeyAppuFix | null> {
  // main's word on the models now: this window may not have heard of a download that finished
  await rpc('voice.status', {}).then((voice) => setState({ voice }), (e: unknown) => log('no voice status', String(e)));
  const speech = speechPhase(model);
  log('speech', { model: model ?? null, phase: speech });
  if (speech !== 'ready') {
    if (model && (speech === 'missing' || speech === 'error')) call(rpc('voice.models.download', { id: model as VoiceSttModelId }));
    else if (!model) call(rpc('voice.prepare', { only: 'speech' }));
    return 'speech';
  }
  const mic = await native().microphoneAccess().catch(() => 'unknown' as const);
  if (mic === 'denied') return 'microphone';
  if (COMPUTER_PERMISSIONS) {
    const perms = getState().computer?.permissions;
    if (perms && !perms.accessibility) return 'accessibility';
    if (perms && !perms.screenRecording) return 'screen-recording';
  }
  return null;
}

/**
 * Runs Hey Appu's voice on this island. `state`: Hey Appu's state (null or a preview scene: nothing runs); `open`: the
 * island's panel is open, which warms the planner and the bot and checks again that something can plan.
 */
export function useHeyAppuTalk(state: HeyAppuState | null, o: { preview: boolean; open: boolean }): Talk {
  const [phase, setPhase] = useState<TalkPhase>('idle');
  const [need, setNeed] = useState<HeyAppuFix | null>(null);
  const [met, setMet] = useState<HeyAppuFix | null>(null);
  /** the need is met: gone, and said so for a moment */
  const meet = useRef((fix: HeyAppuFix): void => { log('met', fix); setNeed(null); setMet(fix); }).current;
  useEffect(() => {
    if (!need || need === 'speech') return;
    const timer = setTimeout(() => setNeed(null), NEED_MS);
    return () => clearTimeout(timer);
  }, [need]);
  useEffect(() => {
    if (!met) return;
    const timer = setTimeout(() => setMet(null), MET_MS);
    return () => clearTimeout(timer);
  }, [met]);
  const phaseRef = useRef<TalkPhase>('idle');
  const live = useRef<Live | null>(null);
  const on = !o.preview && !!state?.enabled;
  const onRef = useRef(on);
  onRef.current = on;
  const stateRef = useRef(state);
  stateRef.current = state;
  /** the last check that something can plan */
  const checked = useRef<{ at: number; ok: boolean } | null>(null);
  const go = (p: TalkPhase): void => { phaseRef.current = p; setPhase(p); };

  /**
   * Whether something can plan the next run (a model, or one waiting on the person's yes). A yes is held a minute; a no
   * is asked again each time, so a sign-in counts at once. Said in the log as it changes.
   */
  const canPlan = useRef(async (fresh = false): Promise<boolean> => {
    const c = checked.current;
    if (!fresh && c?.ok && Date.now() - c.at < CHECK_MS) return true;
    try {
      const r = await rpc('heyAppu.check', {});
      const ok = !!r.planner || r.consent.length > 0;
      if (ok !== c?.ok) log(ok ? 'something can plan' : 'nothing can plan', r.planner ? { planner: r.planner.label } : undefined);
      checked.current = { at: Date.now(), ok };
      return ok;
    } catch (e) {
      log('could not check the models', String(e));
      return true;
    }
  }).current;

  // warm the planner and the bot, and look again at what can plan, when the panel opens
  useEffect(() => {
    if (!on || !o.open) return;
    call(rpc('heyAppu.warm', {}));
    void canPlan(true);
  }, [on, o.open, canPlan]);

  // a need goes once it is met: the speech model downloaded, the microphone or the permission allowed, a sign-in made
  const speech = state?.speech;
  const speechNow = useStore((s) => s.voice?.models.find((m) => m.id === speech)?.phase);
  const perms = useStore((s) => s.computer?.permissions);
  useEffect(() => {
    if (!need) return;
    if (need === 'speech' && speechPhase(speech) === 'ready') meet('speech');
    else if (need === 'accessibility' && perms?.accessibility) meet('accessibility');
    else if (need === 'screen-recording' && perms?.screenRecording) meet('screen-recording');
  }, [need, speech, speechNow, perms, meet]);
  useEffect(() => {
    if (need !== 'microphone' && need !== 'sign-in' && need !== 'accessibility' && need !== 'screen-recording') return;
    const look = async () => {
      if (need === 'microphone' && (await native().microphoneAccess().catch(() => 'unknown')) !== 'denied') meet('microphone');
      else if (need === 'sign-in' && (await canPlan(true))) meet('sign-in');
      // allowed in System Settings: main's status says so, which this window hears only when it asks
      else if (need === 'accessibility' || need === 'screen-recording') await rpc('computer.status', {}).then((computer) => setState({ computer }), () => undefined);
    };
    const timer = setInterval(() => void look(), 2000);
    return () => clearInterval(timer);
  }, [need, canPlan, meet]);

  useEffect(() => {
    /** where the pointer was as the keys came up */
    let pointerAt: { x: number; y: number } | undefined;
    /**
     * The talk key's last press, watched: when it went down, whether its modifiers were seen held, when they came up.
     * Asked of main while it is held, so the keys coming up end the turn even when the island never hears them (a
     * press over before the keyboard reached it); where nobody can tell (`heyAppu.held` null), the turn's own quiet does.
     */
    let watch: { at: number; accel: string | null; seen: boolean; upAt: number | null; timer?: ReturnType<typeof setInterval> } | null = null;
    const unwatch = (): void => { if (watch?.timer) { clearInterval(watch.timer); watch.timer = undefined; } };
    /** the press's keys are watched and were seen held: only their coming up ends a held turn */
    const watched = (): boolean => !!watch?.seen && !!watch.timer;
    const keysUp = (how: 'asked' | 'seen'): void => {
      const w = watch;
      if (!w || w.upAt) return;
      w.upAt = Date.now();
      unwatch();
      const quick = w.upAt - w.at < TAP_MS;
      log('talk keys up', { how, ms: w.upAt - w.at });
      const l = live.current;
      if (!l?.held) return;
      // a quick press was a tap: it listens until the speech ends
      if (quick) l.held = false;
      else void finish();
    };
    const watchKeys = (): void => {
      unwatch();
      const w: NonNullable<typeof watch> = { at: Date.now(), accel: null, seen: false, upAt: null };
      watch = w;
      void native().heyAppuKeys().then((k) => { w.accel = k?.talk ?? null; }, () => undefined);
      let asking = false;
      w.timer = setInterval(() => {
        if (asking || !w.accel || watch !== w) return;
        asking = true;
        rpc('heyAppu.held', {}).then(({ modifiers }) => {
          if (watch !== w || !w.timer) return;
          const held = modifiers && w.accel ? talkKeysHeld(w.accel, modifiers) : null;
          // nobody can tell here, or never seen held (released before the first answer, or this Mac won't say): the turn's quiet ends it
          if (held === null || (!held && !w.seen)) { if (!w.seen) log('talk keys not watched', { modifiers }); unwatch(); return; }
          if (held) w.seen = true;
          else keysUp('asked');
        }, () => unwatch()).finally(() => { asking = false; });
      }, KEYS_MS);
    };
    const stopMic = (): Live | null => {
      const l = live.current;
      live.current = null;
      if (!l) return null;
      clearInterval(l.timer);
      clearTimeout(l.focusTimer);
      unwatch();
      l.capture.stop();
      closeStream(l.stream);
      setLevel(0);
      return l;
    };

    const finish = async (): Promise<void> => {
      const l = stopMic();
      if (!l) return;
      go('hearing');
      native().heyAppuTalking(false);
      // where the pointer is as the keys come up, for "click"
      pointerAt = await native().heyAppuPointer().catch(() => undefined);
      try { await l.turn.release(); } catch (e) { log('the turn failed', String(e)); call(rpc('heyAppu.listen', { phase: 'end' })); }
      go('idle');
    };

    const cancel = (): void => {
      const l = stopMic();
      if (!l) return;
      l.turn.cancel();
      native().heyAppuTalking(false);
      go('idle');
    };

    /** Something keeps it from listening: the island shows it with its fix, and nothing is heard. */
    const stopFor = (fix: HeyAppuFix): void => {
      log('not listening', fix);
      unwatch();
      cancel();
      native().heyAppuTalking(false);
      go('idle');
      setNeed(fix);
    };

    const begin = async (held: boolean): Promise<void> => {
      go('opening');
      setNeed(null);
      setMet(null);
      const model = stateRef.current?.speech;
      const why = await blocked(model);
      if (why) { stopFor(why); return; }
      // nothing that can plan: said now, before anything is heard (the check runs beside the mic's opening)
      void canPlan().then((ok) => { if (!ok && phaseRef.current !== 'idle') stopFor('sign-in'); });
      speaker.stop();
      call(rpc('heyAppu.warm', {}));
      call(rpc('voice.warm', { only: 'speech' }));
      let stream: MediaStream;
      try { stream = await openMic(); } catch (e) { log('the microphone did not open', String(e)); stopFor('microphone'); return; }
      if (phaseRef.current !== 'opening') { closeStream(stream); return; }
      const { settings } = getState();
      const turn = new TalkTurn({
        hear: async (pcm) => (await rpc('voice.transcribe', { audio: toBase64(pcm), format: 'pcm16', ...(model ? { model: model as VoiceSttModelId } : {}) }, { timeoutMs: 60_000 })).text,
        session: {
          listen: (p, text) => { rpc('heyAppu.listen', { phase: p, ...(text ? { text } : {}) }).catch((e: unknown) => log(`listen ${p} failed`, String(e))); },
          start: async (text) => {
            const res = await rpc('heyAppu.start', { text: text.slice(0, HEY_APPU_LIMITS.typedLineChars), origin: 'voice', ...(pointerAt ? { pointer: pointerAt } : {}) });
            if (res.status === 'stopped') speaker.stop();
          },
        },
        early: !isCloudHearer(settings?.voice.hearWith),
        careful: carefulHearing(settings?.voice),
        maxMs: HEY_APPU_LIMITS.talkSeconds * 1000,
      });
      const feed = new VadFeed((pcm, prob) => turn.push(pcm, prob));
      loadVad().then((m) => feed.use(m), (e: unknown) => log('the voice detector did not load', String(e)));
      // the meter reads the same samples that are heard (the island's window has no gesture to start a second audio context)
      const loudness = createLoudness();
      let sum = 0;
      let count = 0;
      let measuredAt = 0;
      const capture = await capturePcm(stream, (pcm) => {
        feed.push(pcm);
        for (let i = 0; i < pcm.length; i++) { const v = pcm[i]! / 32768; sum += v * v; }
        count += pcm.length;
        const now = Date.now();
        if (now - measuredAt < LEVEL_INTERVAL_MS || !count) return;
        const db = 20 * Math.log10(Math.sqrt(sum / count) + 1e-10);
        sum = 0;
        count = 0;
        measuredAt = now;
        setLevel(stepLoudness(loudness, db));
        const l = live.current;
        if (l && db > l.loudest) l.loudest = db;
      });
      if (!capture) { log('the microphone gave no sound'); closeStream(stream); turn.cancel(); stopFor('microphone'); return; }
      pointerAt = undefined;
      const startedAt = Date.now();
      // the keys came up while the mic was opening: it listens as a tap does
      if (held && watch?.upAt) held = false;
      live.current = {
        stream, capture, turn, held, startedAt, loudest: -Infinity,
        timer: setInterval(() => {
          const l = live.current;
          if (!l) return;
          const age = Date.now() - l.startedAt;
          if (l.turn.ms === 0 && age >= NO_SOUND_MS) { log('the microphone gave no sound'); stopFor('microphone'); return; }
          // the clock too, should the microphone stall
          if (l.turn.over(l.held, watched()) || age >= HEY_APPU_LIMITS.talkSeconds * 1000 + NO_SOUND_MS) { log('the turn is over', { held: l.held, watched: watched(), ms: Math.round(l.turn.ms), spoke: l.turn.spoke, loudestDb: Math.round(l.loudest), track: l.stream.getAudioTracks()[0]?.label ?? null }); void finish(); }
        }, TICK_MS),
        focusTimer: setTimeout(() => { const l = live.current; if (l?.held && !document.hasFocus() && !watched()) l.held = false; }, FOCUS_MS),
      };
      log('listening', { held, watched: watched() });
      go('listening');
    };

    const press = (): void => {
      log('talk key', { on: onRef.current, phase: phaseRef.current, live: !!live.current });
      if (!onRef.current) { native().heyAppuTalking(false); return; }
      // the last words are still being heard: this press is refused
      if (phaseRef.current === 'opening' || phaseRef.current === 'hearing') return;
      const l = live.current;
      if (l) { if (!l.held) void finish(); return; }
      watchKeys();
      void begin(true);
    };
    const tap = (): void => {
      if (!onRef.current || phaseRef.current === 'opening' || phaseRef.current === 'hearing') return;
      if (live.current) { void finish(); return; }
      native().heyAppuTalking(true);
      void begin(false);
    };

    const up = (e: KeyboardEvent): void => {
      const l = live.current;
      if (!l?.held || !shortcutKey(e)) return;
      if (watch && !watch.upAt) { keysUp('seen'); return; }
      if (Date.now() - l.startedAt < TAP_MS) { l.held = false; return; }
      void finish();
    };
    const down = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (live.current) cancel();
      else { speaker.stop(); setNeed(null); }
    };
    taps.add(tap);
    cancels.add(cancel);
    const off = native().onHeyAppuTalk(press);
    window.addEventListener('keyup', up);
    window.addEventListener('keydown', down);
    return () => {
      taps.delete(tap);
      cancels.delete(cancel);
      off();
      window.removeEventListener('keyup', up);
      window.removeEventListener('keydown', down);
      unwatch();
      cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useSpokenAnswers(on ? state : null);
  return { phase, need, met, clearNeed: () => { setNeed(null); setMet(null); } };
}

/** Reads Hey Appu's answers aloud on the island that is its voice; quiet again when the person talks or stops a run. */
function useSpokenAnswers(state: HeyAppuState | null): void {
  const [here, setHere] = useState(false);
  useEffect(() => native().onHeyAppuVoice(setHere), []);
  const read = useRef('');
  const owner = useRef<string | null>(null);
  const status = state?.status;
  const result = state?.result?.status;
  const runId = state?.runId;
  const answer = state?.answer;
  useEffect(() => {
    if (status === 'listening' || status === 'paused' || result === 'stopped') {
      if (owner.current) speaker.stop(owner.current);
      return;
    }
    if (!here || !answer?.spoken || !answer.text.trim()) return;
    const key = `${runId ?? ''}|${answer.text}`;
    if (key === read.current) return;
    read.current = key;
    owner.current = `heyAppu:${runId ?? ''}`;
    speaker.read(owner.current, answer.text);
  }, [here, status, result, runId, answer]);
}
