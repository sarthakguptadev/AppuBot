/**
 * Where a key moves focus in a menu of `count` items whose focused one is `at` (-1: none, the menu just opened from
 * outside it): ↓/↑ step and wrap around, Home/End jump to the ends. null: the key isn't the menu's to handle.
 */
export function menuTarget(key: string, at: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown': return at < 0 ? 0 : (at + 1) % count;
    case 'ArrowUp': return at <= 0 ? count - 1 : at - 1;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

/**
 * Where a key moves the choice in a radio group of `count` choices whose chosen one is `at`: →/↓ step to the next
 * choice and wrap around, ←/↑ step to the previous choice and wrap around, Home/End jump to the ends. null: the
 * key isn't the group's to handle.
 */
export function radioTarget(key: string, at: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown': return (at + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp': return (at - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

/** How long a pause in typing starts a new word for type-ahead. */
export const TYPE_AHEAD_MS = 500;

/**
 * Type-ahead: the item to focus for what was typed in a menu (`typed`, since the last pause), given each item's name
 * (`''` for one with none) and the focused one `at`. A longer word stays on the focused item while it still
 * matches; the same letter typed again moves on to the next item starting with it, around the end. null: no match.
 */
export function typeAheadTarget(labels: readonly string[], at: number, typed: string): number | null {
  const q = typed.toLocaleLowerCase();
  const n = labels.length;
  if (!n || !q.trim()) return null;
  const repeat = [...q].every((c) => c === q[0]);
  const needle = repeat ? q[0]! : q;
  const from = repeat || at < 0 ? at + 1 : at;
  for (let k = 0; k < n; k++) {
    const i = (((from + k) % n) + n) % n;
    if (labels[i]!.trim().toLocaleLowerCase().startsWith(needle)) return i;
  }
  return null;
}
