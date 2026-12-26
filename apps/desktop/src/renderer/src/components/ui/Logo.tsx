import { APP_MARK, appMarkEyes } from '@appubot/chat-core';
import appIcon from '../../assets/app-icon.png';
import { cn } from './cn';

/** AppuBot's app icon (Appu: the orange tile with two white eyes; `scripts/make-icon.mjs` renders it from the Icon Composer bundle). */
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return <img src={appIcon} width={size} height={size} alt="AppuBot" draggable={false} className={className} />;
}

/**
 * AppuBot's mark (chat-core `APP_MARK`: the app icon's two white pill eyes), drawn edge to edge over whatever fill
 * sits behind it: a team's tile wears it on the team's colour. Vector, so it stays crisp at any size; under 24 px the
 * eyes are drawn a little bolder.
 */
export function LogoMark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox={`0 0 ${APP_MARK.size} ${APP_MARK.size}`} width={size} height={size} className={className} aria-hidden>
      {appMarkEyes(size).map((e) => <rect key={e.x} x={e.x} y={e.y} width={e.w} height={e.h} rx={e.r} fill={APP_MARK.eyeColor} />)}
    </svg>
  );
}

/**
 * The app icon drawn flat: the same rounded tile and eyes (`LogoMark`) on one solid orange, with no gloss, gradient,
 * highlight or shadow, for small places that sit among line icons (the sidebar's rail).
 */
export function FlatLogo({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <span aria-hidden className={cn('squircle flex shrink-0 overflow-hidden rounded-[23%]', className)} style={{ width: size, height: size, background: APP_MARK.tileColor }}>
      <LogoMark size={size} />
    </span>
  );
}

/**
 * The app's dark icon (`resources/dock-icon-dark.png`: the black tile with the two white eyes) as a vector, the same in
 * the light and dark themes. The rim keeps the tile in sight on the dark theme's own near-black.
 */
export function DarkLogo({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('squircle flex shrink-0 overflow-hidden rounded-[23%] shadow-[inset_0_0_0_1px_rgba(255,255,255,.13)]', className)}
      style={{ width: size, height: size, background: 'linear-gradient(#333336, #131314)' }}
    >
      <LogoMark size={size} />
    </span>
  );
}
