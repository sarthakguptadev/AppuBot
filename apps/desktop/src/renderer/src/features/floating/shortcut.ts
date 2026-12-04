/**
 * A push-to-talk shortcut (an Electron accelerator, main's `electron/talkPanel.ts›) as the platform writes it: macOS's
 * symbols in its order (⌃⌥⇧⌘, then the key), elsewhere the names joined with +.
 */
const MAC: Record<string, string> = { Control: '⌃', Ctrl: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧', Command: '⌘', Cmd: '⌘', CommandOrControl: '⌘', CmdOrCtrl: '⌘', Super: '⌘', Meta: '⌘' };
const MAC_ORDER = ['⌃', '⌥', '⇧', '⌘'];
const OTHER: Record<string, string> = { Control: 'Ctrl', CommandOrControl: 'Ctrl', CmdOrCtrl: 'Ctrl', Super: 'Win', Meta: 'Win', Command: 'Win', Cmd: 'Win' };

export function shortcutLabel(accelerator: string, platform: 'darwin' | 'win32' | 'linux', space = 'Space'): string {
  const parts = accelerator.split('+').filter(Boolean);
  const key = parts.pop() ?? '';
  const keyLabel = key === 'Space' ? space : key;
  if (platform === 'darwin') {
    const mods = parts.map((p) => MAC[p] ?? p).sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b));
    return `${mods.join('')} ${keyLabel}`.trim();
  }
  return [...parts.map((p) => (platform === 'linux' && (p === 'Super' || p === 'Meta') ? 'Super' : OTHER[p] ?? p)), keyLabel].join('+');
}
