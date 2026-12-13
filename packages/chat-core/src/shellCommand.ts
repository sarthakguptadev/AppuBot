/**
 * Reading the shell commands agents run, for the transcript: the command as the person would have typed it (without the
 * shell the agent wrapped it in, or the `cd` it started with), and whether it only printed files.
 */
import { basename } from './format';

/** `bash -lc …`, `/bin/zsh -c …`, `sh -c …`: the POSIX shells agents wrap a command in, with one space either side. */
const POSIX_SHELL = /^(?:(?:\/usr)?\/bin\/(?:bash|zsh)|\/bin\/sh|bash|zsh|sh) -l?c /i;

/**
 * Windows' wrappers: PowerShell or pwsh (bare or by path, quoted or not, with any of its quiet flags) before
 * `-Command`/`-c`, and cmd.exe with its `/d /s /q` switches before `/c`.
 */
const WINDOWS_SHELL = /^(?:"[^"]*\\|[^"\s]*\\)?(?:(?:powershell|pwsh)(?:\.exe)?"?(?:\s+-(?:noprofile|nologo|noninteractive|executionpolicy\s+\w+))*\s+-c(?:ommand)?|cmd(?:\.exe)?"?(?:\s+\/[dsq])*\s+\/c)\s+/i;

/** Lead-ins that only set the scene: changing folder, sourcing a file, shell options, environment variables. */
const SCENE_SETTERS = [
  /^(?:builtin\s+)?cd\s+/,
  /^(?:source|\.)\s+/,
  /^set\s+[-+][A-Za-z]/,
  /^(?:export\s+)?[A-Za-z_]\w*=\S+(?:\s+[A-Za-z_]\w*=\S+)*$/,
];
const setsScene = (step: string) => {
  const s = step.replace(/\s+/g, ' ').trim();
  return s.length > 0 && SCENE_SETTERS.some((re) => re.test(s));
};

/**
 * Where the first step of a command line ends: the first `&&` or `;` outside quotes (a backslash escapes the next
 * character anywhere), as [end of the step, start of the rest]. A `;` that is the very last character doesn't count.
 */
function firstStepEnd(line: string): [number, number] | null {
  let quote = '';
  for (let i = 0; i + 1 < line.length; i++) {
    const c = line[i]!;
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === ';') return [i, i + 1];
    else if (c === '&' && line[i + 1] === '&') return [i, i + 2];
  }
  return null;
}

const unquote = (s: string) => (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s.endsWith(s[0]) ? s.slice(1, -1).trim() : s);

/**
 * The command a transcript row shows: what really ran, without a shell wrapper (`/bin/zsh -lc "…"`, PowerShell's
 * `-Command`, `cmd /c`) or up to four scene-setting steps before it (`cd dir &&`, `export A=1;`). Pipes, later
 * steps and quoting stay as written; all whitespace becomes single spaces on one line.
 */
export function shownCommand(command: string): string {
  let line = command.trim();
  const windows = WINDOWS_SHELL.exec(line);
  if (windows) line = `sh -c ${line.slice(windows[0].length)}`;
  const posix = POSIX_SHELL.exec(line);
  if (posix) line = unquote(line.slice(posix[0].length).trim());
  for (let steps = 0; steps < 4; steps++) {
    line = line.trim();
    const end = firstStepEnd(line);
    if (!end || !setsScene(line.slice(0, end[0]))) break;
    line = line.slice(end[1]);
  }
  return line.replace(/\s+/g, ' ').trim();
}

/**
 * The files a command only prints (`cat a b`, `head -n 5 x`, `tail`, `less`, `more`, `bat`, `nl`, with no pipe,
 * redirect, chaining or substitution), by name; null for any other command. Such a row reads "Read a, b".
 */
export function filesReadBy(command: string): string[] | null {
  const m = /^\s*(?:cat|head|tail|less|more|bat|nl)\s+([^|;&<>`$()]+)$/.exec(command);
  if (!m) return null;
  const names = m[1]!.split(/\s+/).filter((arg) => arg !== '' && !arg.startsWith('-') && !/^\d+$/.test(arg)).map(basename);
  return names.length ? names : null;
}

/** A path cut to its last two parts ("chat/Transcript.tsx"); a path of two parts or fewer stays as written. */
export function shortPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? `${parts.at(-2)}/${parts.at(-1)}` : path;
}
