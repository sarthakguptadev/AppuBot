/**
 * The account's brain as a gateway, for the window (renderer `features/brain/brainWire.ts`): this computer's core
 * holds the session, so a ticket for the gateway's socket and the gateway's files go through here (core
 * services/brainWire.ts). The window opens the socket itself; the session never reaches it.
 */
import { ipcMain } from 'electron';
import type { CloudAccountService } from '../core/services/cloudAccount';
import { RpcError, errMsg } from '../core/util';

type Req =
  | { op: 'ticket'; account?: string }
  | { op: 'fetch'; account?: string; path: string; method?: 'GET' | 'POST'; body?: Uint8Array; type?: string; range?: string };

const refusal = (e: unknown) => ({ error: { code: e instanceof RpcError ? e.code : 'internal', message: errMsg(e) } });

export function registerBrainWireIpc(core: CloudAccountService): void {
  ipcMain.handle('appubot:brainWire', async (_e, req: Req) => {
    try {
      const account = typeof req?.account === 'string' && req.account ? req.account.slice(0, 100) : undefined;
      switch (req?.op) {
        case 'ticket': {
          const t = await core.brainWireTicket(account);
          return { ...t, deviceId: core.brainWireDevice() };
        }
        case 'fetch': {
          if (typeof req.path !== 'string') throw new RpcError('bad_path', 'No path.');
          const method = req.method === 'POST' ? 'POST' : 'GET';
          const body = req.body instanceof Uint8Array ? req.body : undefined;
          return await core.brainWireFetch(req.path, {
            method, ...(account ? { account } : {}), ...(body ? { body } : {}), ...(typeof req.type === 'string' ? { type: req.type.slice(0, 200) } : {}),
            ...(typeof req.range === 'string' ? { range: req.range } : {}),
          });
        }
        default: throw new RpcError('bad_request', 'Unknown request');
      }
    } catch (e) {
      return refusal(e);
    }
  });
}
