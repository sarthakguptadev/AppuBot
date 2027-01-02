import { APP_MARK, appMarkEyes } from '@appubot/chat-core';
import appIcon from '../../assets/app-icon.png';
import { cn } from './cn';

/** AppuBot's app icon as the system shows it (`scripts/make-icon.mjs` renders it from the Icon Composer bundle): only for a picture of the system's own screens. */
export function AppIcon({ size = 40, className }: { size?: number; className?: string }) {
  return <img src={appIcon} width={size} height={size} alt="AppuBot" draggable={false} className={className} />;
}

/** how wide he is drawn: the launch's logo (web.html `.appu`), whose fur this is; smaller places shrink that drawing, so the fur shrinks with him */
const DRAWN = 78;

/** AppuBot himself, furry, as at the launch and in his chat (web.html `.appu`, standing still). Under 20 px the fur would only blur him: he is the same body without it. */
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <span role="img" aria-label="AppuBot" className={cn('relative block shrink-0', className)} style={{ width: size, height: size }}>
      <span aria-hidden className="absolute top-0 left-0 block" style={{ width: DRAWN, height: DRAWN, transform: `scale(${size / DRAWN})`, transformOrigin: '0 0' }}>
        <span className="absolute inset-0 block rounded-full" style={{ background: 'linear-gradient(#FF9638, #F26F0C)', ...(size < 20 ? {} : { filter: 'url(#ab-bot-fuzz)' }) }} />
        <LogoMark size={DRAWN} className="absolute inset-0" />
      </span>
    </span>
  );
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
 * highlight or shadow, for its place over the sidebar's rail (TabRow.tsx); everywhere else in the app he is furry (`Logo`).
 */
export function FlatLogo({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <span aria-hidden className={cn('squircle flex shrink-0 overflow-hidden rounded-[23%]', className)} style={{ width: size, height: size, background: APP_MARK.tileColor }}>
      <LogoMark size={size} />
    </span>
  );
}
