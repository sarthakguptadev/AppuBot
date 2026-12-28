import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnCommand } from '@appubot/agent-runtime';
import { UIA_READER_PS, UiaReader } from './uia';

/** Windows' UI Automation reader for one user of it (`name`), its script written to the temp folder once. */
export function uiaReader(name: string): UiaReader {
  const scriptPath = join(tmpdir(), `appubot-${name}-uia-${process.pid}.ps1`);
  writeFileSync(scriptPath, UIA_READER_PS, 'utf8');
  const exe = join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new UiaReader((cmd, args) => spawnCommand(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'] }), { exe, scriptPath });
}
