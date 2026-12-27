// The web build's page loads two more files before the app's, from src/renderer/src/web: recover-v2.js, which brings back a
// page whose files don't load, and scheme-v4.js, which gives the page its colours and shape before it is painted. They go out as
// written under names without a hash, so the version before and after a deploy both have them. Only in a build: the dev server's files don't change name.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const RECOVER = 'recover-v2.js';
const SCHEME = 'scheme-v4.js';
/** the ones before, for a page of a version before that is answered by this one */
const BEFORE = ['recover-v1.js', 'scheme-v1.js', 'scheme-v2.js', 'scheme-v3.js'];

/** the page without its notes and the room between its lines: it is sent on every visit */
const small = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*/g, '\n')
  .replace(/<style>[\s\S]*?<\/style>/, (css) => css.replace(/\n/g, '').replace(/ ?([{};]) ?/g, '$1').replace(/: /g, ':').replace(/;}/g, '}'));

/** @returns {import('vite').Plugin} */
export function webRecover() {
  let base = '/';
  let dir = '';
  return {
    name: 'appubot-web-recover',
    apply: 'build',
    configResolved(c) { base = c.base; dir = c.build.assetsDir; },
    generateBundle() {
      for (const f of [RECOVER, SCHEME, ...BEFORE]) this.emitFile({ type: 'asset', fileName: `${dir}/${f}`, source: readFileSync(fileURLToPath(new URL(`../src/renderer/src/web/${f}`, import.meta.url)), 'utf8') });
    },
    transformIndexHtml: (html) => ({
      html: small(html),
      tags: [RECOVER, SCHEME].map((f) => ({ tag: 'script', attrs: { src: `${base}${dir}/${f}` }, injectTo: 'head-prepend' })),
    }),
  };
}
