// Fails when two tracked paths differ only in letter case: files or folders, and also files whose names without the
// extension do (StartProblem.tsx and startProblem.ts), since an import names a script module without its extension
// (a stylesheet is imported with it, so WorkTrail.tsx beside workTrail.css is fine). macOS
// and Windows file systems don't tell such names apart, so one shadows the other there (`./StartProblem` finds
// startProblem.ts) while Linux builds fine. CI runs it on Linux before the typecheck (.github/workflows/ci.yml).
import { execFileSync } from 'node:child_process';

const SCRIPT = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']);

/** the paths that clash in `paths` (git's own, '/'-separated) */
export function caseClashes(paths) {
  const groups = new Map();
  const add = (name) => {
    const key = name.toLowerCase();
    const seen = groups.get(key) ?? new Set();
    seen.add(name);
    groups.set(key, seen);
  };
  for (const file of paths) {
    const parts = file.split('/');
    for (let i = 1; i <= parts.length; i++) add(parts.slice(0, i).join('/'));
    // the module an import names: a script without its extension
    const base = parts[parts.length - 1];
    const dot = base.lastIndexOf('.');
    if (dot > 0 && SCRIPT.has(base.slice(dot + 1))) add([...parts.slice(0, -1), base.slice(0, dot)].join('/') + '\0module');
  }
  return [...groups.values()].filter((s) => s.size > 1).map((s) => [...s].map((p) => p.replace('\0module', '')).sort());
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  const clashes = caseClashes(files);
  for (const c of clashes) console.error(`::error::These paths differ only in case, which breaks on macOS and Windows: ${c.join(', ')}`);
  if (clashes.length) process.exit(1);
  console.log(`No paths that differ only in case (${files.length} files).`);
}
