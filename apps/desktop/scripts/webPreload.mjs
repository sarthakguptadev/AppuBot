// The web build's page names the files its first screen needs (the app's code and its styles), so the browser fetches them
// together as soon as it has the page: found only by the scripts that import them, they came one after another. Only in a
// build: the dev server's files have no such names.
/** @param {string[]} modules the files, under the renderer's src, that the first screen imports later */
export function webPreload(modules) {
  let base = '/';
  return {
    name: 'appubot-web-preload',
    apply: 'build',
    configResolved(c) { base = c.base; },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const chunks = Object.values(bundle ?? {}).filter((c) => c.type === 'chunk');
        const js = new Set();
        const css = new Set();
        const add = (chunk) => {
          if (!chunk || js.has(chunk.fileName)) return;
          js.add(chunk.fileName);
          for (const f of chunk.viteMetadata?.importedCss ?? []) css.add(f);
          for (const f of chunk.imports) add(bundle[f]);
        };
        for (const m of modules) {
          const chunk = chunks.find((c) => c.facadeModuleId?.endsWith(m) || c.moduleIds.some((id) => id.endsWith(m)));
          if (!chunk) throw new Error(`no file of the web build has ${m}`);
          add(chunk);
        }
        for (const c of chunks) if (c.isEntry) js.delete(c.fileName);
        return [
          ...[...css].map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'style', crossorigin: '', href: `${base}${f}` }, injectTo: 'head' })),
          ...[...js].map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: '', href: `${base}${f}` }, injectTo: 'head' })),
        ];
      },
    },
  };
}
