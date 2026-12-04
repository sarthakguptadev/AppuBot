// The renderer's build in mock mode (VITE_APPUBOT_MOCK=1): the mock draws its pages itself (src/renderer/src/dev/
// mockDocuments.ts: a dashboard, a document's preview) and frames them from blob: URLs, which take the window's
// policy with them, so in mock mode that policy lets frames load blob: URLs and their pages run their inline scripts
// (the height they report, a workbook's tabs). The app's own build is left as it is: its pages come from the
// computer's gateway, under that page's own policy.

/** @param {boolean} mock @returns {import('vite').Plugin} */
export function mockPages(mock) {
  return {
    name: 'appubot-mock-pages',
    transformIndexHtml: (html) => (mock ? html.replace('frame-src ', 'frame-src blob: ').replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") : html),
  };
}
