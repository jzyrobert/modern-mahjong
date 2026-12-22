/**
 * Lightweight structured JSON logger for Cloudflare Workers Logs
 * (`[observability] enabled = true` in `wrangler.toml`). Emits single-line
 * JSON objects so log queries can filter cleanly by `event`, `room`, or `level`.
 */

export type LogLevel = 'info' | 'warn' | 'error';

export function logEvent(level: LogLevel, event: string, fields?: Record<string, unknown>): void {
  const line = JSON.stringify({
    level,
    event,
    ts: Date.now(),
    ...fields,
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}
