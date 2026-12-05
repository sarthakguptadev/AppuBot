/**
 * Dots (2026-12-05, after Dots Lab's idea of an agent mascot): a bot's look built from parts instead of one of the
 * built-in shapes, a body (`shape`), eyes, brows and a mouth, with the eyes' size, spacing, height and tilt set by
 * hand, in the bot's colour. A bot wearing one (`Bot.dot`) acts out what it is doing (desktop `DotAvatar`): idle,
 * listening, thinking, writing, success, alert, error, asleep. Apps that predate dots draw the bot's `shape`.
 */
import { z } from 'zod';

export const DOT_SHAPES = ['round', 'pebble', 'capsule', 'drop', 'flame', 'triangle', 'square', 'briefcase', 'star', 'heart', 'cloud', 'clover'] as const;
export const DotShape = z.enum(DOT_SHAPES);
export type DotShape = z.infer<typeof DotShape>;

export const DOT_EYES = ['toon', 'pills', 'dots', 'rings', 'happy', 'plus', 'dashes', 'slashes', 'squint', 'wink'] as const;
export const DotEyes = z.enum(DOT_EYES);
export type DotEyes = z.infer<typeof DotEyes>;

export const DOT_BROWS = ['none', 'straight', 'angry', 'worried', 'skeptical'] as const;
export const DotBrows = z.enum(DOT_BROWS);
export type DotBrows = z.infer<typeof DotBrows>;

export const DOT_MOUTHS = ['none', 'smile', 'open', 'o', 'neutral'] as const;
export const DotMouth = z.enum(DOT_MOUTHS);
export type DotMouth = z.infer<typeof DotMouth>;

/** the face's colour: picked for contrast with the body (`auto`), or black or white */
export const DotInk = z.enum(['auto', 'dark', 'light']);
export type DotInk = z.infer<typeof DotInk>;

/**
 * How it acts: `auto` follows what the bot does (thinking while it works, writing while its reply comes in, asleep
 * after a long while without a message...), `lively` adds random little acts while it rests, `calm` keeps it idle.
 */
export const DotMoves = z.enum(['auto', 'lively', 'calm']);
export type DotMoves = z.infer<typeof DotMoves>;

/** The eight acts a dot plays. */
export const DOT_STATES = ['idle', 'listening', 'thinking', 'writing', 'success', 'alert', 'error', 'asleep'] as const;
export type DotState = (typeof DOT_STATES)[number];

export const DOT_LIMITS = {
  size: [60, 180],
  scale: [70, 140],
  gap: [55, 160],
  tilt: [-15, 15],
  height: [-30, 30],
} as const;

export const DotLookSchema = z.object({
  shape: DotShape.default('round'),
  eyes: DotEyes.default('toon'),
  brows: DotBrows.default('none'),
  mouth: DotMouth.default('none'),
  ink: DotInk.default('auto'),
  /** the eyes' size, % of the shape's own */
  size: z.number().int().min(DOT_LIMITS.size[0]).max(DOT_LIMITS.size[1]).default(100),
  /** the space between the eyes, % */
  gap: z.number().int().min(DOT_LIMITS.gap[0]).max(DOT_LIMITS.gap[1]).default(100),
  /** the face's tilt, degrees */
  tilt: z.number().int().min(DOT_LIMITS.tilt[0]).max(DOT_LIMITS.tilt[1]).default(0),
  /** the face's height: up (negative) or down, % of the body */
  height: z.number().int().min(DOT_LIMITS.height[0]).max(DOT_LIMITS.height[1]).default(0),
  moves: DotMoves.default('auto'),
  /** the whole body's size in its box, % (2026-12-05): up to 140% fills it */
  scale: z.number().int().min(DOT_LIMITS.scale[0]).max(DOT_LIMITS.scale[1]).default(100),
});
export type DotLook = z.infer<typeof DotLookSchema>;

export const DEFAULT_DOT: DotLook = { shape: 'round', eyes: 'toon', brows: 'none', mouth: 'none', ink: 'auto', size: 100, gap: 100, tilt: 0, height: 0, moves: 'auto', scale: 100 };
