import { describe, expect, it } from 'vitest';
import { filesReadBy, shortPath, shownCommand } from './shellCommand';

describe('shownCommand', () => {
  it('drops the POSIX shell an agent wrapped the command in, and its quotes', () => {
    expect(shownCommand(`/bin/zsh -lc "cd /a && ls -la"`)).toBe('ls -la');
    expect(shownCommand(`/usr/bin/bash -c 'npm test'`)).toBe('npm test');
    expect(shownCommand('BASH -LC "make"')).toBe('make');
    expect(shownCommand('sh -c echo hi')).toBe('echo hi');
    expect(shownCommand(`bash -lc "it's"`)).toBe("it's");
  });

  it('drops PowerShell and cmd.exe wrappers on Windows', () => {
    expect(shownCommand(`"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'Get-ChildItem'`)).toBe('Get-ChildItem');
    expect(shownCommand(`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "dir"`)).toBe('dir');
    expect(shownCommand('powershell.exe -NoProfile -ExecutionPolicy Bypass -Command npm test')).toBe('npm test');
    expect(shownCommand('pwsh -c ls')).toBe('ls');
    expect(shownCommand('cmd.exe /d /s /c "npm run build"')).toBe('npm run build');
    expect(shownCommand('cmd /c dir')).toBe('dir');
  });

  it('drops up to four scene-setting steps before the real one', () => {
    expect(shownCommand('cd /repo && npm test')).toBe('npm test');
    expect(shownCommand('builtin cd x; source .env && set -e && FOO=1 BAR=2 && pnpm build')).toBe('pnpm build');
    expect(shownCommand('export A=1 && npm   test\n  -- --watch')).toBe('npm test -- --watch');
    expect(shownCommand('cd a && cd b && cd c && cd d && cd e && ls')).toBe('cd e && ls');
    expect(shownCommand('. ./env.sh; make')).toBe('make');
  });

  it('keeps everything after the first real step, quoting and pipes included', () => {
    expect(shownCommand(`/bin/zsh -lc 'cd /repo && rg -n "a b" src | head -5'`)).toBe('rg -n "a b" src | head -5');
    expect(shownCommand('npm test && cd x')).toBe('npm test && cd x');
    expect(shownCommand('find . -name "*.md" -not -path "./.git/*"')).toBe('find . -name "*.md" -not -path "./.git/*"');
    expect(shownCommand('git status')).toBe('git status');
  });

  it('ignores separators inside quotes or after a backslash', () => {
    expect(shownCommand('cd "a && b" && ls')).toBe('ls');
    expect(shownCommand("echo 'cd x; y' && ls")).toBe("echo 'cd x; y' && ls");
    expect(shownCommand('cd a\\;b && ls')).toBe('ls');
    expect(shownCommand('cd x;')).toBe('cd x;');
  });

  it('does not take ordinary commands for scene setters', () => {
    expect(shownCommand('setup.sh && run')).toBe('setup.sh && run');
    expect(shownCommand('A=1 npm test && b')).toBe('A=1 npm test && b');
    expect(shownCommand('cdk deploy; ls')).toBe('cdk deploy; ls');
  });
});

describe('filesReadBy', () => {
  it('names the files a command only prints', () => {
    expect(filesReadBy('cat a.txt b.txt')).toEqual(['a.txt', 'b.txt']);
    expect(filesReadBy('head -n 5 /repo/src/x.ts')).toEqual(['x.ts']);
    expect(filesReadBy('  tail -f log.txt')).toEqual(['log.txt']);
    expect(filesReadBy('nl C:\\a\\b.ts')).toEqual(['b.ts']);
  });

  it('is null for anything piped, chained, redirected or substituted, or without a file', () => {
    expect(filesReadBy('cat a | grep x')).toBeNull();
    expect(filesReadBy('cat a && ls')).toBeNull();
    expect(filesReadBy('cat a > b')).toBeNull();
    expect(filesReadBy('cat $(ls)')).toBeNull();
    expect(filesReadBy('head -n 5')).toBeNull();
    expect(filesReadBy('catalog a')).toBeNull();
    expect(filesReadBy('cat')).toBeNull();
  });
});

describe('shortPath', () => {
  it('keeps the last two parts of a longer path', () => {
    expect(shortPath('/repo/src/chat/Transcript.tsx')).toBe('chat/Transcript.tsx');
    expect(shortPath('C:\\repo\\src\\a.ts')).toBe('src/a.ts');
    expect(shortPath('src/a.ts')).toBe('src/a.ts');
    expect(shortPath('/a.ts')).toBe('/a.ts');
  });
});
