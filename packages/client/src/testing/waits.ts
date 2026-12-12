/**
 * Test setup: a wait gives up only when something is stuck, never because the machine is slow. `vi.waitFor` waits up to
 * 15 s unless the test names its own limit; vitest's own 1 s is less than a busy CI runner can stand still.
 */
import { vi } from 'vitest';

export const WAIT_MS = 15_000;

const patched = Symbol.for('appubot.waitFor');
const base = vi.waitFor as typeof vi.waitFor & { [patched]?: true };
if (!base[patched]) {
  const waitFor = ((callback, options) => base(callback, typeof options === 'number' ? options : { timeout: WAIT_MS, ...options })) as typeof vi.waitFor & { [patched]?: true };
  waitFor[patched] = true;
  vi.waitFor = waitFor;
}
