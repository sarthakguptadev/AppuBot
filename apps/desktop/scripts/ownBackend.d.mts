import type { Plugin } from 'vite';

/** With a backend of your own set, lets the dev server's window reach it: scripts/ownBackend.mjs. */
export function ownBackend(url: string | undefined): Plugin;
