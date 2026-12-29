// `pnpm dev:desktop` with APPUBOT_CLOUD_URL or APPUBOT_CONNECT_URL set: the window's policy lets it open a socket to
// that backend and that relay too, beside the addresses index.html names. The dev server only: a build's page is
// index.html as it is, whatever is set.

/** @param {(string | undefined)[]} urls @returns {import('vite').Plugin} */
export function ownBackend(...urls) {
  return {
    name: 'appubot-own-backend',
    apply: 'serve',
    transformIndexHtml: (html) => {
      const sockets = urls.filter((url) => !!url).map((url) => {
        const { protocol, host } = new URL(url);
        return `${protocol === 'https:' || protocol === 'wss:' ? 'wss' : 'ws'}://${host}`;
      });
      return html.replace("connect-src 'self'", ["connect-src 'self'", ...sockets].join(' '));
    },
  };
}
