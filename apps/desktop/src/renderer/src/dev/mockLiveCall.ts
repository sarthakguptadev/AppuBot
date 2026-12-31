/**
 * Dev-only: live calls for the mock gateway. Codex is there and signed in (`?live=off`: signed out, `?live=old`: too
 * old, `?live=free`: on the free ChatGPT plan, `?live=voices`: one that can be given a voice). A call is answered by a second peer connection in this same window, so the WebRTC side runs for real; then the
 * mock "hears" a question a moment later, and whatever the window asks the voice to say comes back as its words.
 */
import { newId, type LiveCallStatus } from '@appubot/protocol';
import { GatewayError } from '../lib/gateway';
import type { Handlers } from './mockHandlers';
import type { MockGateway } from './MockGateway';

type LiveHandlers = Pick<Handlers, 'liveCall.status' | 'liveCall.start' | 'liveCall.speak' | 'liveCall.stop'>;

const option = (): string | null => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('live'));
const VOICES = ['juniper', 'maple', 'spruce', 'ember', 'vale', 'breeze', 'arbor', 'sol', 'cove'];
const QUESTION = ['What’s ', 'on my ', 'calendar ', 'today?'];

export function mockLiveStatus(): LiveCallStatus {
  if (option() === 'off') return { available: false, reason: 'Sign in to Codex', codexVersion: '0.174.0', voices: [] };
  if (option() === 'free') return { available: false, reason: 'Needs a paid ChatGPT plan', codexVersion: '0.174.0', voices: [] };
  if (option() === 'old') return { available: false, reason: 'Update Codex to 0.154.0', codexVersion: '0.153.0', voices: [] };
  if (option() === 'voices') return { available: true, codexVersion: '0.173.0', voices: VOICES };
  return { available: true, codexVersion: '0.174.0', voices: [] };
}

export function createLiveCallHandlers(g: MockGateway): LiveHandlers {
  let call: { id: string; peer: RTCPeerConnection } | null = null;
  /** when the voice is done with what it was given so far: the next thing waits for it */
  let freeAt = 0;
  /** words said a little at a time, like a voice's transcript */
  const say = (callId: string, kind: 'heard' | 'said', parts: string[], from: number) => {
    const start = Math.max(Date.now() + from, freeAt);
    freeAt = start + (parts.length + 1) * 280;
    const at = (n: number) => start - Date.now() + n * 280;
    parts.forEach((text, i) => g.later(() => { if (call?.id === callId) g.emit('liveCall.event', { callId, kind, text, final: false }); }, at(i)));
    g.later(() => { if (call?.id === callId) g.emit('liveCall.event', { callId, kind, text: parts.join(''), final: true }); }, at(parts.length));
  };
  return {
    'liveCall.status': () => mockLiveStatus(),
    'liveCall.start': async (p) => {
      const st = mockLiveStatus();
      if (!st.available) throw new GatewayError('unavailable', st.reason ?? 'Not available');
      call?.peer.close();
      const peer = new RTCPeerConnection();
      await peer.setRemoteDescription({ type: 'offer', sdp: p.sdp });
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      const id = newId('call');
      call = { id, peer };
      say(id, 'heard', QUESTION, 1500);
      return { callId: id, sdp: answer.sdp ?? '' };
    },
    'liveCall.speak': (p) => {
      if (call?.id !== p.callId) throw new GatewayError('not_found', 'That call has ended.');
      say(p.callId, 'said', p.text.split(/(?<=\s)/), 0);
      return { ok: true as const };
    },
    'liveCall.stop': (p) => {
      if (call?.id === p.callId) { call.peer.close(); call = null; }
      return { ok: true as const };
    },
  };
}
