/**
 * Documents a bot makes (`CoreDeps.printPdf`, `svgToPng`): HTML printed to an A4 PDF, and a chart's SVG drawn as a
 * PNG for a Word file. Each in a hidden offscreen window of its own, with no scripts and nothing loaded from outside
 * the page: everything the page shows is inside it.
 */
import { BrowserWindow, session, type NativeImage } from 'electron';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PARTITION = 'appubot-documents';
let sealed = false;

/** the windows' own session: only the page's file and what it carries inline (data:) */
function documentSession(): Electron.Session {
  const s = session.fromPartition(PARTITION, { cache: false });
  if (!sealed) {
    sealed = true;
    s.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(file|data|blob):/i.test(d.url) }));
    s.setPermissionRequestHandler((_wc, _p, done) => done(false));
  }
  return s;
}

function hiddenWindow(width: number, height: number): BrowserWindow {
  return new BrowserWindow({
    width, height, show: false, frame: false, useContentSize: true,
    webPreferences: { offscreen: true, javascript: false, sandbox: true, images: true, session: documentSession() },
  });
}

export async function printPdf(html: string, o: { landscape: boolean }): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'appubot-print-'));
  const win = hiddenWindow(o.landscape ? 1123 : 794, o.landscape ? 794 : 1123);
  try {
    const file = join(dir, 'document.html');
    await writeFile(file, html, 'utf8');
    await win.loadFile(file);
    return await win.webContents.printToPDF({
      pageSize: 'A4', landscape: o.landscape, printBackground: true, preferCSSPageSize: true, generateDocumentOutline: true, generateTaggedPDF: true,
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="width:100%;text-align:center;font:8px -apple-system,BlinkMacSystemFont,sans-serif;color:#9a9a9a"><span class="pageNumber"></span></div>',
    });
  } finally {
    win.destroy();
    await rm(dir, { recursive: true, force: true });
  }
}

/** drawn at twice the size, so it stays sharp in the document */
export async function svgToPng(svg: string, width: number, height: number): Promise<Buffer> {
  const scale = 2;
  const win = hiddenWindow(width * scale, height * scale);
  try {
    const page = `<!doctype html><html><body style="margin:0;overflow:hidden;background:#fff"><img style="display:block;width:${width * scale}px;height:${height * scale}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`;
    const painted = new Promise<NativeImage>((resolve) => {
      win.webContents.on('paint', (_e, _dirty, image) => { if (!image.isEmpty()) resolve(image); });
    });
    await win.loadURL(`data:text/html;base64,${Buffer.from(page).toString('base64')}`);
    const image = await Promise.race([
      painted,
      new Promise<NativeImage>((resolve) => setTimeout(() => { void win.webContents.capturePage().then(resolve); }, 1500)),
    ]);
    const size = image.getSize();
    const out = size.width !== width * scale ? image.resize({ width: width * scale, height: height * scale, quality: 'best' }) : image;
    return out.toPNG();
  } finally {
    win.destroy();
  }
}
