// The desktop window's page before the app is in: the same flat colour and living logo as web.html, whose style and
// `#start` this puts into start.js, which index.html loads before anything else. It is a file of its own because the
// page's policy takes no inline script, and a script because the page is also the small windows' (`?view=…`), some of
// them see-through, which get nothing from it (src/renderer/src/web/start.js).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = 'start.js';
const read = (f) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/renderer', f), 'utf8');

/** start.js with web.html's style and logo in it */
export function startScript() {
  const page = read('web.html');
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*/g, '');
  const mark = /<div id="start"[\s\S]*?\n {4}<\/div>/.exec(page)[0].replace(/\n\s*/g, '');
  return read('src/web/start.js').replace("'START_CSS'", () => JSON.stringify(css)).replace("'START_MARK'", () => JSON.stringify(mark));
}

/** @returns {import('vite').Plugin} */
export function startMark() {
  return {
    name: 'appubot-start-mark',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== `/${NAME}`) { next(); return; }
        res.setHeader('content-type', 'text/javascript');
        res.end(startScript());
      });
    },
    generateBundle() { this.emitFile({ type: 'asset', fileName: NAME, source: startScript() }); },
    transformIndexHtml: () => [{ tag: 'script', attrs: { src: `./${NAME}` }, injectTo: 'body-prepend' }],
  };
}
