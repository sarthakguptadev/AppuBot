import type { Plugin } from 'vite';

/** In mock mode, lets the window frame the mock's own pages (blob: URLs): scripts/mockPages.mjs. */
export function mockPages(mock: boolean): Plugin;
