import { create } from 'zustand';
import type { BrowserView, LiveInput } from '@appubot/protocol';
import { errorMessage, gateway, onActiveComputer, rpc } from '../../lib/gateway';

/*
 * The live view of a bot's own browser (the side panel's Browser tab): this window watches one bot's browser at a time
 * (`browser.watch`) while the tab shows, and gets its page's pictures (`browser.frame`) and state (`browser.state`)
 * meanwhile. Take control gives this window the page (`browser.control`): its pointer, wheel and keys go to it
 * (`browser.input`) and the bot's steps wait until it is handed back. Leaving the tab hands it back too.
 */

export interface BrowserFramePicture { src: string; width: number; height: number }

interface BrowserState {
  botId?: string;
  view?: BrowserView;
  frame?: BrowserFramePicture;
  error?: string;
}

export const useBrowser = create<BrowserState>()(() => ({}));

/** The full-page viewer of a bot's browser (the Computer tab's, \`ScreenViewerShell\`): open, whose, and the preview it grows out of. */
export const useBrowserViewer = create<{ open: boolean; botId?: string; from?: DOMRect }>()(() => ({ open: false }));
export function openBrowserViewer(botId: string, from?: DOMRect): void { useBrowserViewer.setState({ open: true, botId, from }); }
export function closeBrowserViewer(): void { useBrowserViewer.setState({ open: false }); }

let watching: string | undefined;
let off: (() => void) | null = null;
let offComputer: (() => void) | null = null;

function listen(): void {
  off?.();
  off = gateway().onAny((event, payload) => {
    if (event === 'browser.state') {
      const v = payload as BrowserView;
      if (v.botId === watching) useBrowser.setState({ view: v, ...(v.state === 'on' ? {} : { frame: undefined }) });
    } else if (event === 'browser.frame') {
      const f = payload as { botId: string; data: string; width: number; height: number };
      if (f.botId === watching) useBrowser.setState({ frame: { src: 'data:image/jpeg;base64,' + f.data, width: f.width, height: f.height } });
    }
  });
}

/** This window starts watching the bot's browser (`start`: open it when it is closed). */
export async function watchBrowser(botId: string, start = false): Promise<void> {
  if (watching !== botId) useBrowser.setState({ botId, view: undefined, frame: undefined, error: undefined });
  watching = botId;
  listen();
  offComputer ??= onActiveComputer(() => { if (watching) void watchBrowser(watching); });
  try {
    const view = await rpc('browser.watch', { botId, on: true, ...(start ? { start: true } : {}) });
    if (watching === botId) useBrowser.setState({ view, error: undefined });
  } catch (e) {
    if (watching === botId) useBrowser.setState({ error: errorMessage(e) });
  }
}

/** Stops watching (control goes back with it). */
export function unwatchBrowser(botId: string): void {
  if (watching !== botId) return;
  watching = undefined;
  off?.();
  off = null;
  void rpc('browser.watch', { botId, on: false }).catch(() => undefined);
  useBrowser.setState({ botId: undefined, view: undefined, frame: undefined, error: undefined });
}

async function update(call: Promise<BrowserView>): Promise<void> {
  try {
    const view = await call;
    if (view.botId === watching) useBrowser.setState({ view, error: undefined });
  } catch (e) {
    useBrowser.setState({ error: errorMessage(e) });
  }
}

export const takeBrowser = (botId: string) => update(rpc('browser.control', { botId, on: true }));
export const handBackBrowser = (botId: string) => update(rpc('browser.control', { botId, on: false }));
export const closeBrowser = (botId: string, forget = false) => update(rpc('browser.close', { botId, ...(forget ? { forget: true } : {}) }));

/** the person's input on the page while they hold it */
export function browserInput(botId: string, input: LiveInput): void {
  void rpc('browser.input', { botId, input }).catch(() => undefined);
}
