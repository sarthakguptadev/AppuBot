/**
 * Speech services' brand marks (ElevenLabs' and Deepgram's from simple-icons, Cartesia's from its own site, OpenAI's
 * the agents' Codex one), in the text colour so they flip with the theme.
 */
import type { CloudVoiceProvider, HearWith } from '@appubot/protocol';
import { Icon, cn } from '../../components/ui';
import { Laptop } from '../../components/ui/icons';
import { ProviderLogo } from '../providers/providerLogos';

const MARKS: Record<Exclude<CloudVoiceProvider, 'openai'>, { viewBox: string; d: string }> = {
  elevenlabs: { viewBox: '0 0 24 24', d: 'M4.6035 0v24h4.9317V0zm9.8613 0v24h4.9317V0z' },
  deepgram: {
    viewBox: '0 0 24 24',
    d: 'M11.203 24H1.517a.364.364 0 0 1-.258-.62l6.239-6.275a.366.366 0 0 1 .259-.108h3.52c2.723 0 5.025-2.127 5.107-4.845a5.004 5.004 0 0 0-4.999-5.148H7.613v4.646c0 .2-.164.364-.365.364H.968a.365.365 0 0 1-.363-.364V.364C.605.164.768 0 .969 0h10.416c6.684 0 12.111 5.485 12.01 12.187C23.293 18.77 17.794 24 11.202 24z',
  },
  cartesia: {
    viewBox: '0 0 90 83',
    d: 'M89.1256 28.6346V51.252H77.9183L76.4474 49.2161L72.9215 44.3358L70.5208 41.0131L66.4165 35.3331L67.6578 41.0131L69.4514 49.2161L69.8956 51.252L71.245 57.4192L72.9215 65.092L73.0376 65.6225L74.8301 73.8241L76.6237 82.0274H51.3153L49.5216 73.8241L48.6137 69.6692L47.7291 65.6225L45.9355 57.4192L44.5874 51.252L43.2394 57.4192L41.4457 65.6225L40.5122 69.8934L39.6532 73.8241L37.8595 82.0274H12.5021L14.2958 73.8241L16.0393 65.8445V65.8435L16.2042 65.7215L16.339 65.6225L24.3069 59.7214L27.4162 57.4192L32.4095 53.7207L35.7439 51.252H0V28.6346H24.1731L24.3069 28.0255L25.0544 24.6081L26.8469 16.405L28.6406 8.2019L30.4331 0H58.6925L60.485 8.2019L60.8605 9.9186L56.7162 12.9875L52.1007 16.405L48.6137 18.9878L41.0246 24.6081L40.5122 24.987L35.5868 28.6346H89.1256Z',
  },
};

/** The bare mark, `size` px square. */
export function VoiceServiceLogo({ id, size = 16, className }: { id: CloudVoiceProvider; size?: number; className?: string }) {
  if (id === 'openai') return <ProviderLogo id="codex" size={size} className={className} />;
  const m = MARKS[id];
  return (
    <svg viewBox={m.viewBox} width={size} height={size} className={cn('shrink-0', className)} aria-hidden preserveAspectRatio="xMidYMid meet">
      <path d={m.d} fill="currentColor" />
    </svg>
  );
}

/** Who hears or reads at a picker's size: a service's mark, or this computer's laptop. */
export function VoiceWithMark({ with: w, size = 16 }: { with: HearWith; size?: number }) {
  return w === 'device' ? <Icon icon={Laptop} size={size} className="shrink-0 text-fg-2" /> : <VoiceServiceLogo id={w} size={size} className="text-fg" />;
}
