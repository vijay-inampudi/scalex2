// In-memory sliding-window rate limiter, keyed by bot_registration_id.
// Single-process, resets on restart — a demo-scope stand-in; a
// multi-instance deployment would need a shared store (e.g. Redis).
const WINDOW_MS = 60_000;

const requestLog = new Map<number, number[]>();

/**
 * Records this request and returns whether the bot has exceeded
 * `maxRequestsPerMinute` within the trailing 60-second window.
 */
export function checkAndRecordRequest(
  botRegistrationId: number,
  maxRequestsPerMinute: number
): { limited: boolean; count: number } {
  const now = Date.now();
  const windowStart = now - WINDOW_MS;

  const timestamps = (requestLog.get(botRegistrationId) ?? []).filter(
    (t) => t > windowStart
  );

  const limited = timestamps.length >= maxRequestsPerMinute;
  timestamps.push(now);
  requestLog.set(botRegistrationId, timestamps);

  return { limited, count: timestamps.length };
}

export function resetRateLimiter(): void {
  requestLog.clear();
}
