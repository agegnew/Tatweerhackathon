import type { LoggerService, LogLevel } from '@nestjs/common';
import { RequestContext } from '../http/request-context';

const ORDER: Record<string, number> = { verbose: 0, debug: 0, log: 1, warn: 2, error: 3, fatal: 4 };
const LEVEL_NAME: Record<string, string> = { verbose: 'debug', debug: 'debug', log: 'info', warn: 'warn', error: 'error', fatal: 'fatal' };
const MIN: Record<string, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/**
 * Defense in depth for free-text log messages (16-DEPLOYMENT §6): code must not log secrets in the first place, but
 * if a message carries one, the line written is masked. Patterns: e-mail addresses, international phone numbers,
 * bearer/cookie values, long opaque tokens (QR/receipt/session secrets are >= 32 url-safe chars), and `key=value`
 * pairs whose key names a secret.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MASKS: Array<[RegExp, string | ((match: string) => string)]> = [
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  [/\b(liwa_session|liwa_guest|cookie|set-cookie|authorization|x-csrf-token)\s*[:=]\s*[^\s;,]+/gi, '$1=[redacted]'],
  [/\b(otp|code|token|secret|password|pepper|signature|claim|qr)([A-Za-z_]*)\s*[:=]\s*["']?[^\s"',;&]+/gi, '$1$2=[redacted]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]'],
  [/\+\d{8,15}\b/g, '[redacted-phone]'],
  // Resource ids (UUIDs) are safe correlation identifiers and stay; any other long opaque value is masked.
  [/[A-Za-z0-9_-]{32,}/g, (m) => (UUID.test(m) ? m : '[redacted-token]')],
];

export function redactText(input: string): string {
  let out = input;
  for (const [re, rep] of MASKS) out = typeof rep === 'string' ? out.replace(re, rep) : out.replace(re, rep);
  return out;
}

const SENSITIVE_KEY = /token|secret|otp|code|password|cookie|authorization|csrf|card|cvv|address|phone|email|pepper|signature/i;

/** Redacts structured fields by key name (values under secret-like keys never reach the log). */
export function redactFields(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== 'object') return typeof value === 'string' ? redactText(value) : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactFields(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SENSITIVE_KEY.test(k) && typeof v !== 'number' ? '[redacted]' : redactFields(v, depth + 1)]),
  );
}

export type LogSink = (line: string) => void;

/**
 * One JSON object per line: ts, level, context, msg, requestId, env, and optional structured fields. Used when
 * LOG_FORMAT=json (deployments); the request id correlates cashier request → provider event → order → stamp.
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly level: 'debug' | 'info' | 'warn' | 'error',
    private readonly env: string,
    private readonly sink: LogSink = (line) => process.stdout.write(`${line}\n`),
  ) {}

  log(message: unknown, ...rest: unknown[]) {
    this.write('log', message, rest);
  }
  error(message: unknown, ...rest: unknown[]) {
    this.write('error', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]) {
    this.write('warn', message, rest);
  }
  debug(message: unknown, ...rest: unknown[]) {
    this.write('debug', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]) {
    this.write('verbose', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]) {
    this.write('fatal', message, rest);
  }
  setLogLevels(_levels: LogLevel[]): void {
    // Level is fixed by LOG_LEVEL at startup.
  }

  private write(nestLevel: string, message: unknown, rest: unknown[]): void {
    if (ORDER[nestLevel] < MIN[this.level]) return;
    // Nest passes the context as the last string argument; an error stack (error level) precedes it.
    const args = [...rest];
    const context = typeof args[args.length - 1] === 'string' ? (args.pop() as string) : undefined;
    const entry: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level: LEVEL_NAME[nestLevel],
      context,
      requestId: RequestContext.current()?.requestId,
      env: this.env,
    };
    if (message instanceof Error) {
      entry.msg = redactText(message.message);
      entry.errorName = message.name;
    } else if (message && typeof message === 'object') {
      const { msg, ...fields } = message as Record<string, unknown>;
      entry.msg = typeof msg === 'string' ? redactText(msg) : undefined;
      Object.assign(entry, redactFields(fields) as object);
    } else {
      entry.msg = redactText(String(message));
    }
    if (nestLevel === 'error' && typeof args[0] === 'string') entry.stack = redactText(args[0]).split('\n').slice(0, 8).join('\n');
    this.sink(JSON.stringify(entry));
  }
}
