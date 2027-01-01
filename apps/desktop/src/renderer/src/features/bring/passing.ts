/**
 * Bots are leaving for the account by themselves (`auto.ts`): when the one on screen goes, the window may show the next
 * one for a moment before the cloud comes on screen. Nobody opened that one, so its chat isn't opened and it says no hello.
 */
import { create } from 'zustand';

export const usePassing = create<{ on: boolean }>()(() => ({ on: false }));
