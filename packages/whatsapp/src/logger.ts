import type { ILogger } from '../vendor/baileys/lib/Utils/logger.js';

/** A logger in the client's shape that passes warnings and errors on as one line each and drops the rest. */
export function quietLogger(say: (line: string) => void = () => undefined): ILogger {
  const pass = (obj: unknown, msg?: string) => {
    const detail = obj instanceof Error ? obj.message : typeof obj === 'string' ? obj : (obj as { err?: { message?: string } })?.err?.message;
    say([msg, detail].filter(Boolean).join(': ') || 'warning');
  };
  const logger: ILogger = { level: 'warn', child: () => logger, trace: () => undefined, debug: () => undefined, info: () => undefined, warn: pass, error: pass };
  return logger;
}
