/**
 * Cloud voices: hearing and reading aloud through a speech service (ElevenLabs, Cartesia, Deepgram; OpenAI hears
 * only) with the person's own API key from this computer's Vault (`CLOUD_VOICE_KEY_ENV`). `VoiceService` sends here
 * what Settings › Voice or a bot's own voice gives to a service; everything else stays on this computer. Audio goes
 * out as a 16 kHz WAV and comes back as 24 kHz 16-bit PCM, so the rest (OGG for a message, WAV for voice mode) is
 * the same as for this computer's own voice.
 */
import {
  CLOUD_VOICE_KEY_ENV, CLOUD_VOICE_NAMES, VOICE_PCM_RATE,
  type CloudReader, type CloudVoice, type CloudVoiceProvider, type SpeechLanguage,
} from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { RpcError, errMsg } from '../util';
import { t } from '../i18n';
import { pcmToWav } from '../audio/pcm';

/** the rate every service reads at here */
export const CLOUD_READ_RATE = 24_000;
const CARTESIA_VERSION = '2026-08-14';
const DEEPGRAM_DEFAULT_VOICE = 'aura-2-thalia-en';
/** a service that hasn't answered by then is given up on */
const TIMEOUT_MS = 60_000;
/** a service's voices are asked for again after this long */
const VOICES_MS = 10 * 60_000;

/** Deepgram's Aura 2 voices (it lists models, not voices), English first */
const DEEPGRAM_VOICES = [
  'thalia', 'andromeda', 'helena', 'apollo', 'arcas', 'aries', 'amalthea', 'asteria', 'athena', 'atlas', 'aurora', 'callista', 'cora',
  'cordelia', 'delia', 'draco', 'electra', 'harmonia', 'hera', 'hermes', 'hyperion', 'iris', 'janus', 'juno', 'jupiter', 'luna', 'mars',
  'minerva', 'neptune', 'odysseus', 'ophelia', 'orion', 'orpheus', 'pandora', 'phoebe', 'pluto', 'saturn', 'selene', 'theia', 'vesta', 'zeus',
].map((n) => `aura-2-${n}-en`).concat(['celeste', 'estrella', 'nestor', 'sirio', 'carina', 'alvaro', 'diana', 'aquila', 'selena'].map((n) => `aura-2-${n}-es`));

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** `aura-2-thalia-en` → Thalia; the Spanish ones say so */
const deepgramName = (id: string) => { const [, , name = id, lang] = id.split('-'); return lang === 'es' ? `${titleCase(name)} (Español)` : titleCase(name); };

export class CloudVoices {
  private voiceLists = new Map<CloudReader, { at: number; voices: CloudVoice[] }>();

  constructor(private ctx: CoreCtx) {}

  /** the services whose key the Vault holds */
  keys(): CloudVoiceProvider[] {
    return (Object.keys(CLOUD_VOICE_KEY_ENV) as CloudVoiceProvider[]).filter((p) => !!this.ctx.s.vault.keyFor(CLOUD_VOICE_KEY_ENV[p]));
  }

  async voices(p: CloudReader): Promise<CloudVoice[]> {
    const kept = this.voiceLists.get(p);
    if (kept && Date.now() - kept.at < VOICES_MS) return kept.voices;
    const voices = await this.listVoices(p);
    this.voiceLists.set(p, { at: Date.now(), voices });
    return voices;
  }

  /** the voice a service reads in when none is picked: its first */
  async firstVoice(p: CloudReader): Promise<string> {
    if (p === 'deepgram') return DEEPGRAM_DEFAULT_VOICE;
    const first = (await this.voices(p))[0];
    if (!first) throw new RpcError('unavailable', t('main.cloudVoice.noVoices', { name: CLOUD_VOICE_NAMES[p] }));
    return first.id;
  }

  /** `text` (plain words) read aloud by `voice` of `p`, as 24 kHz mono 16-bit PCM */
  async speak(p: CloudReader, o: { text: string; voice: string; language: SpeechLanguage }): Promise<Int16Array> {
    const key = this.key(p);
    let res: Response;
    if (p === 'elevenlabs') {
      res = await this.call(p, `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(o.voice)}?output_format=pcm_24000`, {
        method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: o.text, model_id: 'eleven_flash_v2_5' }),
      });
    } else if (p === 'cartesia') {
      res = await this.call(p, 'https://api.cartesia.ai/tts/bytes', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Cartesia-Version': CARTESIA_VERSION, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model_id: 'sonic-3.6', transcript: o.text, voice: { mode: 'id', id: o.voice }, language: o.language,
          output_format: { container: 'raw', encoding: 'pcm_s16le', sample_rate: CLOUD_READ_RATE },
        }),
      });
    } else {
      const q = new URLSearchParams({ model: o.voice || DEEPGRAM_DEFAULT_VOICE, encoding: 'linear16', container: 'none', sample_rate: String(CLOUD_READ_RATE) });
      res = await this.call(p, `https://api.deepgram.com/v1/speak?${q}`, {
        method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: o.text }),
      });
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.byteLength & ~1)));
  }

  /** 16 kHz mono PCM heard by `p`; `language` '' lets it find the language */
  async transcribe(p: CloudVoiceProvider, pcm16: Int16Array, language: string): Promise<string> {
    const key = this.key(p);
    const wav = new Blob([Buffer.from(pcmToWav(new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength), VOICE_PCM_RATE))], { type: 'audio/wav' });
    if (p === 'deepgram') {
      const q = new URLSearchParams({ model: 'nova-3', smart_format: 'true', ...(language ? { language } : { detect_language: 'true' }) });
      const res = await this.call(p, `https://api.deepgram.com/v1/listen?${q}`, {
        method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': 'audio/wav' }, body: wav,
      });
      const j = await res.json() as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
      return j.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '';
    }
    const [url, headers, fields]: [string, Record<string, string>, Record<string, string>] = p === 'elevenlabs'
      ? ['https://api.elevenlabs.io/v1/speech-to-text', { 'xi-api-key': key }, { model_id: 'scribe_v2', language_code: language }]
      : p === 'cartesia'
        ? ['https://api.cartesia.ai/stt', { Authorization: `Bearer ${key}`, 'Cartesia-Version': CARTESIA_VERSION }, { model: 'ink-whisper', language }]
        : ['https://api.openai.com/v1/audio/transcriptions', { Authorization: `Bearer ${key}` }, { model: 'gpt-transcribe', language }];
    const form = new FormData();
    form.append('file', wav, 'speech.wav');
    for (const [k, v] of Object.entries(fields)) if (v) form.append(k, v);
    const res = await this.call(p, url, { method: 'POST', headers, body: form });
    return ((await res.json()) as { text?: string }).text ?? '';
  }

  /* ---------- internals ---------- */

  private key(p: CloudVoiceProvider): string {
    const key = this.ctx.s.vault.keyFor(CLOUD_VOICE_KEY_ENV[p]);
    if (!key) throw new RpcError('unavailable', t('main.cloudVoice.noKey', { name: CLOUD_VOICE_NAMES[p] }));
    return key;
  }

  private async listVoices(p: CloudReader): Promise<CloudVoice[]> {
    const key = this.key(p);
    if (p === 'deepgram') return DEEPGRAM_VOICES.map((id) => ({ id, name: deepgramName(id) }));
    if (p === 'elevenlabs') {
      const res = await this.call(p, 'https://api.elevenlabs.io/v2/voices?page_size=100', { headers: { 'xi-api-key': key } });
      const j = await res.json() as { voices?: { voice_id: string; name: string }[] };
      return (j.voices ?? []).map((v) => ({ id: v.voice_id, name: v.name }));
    }
    const res = await this.call(p, 'https://api.cartesia.ai/voices?limit=100', { headers: { Authorization: `Bearer ${key}`, 'Cartesia-Version': CARTESIA_VERSION } });
    const j = await res.json() as { data?: { id: string; name: string }[] };
    return (j.data ?? []).map((v) => ({ id: v.id, name: v.name }));
  }

  /** one request to `p`, its failures as what the person can do about them */
  private async call(p: CloudVoiceProvider, url: string, init: RequestInit): Promise<Response> {
    const name = CLOUD_VOICE_NAMES[p];
    let res: Response;
    try {
      res = await (this.ctx.deps.fetch ?? fetch)(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw new RpcError('unavailable', t('main.cloudVoice.failed', { name, error: errMsg(e) }));
    }
    if (res.ok) return res;
    this.ctx.log.warn(`voice: ${name} answered ${res.status}`, (await res.text().catch(() => '')).slice(0, 300));
    if (res.status === 401 || res.status === 403) throw new RpcError('unavailable', t('main.cloudVoice.badKey', { name }));
    if (res.status === 402 || res.status === 429) throw new RpcError('unavailable', t('main.cloudVoice.limit', { name }));
    throw new RpcError('unavailable', t('main.cloudVoice.failed', { name, error: String(res.status) }));
  }
}
