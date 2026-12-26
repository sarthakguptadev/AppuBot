// `pnpm dev:desktop` with APPUBOT_CLOUD_URL set: the window's policy lets it open a socket to
// that backend too, beside the addresses index.html names. The dev server only: a build's page is index.html as it is,
// whatever is set.

/** @param {string | undefined} url @returns {import('vite').Plugin} */
export function ownBackend(url) {
  return {
    name: 'appubot-own-backend',
    apply: 'serve',
    transformIndexHtml: (html) => {
      if (!url) return html;
      const { protocol, host } = new URL(url);
      return html.replace("connect-src 'self'", `connect-src 'self' ${protocol === 'https:' ? 'wss' : 'ws'}://${host}`);
    },
  };
}
