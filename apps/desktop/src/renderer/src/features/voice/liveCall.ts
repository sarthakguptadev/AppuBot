// A live call: voice mode in real time through the Codex CLI on the bot's computer and its own ChatGPT sign-in
// (`liveCall.*`). This window offers its microphone and an events channel over WebRTC; the computer has Codex answer
// with OpenAI's realtime voice, and the audio then goes straight between the two. What you say comes back as words
// (`liveCall.event` `heard`): once you finish a sentence it goes to the bot as a message, like a typed one, and the
// bot's reply is handed to the voice to say as it streams in, a sentence or so at a time. The realtime voice hears you
// over itself, so you can cut in by talking; the orb's Interrupt stops it at once. Where a live call can't start
// (no Codex, an old one, signed out, switched off) voice mode runs on this computer's own speech instead
// (`useVoiceConversation.ts`).
import type { LiveCallEvent, LiveCallStatus } from '@appubot/protocol';
import { sentShown, showSending, unsentShown, loadConversation } from '../../lib/actions';
import { errorMessage, rpc } from '../../lib/gateway';
import { onLiveCallEvent } from '../../lib/events';
import { getState, mergeConversation, setState, touchConversation, ui } from '../../lib/store';
import { closeStream, createMeter, openMic, type Meter } from './audio';
import { playEarcon } from './earcons';
import { speakableEnd, speakablePiece } from './speakable';
import { voiceLog } from './voiceLog';
import { t } from '../../lib/i18n';
import { openQuestionIn, replyText, useVoiceState, type VoicePhase } from './useVoiceConversation';

/** the voice counts as speaking this long after its audio was last loud (pauses between its sentences) */
const QUIET_MS = 700;
/** the remote audio is the voice talking above this loudness (dBFS) */
const VOICE_DB = -50;

const set = (patch: Partial<ReturnType<typeof useVoiceState.getState>>) => useVoiceState.setState(patch);

/** A caption as a live call's words arrive: deltas add up, a whole line replaces them. */
export function nextCaption(prev: { text: string; final: boolean }, e: Pick<LiveCallEvent, 'text' | 'final'>): { text: string; final: boolean } {
  const text = e.text ?? '';
  if (e.final) return { text: text.trim(), final: true };
  return { text: (prev.final ? '' : prev.text) + text, final: false };
}

/** The bot's reply being followed and handed to the voice. */
interface Reply { id: string; threadId: string; spoken: number; done: boolean }

/**
 * Why a live call didn't start: voice mode goes on with this computer's own speech and says why, unless it's `quiet`
 * (no Codex here, or a computer without live calls: its own speech is simply how voice mode runs there).
 */
export class LiveUnavailable extends Error {
  constructor(message: string, readonly quiet = false) { super(message); }
}

/** what a status that can't carry a call (none: a computer without live calls) means for voice mode */
export function liveRefusal(status: LiveCallStatus | null): LiveUnavailable {
  if (!status) return new LiveUnavailable('this computer has no live calls', true);
  return new LiveUnavailable(status.reason ?? 'unavailable', !status.codexVersion || !status.reason);
}

export class LiveSession {
  alive = true;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private stream: MediaStream | null = null;
  private audio: HTMLAudioElement | null = null;
  private meters: Meter[] = [];
  private callId: string | null = null;
  private connected = false;
  private reply: Reply | null = null;
  /** the voice's words go out one at a time, in order */
  private speaking: Promise<unknown> = Promise.resolve();
  private heard = { text: '', final: true };
  private said = { text: '', final: true };
  private loudAt = 0;
  private quietTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly offEvents: () => void;

  constructor(readonly botId: string, public threadId: string | null) {
    this.offEvents = onLiveCallEvent((e) => this.onEvent(e));
  }

  /** Connects the call; throws `LiveUnavailable` (with why) when it can't, before anything was said. */
  async start(): Promise<void> {
    voiceLog('live call', { botId: this.botId, threadId: this.threadId ?? undefined });
    set({ phase: 'starting', error: null, live: true });
    if (getState().conn !== 'connected') { set({ phase: 'offline' }); return; }
    void rpc('threads.warm', { botId: this.botId, ...(this.threadId ? { threadId: this.threadId } : {}), session: true }).catch(() => undefined);
    const status = await rpc('liveCall.status').catch(() => null);
    if (!status?.available) throw liveRefusal(status);
    // the microphone's own failures (not allowed, none) are this call's: the computer's speech would meet them too
    this.stream = await openMic();
    if (!this.alive) return this.close();
    try {
      const pc = new RTCPeerConnection();
      this.pc = pc;
      for (const track of this.stream.getAudioTracks()) pc.addTrack(track, this.stream);
      this.dc = pc.createDataChannel('oai-events');
      pc.ontrack = (e) => this.play(e.streams[0] ?? new MediaStream([e.track]));
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' && this.alive) this.fail(t('voice.live.lost'));
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const answer = await rpc('liveCall.start', { botId: this.botId, sdp: offer.sdp ?? '' }, { timeoutMs: 40_000 });
      this.callId = answer.callId;
      if (!this.alive) { void rpc('liveCall.stop', { callId: answer.callId }).catch(() => undefined); return; }
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    } catch (e) {
      this.close();
      throw new LiveUnavailable(errorMessage(e));
    }
    this.connected = true;
    this.meters.push(createMeter(this.stream, (level) => set({ level: useVoiceState.getState().muted ? 0 : level })));
    if (useVoiceState.getState().muted) this.setMuted(true);
    playEarcon('start');
    voiceLog('live call connected');
    this.settle();
  }

  /** the voice's audio: played, and watched to know when it talks */
  private play(remote: MediaStream): void {
    const audio = this.audio ?? new Audio();
    audio.autoplay = true;
    audio.srcObject = remote;
    void audio.play().catch(() => undefined);
    this.audio = audio;
    this.meters.push(createMeter(remote, (_level, now, db) => {
      if (db > VOICE_DB) { this.loudAt = now; if (useVoiceState.getState().phase !== 'speaking') set({ phase: 'speaking' }); return; }
      if (useVoiceState.getState().phase === 'speaking' && now - this.loudAt > QUIET_MS) this.settle();
    }));
  }

  private onEvent(e: LiveCallEvent): void {
    if (!this.alive || !this.callId || e.callId !== this.callId) return;
    switch (e.kind) {
      case 'heard': {
        this.heard = nextCaption(this.heard, e);
        set({ heard: this.heard.text });
        if (e.final && this.heard.text) void this.send(this.heard.text).catch((err) => set({ error: errorMessage(err) }));
        return;
      }
      case 'said': {
        this.said = nextCaption(this.said, e);
        set({ said: this.said.text });
        // its words can come before its audio is loud enough to tell: it's talking either way
        this.loudAt = Date.now();
        if (useVoiceState.getState().phase !== 'speaking') set({ phase: 'speaking' });
        this.settleLater();
        return;
      }
      case 'closed':
        voiceLog('live call closed', { why: e.text });
        this.fail(e.text ?? t('voice.live.ended'));
        return;
      case 'error':
        voiceLog('live call failed', { why: e.text });
        this.fail(e.text ?? t('voice.live.lost'));
    }
  }

  /** what you said goes to the bot: an answer to its open question, else a message like a typed one */
  private async send(text: string): Promise<void> {
    const threadId = this.threadId;
    voiceLog('live turn', { text });
    const q = threadId ? openQuestionIn(threadId) : null;
    if (q && threadId) {
      await rpc('chat.answer', { questionId: q.questionId, answer: text });
      const m = getState().convo[threadId]?.byId[q.messageId];
      this.reply = { id: q.messageId, threadId, spoken: m ? replyText(m).length : 0, done: false };
      this.settle();
      return;
    }
    const shown = threadId ? showSending({ botId: this.botId, threadId, text }) : null;
    let res: Awaited<ReturnType<typeof rpc<'chat.send'>>>;
    try {
      res = await rpc('chat.send', { botId: this.botId, threadId: threadId ?? undefined, text, ...(shown ? { clientId: shown.localId } : {}) });
    } catch (e) {
      if (shown) unsentShown(shown);
      throw e;
    }
    if (shown) sentShown(shown, res);
    if (!this.alive) return;
    const made = res.userMessage.threadId;
    if (made !== threadId) {
      // the bot's first message made its thread: the call moves there with the screen
      this.threadId = made;
      setState((s) => ({
        voiceMode: s.voiceMode ? { ...s.voiceMode, threadId: made } : s.voiceMode,
        threadPick: { ...s.threadPick, [this.botId]: made },
      }));
      ui.syncSelection();
      touchConversation(made);
      void loadConversation(made);
    }
    mergeConversation(made, [res.userMessage]);
    this.reply = { id: res.agentMessageId, threadId: made, spoken: 0, done: false };
    this.settle();
    this.onConvo();
  }

  /** The store changed: hand the voice what's new of the reply, whole sentences at a time. */
  onConvo(): void {
    const r = this.reply;
    if (!r || !this.alive || !this.callId) return;
    const m = getState().convo[r.threadId]?.byId[r.id];
    if (!m) return;
    const text = replyText(m);
    const final = m.status !== 'streaming';
    const cut = speakableEnd(text, r.spoken, final);
    if (cut > r.spoken) {
      const words = speakablePiece(text.slice(r.spoken, cut));
      r.spoken = cut;
      const callId = this.callId;
      if (words) this.speaking = this.speaking.then(() => rpc('liveCall.speak', { callId, text: words }).catch((e) => voiceLog('live speak failed', { message: errorMessage(e) })));
    }
    if (final && !r.done) { r.done = true; this.settle(); }
  }

  /** the phase when the voice isn't talking: the bot at work, else listening */
  private settle(): void {
    if (!this.alive || !this.connected) return;
    const busy = !!this.reply && !this.reply.done;
    const phase: VoicePhase = busy ? 'thinking' : 'listening';
    if (useVoiceState.getState().phase !== phase) set({ phase });
  }

  private settleLater(): void {
    if (this.quietTimer) clearTimeout(this.quietTimer);
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null;
      if (useVoiceState.getState().phase === 'speaking' && Date.now() - this.loudAt > QUIET_MS) this.settle();
      else if (useVoiceState.getState().phase === 'speaking') this.settleLater();
    }, QUIET_MS + 100);
  }

  /** stops the voice now (and what is still to come of this reply) */
  interrupt(): void {
    if (this.dc?.readyState === 'open') {
      this.dc.send(JSON.stringify({ type: 'response.cancel' }));
      this.dc.send(JSON.stringify({ type: 'output_audio_buffer.clear' }));
    }
    if (this.reply) { this.reply.done = true; this.reply.spoken = Number.MAX_SAFE_INTEGER; }
    this.loudAt = 0;
    this.settle();
  }

  setMuted(muted: boolean): void {
    this.stream?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
    set({ muted, ...(muted ? { level: 0 } : {}) });
  }

  /** the microphone picked in the menu changed: the call carries on with the new one */
  async switchMic(): Promise<void> {
    if (!this.pc || !this.stream) return;
    const next = await openMic().catch((e) => { set({ error: errorMessage(e) }); return null; });
    if (!next || !this.alive) { closeStream(next); return; }
    const track = next.getAudioTracks()[0];
    for (const sender of this.pc.getSenders()) if (sender.track?.kind === 'audio' && track) await sender.replaceTrack(track);
    closeStream(this.stream);
    this.stream = next;
    if (useVoiceState.getState().muted) this.setMuted(true);
  }

  onConn(conn: string): void {
    if (conn !== 'connected' && this.connected) set({ phase: 'offline' });
    else if (conn === 'connected' && useVoiceState.getState().phase === 'offline') this.settle();
  }

  private fail(message: string): void {
    if (!this.alive) return;
    this.close();
    set({ phase: 'error', error: message, said: '' });
  }

  private close(): void {
    const callId = this.callId;
    this.callId = null;
    this.connected = false;
    if (callId) void rpc('liveCall.stop', { callId }).catch(() => undefined);
    for (const m of this.meters) m.stop();
    this.meters = [];
    if (this.quietTimer) clearTimeout(this.quietTimer);
    this.dc?.close();
    this.pc?.close();
    this.dc = null;
    this.pc = null;
    if (this.audio) { this.audio.pause(); this.audio.srcObject = null; }
    closeStream(this.stream);
    this.stream = null;
  }

  end(): void {
    this.alive = false;
    this.offEvents();
    this.close();
    voiceLog('live call ended');
  }
}
