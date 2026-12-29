import type { Plugin } from 'vite';

/** With a backend or a relay of your own set, lets the dev server's window reach them: scripts/ownBackend.mjs. */
export function ownBackend(...urls: (string | undefined)[]): Plugin;
