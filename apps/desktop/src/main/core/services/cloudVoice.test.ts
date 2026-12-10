import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { pcmToWav } from '../audio/pcm';
import type { VoiceEngine } from './voice';

/** what a fake speech service was asked, and what it answers */
interface Asked { url: string; method: string; headers: Record<string, string>; body: unknown }

class NoEngine implements VoiceEngine {
  used = 0;
  async transcribe() { this.used++; return 'on this computer'; }
  async speak() { this.used++; return { pcm16: new Int16Array(100), sampleRate: 24_000 }; }
  async shutdown() {}
}

let root: string;
let core: Core;
let engine: NoEngine;
let asked: Asked[];
let answer: (url: string) => Response;

const pcm = (n: number) => new Uint8Array(new Int16Array(n).fill(1000).buffer);

async function boot() {
  const dataDir = join(root, 'data');
  engine = new NoEngine();
  asked = [];
  answer = (url) => (url.includes('/speak') || url.includes('text-to-speech') || url.includes('/tts/') ? new Response(pcm(2400)) : Response.json({ text: 'hello there' }));
  core = createCore({
    paths: { dataDir, botsRoot: join(root, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    voiceRuntime: { addonPath: __filename },
    voiceEngine: engine,
    fetch: (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      asked.push({ url, method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string>) }, body: init?.body });
      return answer(url);
    }) as typeof fetch,
  });
  await core.start();
  return core.services;
}

const voiceSettings = (patch: Record<string, string>) => core.services.settings.update({ voice: { ...core.services.settings.get().voice, ...patch } });
const key = (envName: string, value = 'secret-key') => core.services.vault.save({ kind: 'apiKey', name: envName, envName, secrets: { key: value } });

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'appubot-cloudvoice-')); });
afterEach(async () => { await core?.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

describe('cloud voices', () => {
  it('reads aloud with the service Settings picks, with the person’s key, in its voice', async () => {
    const s = await boot();
    key('DEEPGRAM_API_KEY');
    voiceSettings({ readWith: 'deepgram', cloudVoice: 'aura-2-zeus-en' });
    const r = await s.voice.speak({ text: 'Your **invoice** is ready.', format: 'wav' });
    expect(engine.used).toBe(0);
    expect(asked).toHaveLength(1);
    const q = new URL(asked[0]!.url);
    expect(q.origin + q.pathname).toBe('https://api.deepgram.com/v1/speak');
    expect(Object.fromEntries(q.searchParams)).toMatchObject({ model: 'aura-2-zeus-en', encoding: 'linear16', container: 'none', sample_rate: '24000' });
    expect(asked[0]!.headers.Authorization).toBe('Token secret-key');
    expect(JSON.parse(asked[0]!.body as string)).toEqual({ text: 'Your invoice is ready.' });
    expect(r).toMatchObject({ mimeType: 'audio/wav', durationMs: 100 });
  });

  it('reads in a bot’s own voice before Settings’, and the computer’s voice where the bot has its own of those', async () => {
    const s = await boot();
    key('ELEVENLABS_API_KEY', 'xi-key');
    const bot = s.bots.create({ name: 'Ada', providerId: 'claude-code' } as Parameters<typeof s.bots.create>[0]);
    s.bots.update(bot.id, { voice: { with: 'elevenlabs', voice: 'v0ice1d' } });
    await s.voice.speak({ text: 'Hello.', botId: bot.id });
    expect(asked[0]!.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/v0ice1d?output_format=pcm_24000');
    expect(asked[0]!.headers['xi-api-key']).toBe('xi-key');
    expect(JSON.parse(asked[0]!.body as string)).toMatchObject({ text: 'Hello.', model_id: 'eleven_flash_v2_5' });
    expect(s.bots.update(bot.id, { voice: '' }).voice).toBeUndefined();
  });

  it('hears with the service Settings picks, with no speech model on this computer', async () => {
    const s = await boot();
    key('OPENAI_API_KEY', 'sk-test');
    voiceSettings({ hearWith: 'openai', language: 'hi' });
    const audio = pcm(16_000);
    const r = await s.voice.transcribe({ audio, format: 'pcm16' });
    expect(r).toEqual({ text: 'hello there', durationMs: 1000 });
    expect(engine.used).toBe(0);
    expect(asked[0]!.url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(asked[0]!.headers.Authorization).toBe('Bearer sk-test');
    const form = asked[0]!.body as FormData;
    expect(form.get('model')).toBe('gpt-transcribe');
    expect(form.get('language')).toBe('hi');
    const file = form.get('file') as File;
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(pcmToWav(audio, 16_000));
  });

  it('says what to do without a key, with one that’s refused, and over the limit', async () => {
    const s = await boot();
    voiceSettings({ readWith: 'cartesia' });
    await expect(s.voice.speak({ text: 'Hi.' })).rejects.toThrow('Add your Cartesia key');
    key('CARTESIA_API_KEY');
    answer = () => new Response('nope', { status: 401 });
    await expect(s.voice.cloudVoices('cartesia')).rejects.toThrow('Check your Cartesia key');
    answer = () => new Response('slow down', { status: 429 });
    await expect(s.voice.cloudVoices('cartesia')).rejects.toThrow('Cartesia limit reached');
  });

  it('lists the services with keys, and a service’s voices', async () => {
    const s = await boot();
    expect(s.voice.cloudKeys()).toEqual({ providers: [] });
    key('ELEVENLABS_API_KEY');
    key('DEEPGRAM_API_KEY');
    expect(s.voice.cloudKeys()).toEqual({ providers: ['elevenlabs', 'deepgram'] });
    answer = () => Response.json({ voices: [{ voice_id: 'a1', name: 'Aria', labels: {} }, { voice_id: 'b2', name: 'Bill' }] });
    expect(await s.voice.cloudVoices('elevenlabs')).toEqual({ voices: [{ id: 'a1', name: 'Aria' }, { id: 'b2', name: 'Bill' }] });
    expect((await s.voice.cloudVoices('deepgram')).voices[0]).toEqual({ id: 'aura-2-thalia-en', name: 'Thalia' });
  });

  it('reads with Cartesia in the language of the text, in its first voice when none is picked', async () => {
    const s = await boot();
    key('CARTESIA_API_KEY', 'sk_car_1');
    voiceSettings({ readWith: 'cartesia' });
    answer = (url) => (url.includes('/voices') ? Response.json({ data: [{ id: 'c-1', name: 'Katie' }], has_more: false }) : new Response(pcm(240)));
    await s.voice.speak({ text: 'Hello there.', language: 'en' });
    const tts = asked.find((a) => a.url.endsWith('/tts/bytes'))!;
    expect(tts.headers).toMatchObject({ Authorization: 'Bearer sk_car_1', 'Cartesia-Version': '2026-08-14' });
    expect(JSON.parse(tts.body as string)).toEqual({
      model_id: 'sonic-3.6', transcript: 'Hello there.', voice: { mode: 'id', id: 'c-1' }, language: 'en',
      output_format: { container: 'raw', encoding: 'pcm_s16le', sample_rate: 24_000 },
    });
  });
});
