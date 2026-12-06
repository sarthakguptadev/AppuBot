// The chat's background (Settings › Appearance › Chat background), behind the chat pane's header, messages and
// composer: a wallpaper or the person's own picture (lib/chatPicture.ts), dithered on the pane's own grid of dots
// (chatBackgroundCanvas.ts) and stepped back by the Dim setting (its light pressed into a range text reads over, past
// the default the page's own colour over it too) so every message reads. Drawn once per
// size, scheme and choice, never animated; while the window is being resized the last drawing stretches, and the
// dots are worked out again once it rests.
import { useEffect, useRef, useState } from 'react';
import { useAppearancePrefs, usePaintedPalette } from '../../lib/appearance';
import { useChatPicture } from '../../lib/chatPicture';
import { useIsDark } from '../../lib/theme';
import { drawChatBackground, wallpaperSource } from './chatBackgroundCanvas';
import { DIM_DEFAULT, scrimAt, type Wallpaper } from './wallpapers';

/** how long a resize rests before the dots are worked out again */
const SETTLE_MS = 120;

/** the bottom fade's strength at a Dim value: 0.3 at the default, none at 0 */
function bottomScrim(dim: number): number {
  return Math.min(1, dim / DIM_DEFAULT) * 0.3;
}

/** a wallpaper's smooth picture for the scheme on screen, once decoded (null until then, or for none) */
function useWallpaperSource(id: Wallpaper | null, dark: boolean): ImageBitmap | null {
  const [source, setSource] = useState<{ key: string; bitmap: ImageBitmap } | null>(null);
  const key = id ? `${id}.${dark}` : '';
  useEffect(() => {
    if (!id) return;
    let live = true;
    void wallpaperSource(id, dark).then((bitmap) => { if (live) setSource({ key: `${id}.${dark}`, bitmap }); }, () => undefined);
    return () => { live = false; };
  }, [id, dark]);
  return source && source.key === key ? source.bitmap : null;
}

/** The chat pane's background and its dimming, or nothing when there is none. Its parent is `relative`. */
export function ChatBackground() {
  const prefs = useAppearancePrefs();
  const dark = useIsDark();
  const painted = usePaintedPalette();
  const own = useChatPicture();
  const choice = prefs.chatBackground;
  const wallpaper = choice !== 'none' && choice !== 'custom' ? choice : null;
  const source = useWallpaperSource(wallpaper, dark);
  const picture = choice === 'custom' ? own : source;
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas || !picture) return;
    let timer = 0;
    let drawn = '';
    const draw = () => {
      timer = 0;
      const { width, height } = box.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const key = `${width}x${height}@${dpr}`;
      if (key === drawn) return;
      drawn = key;
      drawChatBackground(canvas, width, height, dpr, { background: choice, dark, dither: prefs.chatBackgroundDither, picture, dim: prefs.chatBackgroundDim });
    };
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(draw, SETTLE_MS); };
    draw();
    const observer = new ResizeObserver(later);
    observer.observe(box);
    // a move to a screen at another scale
    const scaleQuery = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    scaleQuery.addEventListener('change', later);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      scaleQuery.removeEventListener('change', later);
    };
  }, [choice, dark, painted, prefs.chatBackgroundDither, prefs.chatBackgroundDim, picture]);

  if (choice === 'none' || !picture) return null;
  return (
    <div ref={boxRef} aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <canvas ref={canvasRef} className="block size-full [image-rendering:pixelated]" />
      <div className="absolute inset-0 bg-content" style={{ opacity: scrimAt(prefs.chatBackgroundDim) }} />
      {/* more of the page's colour toward the bottom, where the last reply and the working line sit, in step with Dim */}
      <div className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-[var(--ab-content)] to-transparent" style={{ opacity: bottomScrim(prefs.chatBackgroundDim) }} />
    </div>
  );
}
