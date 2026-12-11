/**
 * Coding agents (providers) as both clients show them: each built-in's brand mark (SVG path data; the desktop draws it
 * with <svg>, the phone with react-native-svg) and how its install and login status reads.
 *
 * Marks: Claude's starburst keeps Anthropic's clay; the others are monochrome and drawn in the text colour, so they
 * flip with the theme. Paths from Synara's Icons.tsx (MIT) and Simple Icons (CC0).
 */
import { FREE_MODELS_ACCOUNT, LEVEL_MODE_ID, PROMO_AGENT_NAME, PROMO_PROFILE_NAME, approvalLevel, providerBase, type ApprovalLevel, type Provider } from '@appubot/protocol';
import { en, t, type MessageKey } from './i18n';

export interface ProviderMarkPath {
  d: string;
  evenOdd?: boolean;
  /** monochrome marks: drawn in the text colour at this opacity (default 1) */
  opacity?: number;
  /** this part's own brand colour (a mark in two colours); absent: the mark's */
  color?: string;
}

export interface ProviderMark {
  viewBox: string;
  /** a fixed brand colour; absent: the text colour */
  color?: string;
  paths: ProviderMarkPath[];
}

const CLAUDE =
  'm50.23 170.32 50.36-28.26.843-2.46-.843-1.36h-2.46l-8.43-.518-28.77-.778-24.95-1.04-24.18-1.3-6.09-1.3L0 125.8l.583-3.76 5.12-3.43 7.32.648 16.2 1.1 24.3 1.69 17.63 1.04 26.12 2.72h4.15l.583-1.69-1.43-1.04-1.1-1.04-25.15-17.05-27.22-18.02-14.26-10.37-7.71-5.25-3.89-4.92-1.69-10.76 7-7.71 9.4.649 2.4.648 9.53 7.32 20.35 15.75L94.82 91.9l3.89 3.24 1.55-1.1.195-.777-1.75-2.92-14.45-26.12-15.43-26.57-6.87-11.02-1.81-6.61c-.648-2.72-1.1-4.99-1.1-7.78l7.97-10.82L71.42 0 82.05 1.43l4.47 3.89 6.61 15.1 10.69 23.79 16.59 32.34 4.86 9.59 2.59 8.88.973 2.72h1.69v-1.56l1.36-18.21 2.53-22.36 2.46-28.78.843-8.1 4.02-9.72 7.97-5.25 6.22 2.98 5.12 7.32-.713 4.73-3.05 19.77-5.96 30.98-3.89 20.74h2.27l2.59-2.59 10.5-13.93 17.63-22.04 7.78-8.75 9.07-9.66 5.83-4.6h11.02l8.1 12.05-3.63 12.44-11.34 14.39-9.4 12.18-13.48 18.15-8.43 14.52.778 1.17 2.01-.194 30.46-6.48 16.46-2.98 19.64-3.37 8.88 4.15.971 4.21-3.5 8.62-21 5.18-24.63 4.93-36.68 8.69-.454.32.519.65 16.53 1.55 7.07.389h17.3l32.21 2.4 8.43 5.57 5.05 6.8-.843 5.18-12.96 6.61-17.5-4.15-40.83-9.72-14-3.5h-1.94v1.17l11.67 11.41 21.39 19.31 26.77 24.89 1.36 6.16-3.43 4.86-3.63-.518-23.53-17.69-9.07-7.97-20.55-17.3h-1.36v1.81l4.73 6.93 25.02 37.59 1.3 11.54-1.81 3.76-6.48 2.27-7.13-1.3-14.65-20.54-15.1-23.14-12.19-20.74-1.49.84-7.19 77.45-3.37 3.95-7.78 2.98-6.48-4.92-3.44-7.97 3.44-15.75 4.15-20.54 3.37-16.33 3.05-20.29 1.81-6.74-.13-.454-1.49.19-15.29 21-23.27 31.43-18.41 19.7-4.41 1.75-7.65-3.95.713-7.06 4.28-6.29 25.47-32.41 15.36-20.09 9.92-11.6-.065-1.69h-.583L44.07 198.12l-12.05 1.55-5.18-4.86.65-7.97 2.46-2.59 20.35-14-.64.06Z';

const OPENAI =
  'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z';

const CURSOR =
  'M457.43,125.94L244.42,2.96c-6.84-3.95-15.28-3.95-22.12,0L9.3,125.94c-5.75,3.32-9.3,9.46-9.3,16.11v247.99c0,6.65,3.55,12.79,9.3,16.11l213.01,122.98c6.84,3.95,15.28,3.95,22.12,0l213.01-122.98c5.75-3.32,9.3-9.46,9.3-16.11v-247.99c0-6.65-3.55-12.79-9.3-16.11h-.01ZM444.05,151.99l-205.63,356.16c-1.39,2.4-5.06,1.42-5.06-1.36v-233.21c0-4.66-2.49-8.97-6.53-11.31L24.87,145.67c-2.4-1.39-1.42-5.06,1.36-5.06h411.26c5.84,0,9.49,6.33,6.57,11.39h-.01Z';

const GROK_A =
  'M395.48 633.83 735.91 381.11c16.69-12.39 40.54-7.56 48.5 11.69 41.85 101.49 23.16 223.46-60.12 307.2-83.27 83.74-199.14 102.11-305.04 60.28l-115.69 53.87C469.49 928.2 670.99 900 796.9 773.28c99.88-100.44 130.81-237.34 101.88-360.81l.262.26C857.11 231.37 909.36 158.87 1016.4 10.63 1018.93 7.12 1021.47 3.6 1024 0L883.14 141.65v-.439L395.39 633.92';
const GROK_B =
  'M325.23 695.25C206.13 580.84 226.66 403.78 328.29 301.67c75.15-75.57 198.26-106.41 305.74-61.07l115.43-53.6c-20.8-15.11-47.45-31.37-78.03-42.79-138.23-57.21-303.73-28.73-416.1 84.18C147.23 337.08 113.24 504.21 171.61 646.83c43.6 106.59-27.87 181.99-99.87 258.08C46.22 931.89 20.62 958.87 0 987.43l325.14-292.09';

const COPILOT =
  'M23.922 16.997C23.061 18.492 18.063 22.02 12 22.02 5.937 22.02.939 18.492.078 16.997A.641.641 0 0 1 0 16.741v-2.869a.883.883 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.098 10.098 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952C7.255 2.937 9.248 1.98 11.978 1.98c2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.841.841 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256Zm-11.75-5.992h-.344a4.359 4.359 0 0 1-.355.508c-.77.947-1.918 1.492-3.508 1.492-1.725 0-2.989-.359-3.782-1.259a2.137 2.137 0 0 1-.085-.104L4 11.746v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.359 4.359 0 0 1-.355-.508Zm2.328 3.25c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm-5 0c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm3.313-6.185c.136 1.057.403 1.913.878 2.497.442.544 1.134.938 2.344.938 1.573 0 2.292-.337 2.657-.751.384-.435.558-1.15.558-2.361 0-1.14-.243-1.847-.705-2.319-.477-.488-1.319-.862-2.824-1.025-1.487-.161-2.192.138-2.533.529-.269.307-.437.808-.438 1.578v.021c0 .265.021.562.063.893Zm-1.626 0c.042-.331.063-.628.063-.894v-.02c-.001-.77-.169-1.271-.438-1.578-.341-.391-1.046-.69-2.533-.529-1.505.163-2.347.537-2.824 1.025-.462.472-.705 1.179-.705 2.319 0 1.211.175 1.926.558 2.361.365.414 1.084.751 2.657.751 1.21 0 1.902-.394 2.344-.938.475-.584.742-1.44.878-2.497Z';

/** Brand marks by provider id (built-ins only; custom agents get their initials). */
export const PROVIDER_MARKS: Readonly<Record<string, ProviderMark>> = {
  'claude-code': { viewBox: '0 0 256 257', color: '#D97757', paths: [{ d: CLAUDE }] },
  codex: { viewBox: '0 0 24 24', paths: [{ d: OPENAI }] },
  cursor: { viewBox: '0 0 466.73 532.09', paths: [{ d: CURSOR }] },
  grok: { viewBox: '0 0 1024 1024', paths: [{ d: GROK_A }, { d: GROK_B }] },
  copilot: { viewBox: '0 0 24 24', paths: [{ d: COPILOT }] },
  // OpenCode's block "O": the frame in ink, the inner block a quieter ink (its grey on the light logo)
  opencode: { viewBox: '0 0 32 40', paths: [{ d: 'M24 8H8V32H24V8ZM32 40H0V0H32V40Z' }, { d: 'M24 32H8V16H24V32Z', opacity: 0.32 }] },
};

/**
 * Makers' and routers' marks for a thread's model (`modelMarkId`), where its agent runs other makers' models: DeepSeek's
 * whale in its blue, NVIDIA's eye in its green, OpenRouter's in the text colour. Paths from LobeHub's icons (MIT).
 */
export const MODEL_MARKS: Readonly<Record<string, ProviderMark>> = {
  deepseek: { viewBox: '0 0 24 24', color: '#4D6BFE', paths: [{ d: 'M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z', evenOdd: true }] },
  nvidia: { viewBox: '0 0 24 24', color: '#76B900', paths: [{ d: 'M10.212 8.976V7.62c.127-.01.256-.017.388-.021 3.596-.117 5.957 3.184 5.957 3.184s-2.548 3.647-5.282 3.647a3.227 3.227 0 01-1.063-.175v-4.109c1.4.174 1.681.812 2.523 2.258l1.873-1.627a4.905 4.905 0 00-3.67-1.846 6.594 6.594 0 00-.729.044m0-4.476v2.025c.13-.01.259-.019.388-.024 5.002-.174 8.261 4.226 8.261 4.226s-3.743 4.69-7.643 4.69c-.338 0-.675-.031-1.007-.092v1.25c.278.038.558.057.838.057 3.629 0 6.253-1.91 8.794-4.169.421.347 2.146 1.193 2.501 1.564-2.416 2.083-8.048 3.763-11.24 3.763-.308 0-.603-.02-.894-.048V19.5H24v-15H10.21zm0 9.756v1.068c-3.356-.616-4.287-4.21-4.287-4.21a7.173 7.173 0 014.287-2.138v1.172h-.005a3.182 3.182 0 00-2.502 1.178s.615 2.276 2.507 2.931m-5.961-3.3c1.436-1.935 3.604-3.148 5.961-3.336V6.523C5.81 6.887 2 10.723 2 10.723s2.158 6.427 8.21 7.015v-1.166C5.77 16 4.25 10.958 4.25 10.958h-.002z', evenOdd: true }] },
  openrouter: { viewBox: '0 0 24 24', paths: [{ d: 'M18.654 3.87a5.087 5.087 0 110 10.174L23.7 19.09c.64.641.187 1.737-.72 1.737H8.48a8.479 8.479 0 010-16.958h10.175zM8.479 7.26a5.087 5.087 0 100 10.176 5.087 5.087 0 000-10.175z', evenOdd: true }] },
};

/**
 * Marks of agents added from the ACP registry that AppuBot knows, by registry id: Gemini's sparkle in its blue,
 * Kimi's "K" in the text colour with its blue dot. Paths from LobeHub's icons (MIT).
 */
export const REGISTRY_MARKS: Readonly<Record<string, ProviderMark>> = {
  gemini: { viewBox: '0 0 24 24', color: '#3186FF', paths: [{ d: 'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z' }] },
  kimi: { viewBox: '0 0 24 24', paths: [{ d: 'M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z', color: '#1783FF' }, { d: 'M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z' }] },
};

export function providerMark(id: string): ProviderMark | undefined {
  return PROVIDER_MARKS[providerBase(id)] ?? REGISTRY_MARKS[providerBase(id)] ?? MODEL_MARKS[id];
}

/** Who made a model, by its id or name, where a mark shows it. */
const MAKERS: readonly (readonly [RegExp, string])[] = [
  [/deepseek/i, 'deepseek'], [/nemotron|nvidia/i, 'nvidia'], [/claude|opus|sonnet|haiku/i, 'claude-code'], [/\bgpt|openai/i, 'codex'], [/grok|xai/i, 'grok'],
];

/**
 * The mark a thread shows for its model (an id for `providerMark`): its maker's when the set has one (DeepSeek, NVIDIA,
 * Claude, OpenAI, Grok), else the service routing it (`openrouter/…`), else its agent's.
 */
export function modelMarkId(providerId: string, model?: { id?: string; name?: string }): string {
  const said = `${model?.id ?? ''} ${model?.name ?? ''}`;
  const maker = MAKERS.find(([re]) => re.test(said))?.[1];
  if (maker) return maker;
  return /^openrouter\//i.test(model?.id ?? '') ? 'openrouter' : providerId;
}

/** Up to two initials, for agents without a mark. */
export function providerInitials(name: string): string {
  return name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
}

/* ---------- install and login status ---------- */

export type ProviderLoginKind = 'not_installed' | 'logged_in' | 'logged_out' | 'unknown' | 'error';

export interface ProviderLoginView {
  kind: ProviderLoginKind;
  /** the status in a word or two: "Logged in", "Not logged in", "Not installed", "Installed", "Error" */
  label: string;
  /** who and on what: "s***@example.com · Max"; for unknown, why */
  detail?: string;
  tone: 'success' | 'warning' | 'neutral' | 'danger';
  /** offer Log in, and how loudly */
  login?: 'primary' | 'secondary';
}

type LoginFields = Pick<Provider, 'installed' | 'authStatus' | 'auth'>;

/**
 * How a provider's status reads. The CLI's own login check (`auth`) wins; without one (custom agents, a check not run
 * yet) the ACP handshake's verdict (`authStatus`) stands in.
 */
export function providerLogin(p: LoginFields): ProviderLoginView {
  if (!p.installed || p.authStatus === 'not_installed') return { kind: 'not_installed', label: t('shared.provider.notInstalled'), tone: 'neutral' };
  const state = p.auth?.state;
  if (state === 'logged_in' || (!state && p.authStatus === 'authenticated')) {
    const detail = [p.auth?.account, p.auth?.plan].filter(Boolean).join(' · ');
    // the free agent with nothing signed in (protocol `freeModels.ts`): nobody logged in, and nothing is missing
    if (p.auth?.account === FREE_MODELS_ACCOUNT) return { kind: 'logged_in', label: t('shared.provider.ready'), tone: 'success', detail };
    return { kind: 'logged_in', label: t('shared.provider.loggedIn'), tone: 'success', ...(detail ? { detail } : {}) };
  }
  // a logged-out account's last email, when its folder remembers it (a profile found on the computer)
  if (state === 'logged_out' || (!state && p.authStatus === 'needs_auth')) return { kind: 'logged_out', label: t('shared.provider.loggedOut'), tone: 'warning', login: 'primary', ...(p.auth?.account ? { detail: p.auth.account } : {}) };
  if (!state && p.authStatus === 'error') return { kind: 'error', label: t('shared.provider.error'), tone: 'danger', login: 'secondary' };
  return { kind: 'unknown', label: t('shared.provider.installed'), tone: 'neutral', login: 'secondary', ...(state === 'unknown' ? { detail: t('shared.provider.checkFailed') } : {}) };
}

/** One line for pickers: "Logged in · s***@example.com", "Not logged in", "Not installed". */
export function providerLoginLine(p: LoginFields): string {
  const v = providerLogin(p);
  return (v.kind === 'logged_in' || v.kind === 'logged_out') && v.detail ? `${v.label} · ${v.detail}` : v.label;
}

/* ---------- agent profiles in pickers ---------- */

type AgentLike = Pick<Provider, 'id' | 'name'> & Partial<Pick<Provider, 'profile' | 'profileName'>>;

/**
 * The profile's name ("work", "Main") of an agent that has profiles: a profile itself, or a built-in that has some
 * (its own default one is "Main" until renamed); '' for an agent without any.
 */
/** AppuBot's launch gift (the free Claude day's agent): "Claude" under the profile "AppuBot Launch Gift" */
export const isLaunchGift = (a: AgentLike | undefined): boolean => a?.profile?.source === 'credit' && a.profile.name === PROMO_PROFILE_NAME;
/** what a model of an agent is called when its list doesn't name it: the gift's is "Claude", never its id's name */
export const giftModelName = (a: AgentLike | undefined): string | undefined => (isLaunchGift(a) ? PROMO_AGENT_NAME : undefined);

export function agentProfileLabel(a: AgentLike, all: readonly AgentLike[]): string {
  // AppuBot AI (the included credit's own Claude Code profile) is an agent of its own name, not "Claude Code · AppuBot AI";
  // the launch gift is "Claude" under its profile, "AppuBot Launch Gift"
  if (a.profile?.source === 'credit') return isLaunchGift(a) ? a.profile.name : '';
  if (!a.profile && !all.some((p) => p.profile?.of === a.id && p.profile.source !== 'credit')) return '';
  return a.profile?.name ?? a.profileName ?? t('shared.provider.mainProfile');
}

/** "Claude Code · work" for an agent with profiles (a profile's base is its built-in's name), else its own name. */
export function agentDisplayName(a: AgentLike, all: readonly AgentLike[]): string {
  const prof = agentProfileLabel(a, all);
  if (!prof) return a.name;
  const base = isLaunchGift(a) ? a.name : a.profile ? all.find((p) => p.id === a.profile!.of)?.name ?? a.name.split(' · ')[0]! : a.name;
  return `${base} · ${prof}`;
}

/* ---------- permission modes ---------- */

/**
 * AppuBot offers four approval levels on every agent (protocol `APPROVAL_LEVELS`): Ask, Edits, Auto and Full access.
 * Claude Code's ids are `default`/`acceptEdits`/`auto`/`bypassPermissions`, Codex's
 * `read-only`/`workspace-write`/`agent`/`agent-full-access`; Settings' default is stored as Claude Code's.
 */

/** The level a mode id stands for (undefined for any other id). */
export function permissionModeKind(id: string): ApprovalLevel | undefined {
  return approvalLevel(id);
}

/** `value` as one of `modes`: itself, else that agent's mode of the same level (Claude Code's `auto` is Codex's `agent`). */
export function shownMode(modes: readonly { id: string }[], value: string): string {
  if (modes.some((m) => m.id === value)) return value;
  const level = approvalLevel(value);
  return (level && modes.find((m) => approvalLevel(m.id) === level)?.id) || value;
}

/** A mode as Claude Code's id (how Settings' `defaultModeId` is stored); other ids unchanged. */
export function genericModeId(id: string): string {
  const level = approvalLevel(id);
  return level ? LEVEL_MODE_ID[level] : id;
}

/** AppuBot's own names and lines for the levels it offers (agent-runtime's `APPROVAL_MODES` and `PROVIDER_MODES`), by their English. */
const MODE_TEXT: ReadonlyMap<string, MessageKey> = new Map(
  (['shared.mode.ask', 'shared.mode.edits', 'shared.mode.auto', 'shared.mode.bypass', 'shared.mode.askDesc', 'shared.mode.editsDesc', 'shared.mode.autoDesc', 'shared.mode.approvalDesc', 'shared.mode.bypassDesc'] as const).map((k) => [en[k], k]),
);

/** A permission mode in the app's language: AppuBot's own name and description translated, an agent's own kept as it is. */
export function modeText<M extends { name: string; description?: string | null }>(m: M): M {
  const name = MODE_TEXT.get(m.name);
  const description = m.description ? MODE_TEXT.get(m.description) : undefined;
  return { ...m, ...(name ? { name: t(name) } : {}), ...(description ? { description: t(description) } : {}) };
}

/** The built-in agents whose own CLI login can run on a computer for another device (`providers.deviceLogin.*`). */
const DEVICE_SIGN_IN_AGENTS = ['claude-code', 'codex', 'copilot', 'cursor', 'grok'];

/**
 * `m` signs one of this computer's own agents in inside the app, with no terminal (Settings › Agents on macOS, Windows
 * and Linux: `providers.deviceLogin.start` with `here`): the account login of a built-in agent that can (or of its
 * profile), not a key or a pasted token, which have dialogs of their own.
 */
export function signsInHere(p: { id: string; builtin?: boolean; profile?: unknown }, m?: { id: string; vars?: readonly unknown[] }): boolean {
  if (m?.vars?.length || m?.id === 'claude-token') return false;
  return (!!p.builtin || !!p.profile) && DEVICE_SIGN_IN_AGENTS.includes(providerBase(p.id));
}

/**
 * How an agent signs in from another device, with its login run on the computer (`providers.deviceLogin.start`):
 * `code` (Codex: a link and a one-time code to approve anywhere) or `browser` (a page opened in the device's browser,
 * which comes back to the computer: the desktop app catches it, a phone pastes a code or the last page's address).
 * Null where it can't: OpenCode's login asks which provider in a menu of its own, key logins are typed instead.
 * An added agent's terminal login counts: its printed link or code is read on the computer and shown on the device.
 */
export function deviceSignIn(p: { id: string; builtin?: boolean; authMethods?: readonly { kind?: string; vars?: readonly unknown[] }[] }): 'code' | 'browser' | null {
  const base = providerBase(p.id);
  if (base === 'codex') return 'code';
  if (DEVICE_SIGN_IN_AGENTS.includes(base)) return 'browser';
  if (p.builtin) return null;
  // an added agent: its own browser login (ACP `authenticate`, its page caught), or its terminal login run on the
  // computer, whose printed link, code or "paste the code" prompt comes to the device (the owner's call, 2026-11-17:
  // every sign-in happens on the person's own device, never on the cloud computer's screen)
  return (p.authMethods ?? []).some((m) => (m.kind === 'agent' || m.kind === 'terminal') && !m.vars?.length) ? 'browser' : null;
}
