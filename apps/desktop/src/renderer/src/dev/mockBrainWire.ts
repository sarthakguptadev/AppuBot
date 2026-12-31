/**
 * Dev-only: the account's cloud over HTTP, as main reaches it, for the way back to this computer (features/bring/back.ts):
 * its bots packed (`POST /export`) and each one's bytes. `&brain=ended`: the ticket is refused, as after the free week.
 */
import type { ExportableBot } from '@appubot/protocol';
import { previewNative } from '../lib/native';
import { mockBrainState } from './mockBrain';
import type { MockGateway } from './MockGateway';

const json = (v: unknown, status = 200) => ({ status, type: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(v)) });

export function mockBrainWire(cloud: () => MockGateway): void {
  previewNative({
    brainWire: async (req) => {
      if (req.op === 'ticket') return mockBrainState() === 'ended' ? { error: { code: 'free_ended', message: 'Choose a plan to keep your bots running in the cloud.' } } : { url: 'wss://mock.invalid/ws', expiresAt: Date.now() + 60_000, deviceId: 'mock' };
      if (req.path !== '/export') return req.path.startsWith('/files/file_back_') ? { status: 200, type: 'application/zip', bytes: new Uint8Array(1024) } : json({ error: { code: 'not_found', message: 'Not found.' } }, 404);
      await new Promise((r) => setTimeout(r, 900));
      const { bots } = (await cloud().call('bots.exportable', {})) as { bots: ExportableBot[] };
      return json({ bots: bots.map((b) => ({ ...b, file: { fileId: `file_back_${b.bot.id}`, name: `${b.bot.name}.zip`, size: 1024 } })), failed: [] });
    },
  });
}
