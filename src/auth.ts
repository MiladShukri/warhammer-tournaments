import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import type { Config } from './config.ts';

const COOKIE = 'organiser';
const SESSION_SECONDS = 60 * 60 * 24 * 7;

/** Constant-time comparison; hashing first hides the password length too. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function startSession(c: Context, config: Config): Promise<void> {
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await setSignedCookie(c, COOKIE, String(expires), config.sessionSecret, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: config.production,
    path: '/',
    maxAge: SESSION_SECONDS,
  });
}

export function endSession(c: Context): void {
  deleteCookie(c, COOKIE, { path: '/' });
}

export async function hasSession(c: Context, config: Config): Promise<boolean> {
  const value = await getSignedCookie(c, config.sessionSecret, COOKIE);
  if (!value) return false;
  const expires = Number(value);
  return Number.isFinite(expires) && expires > Date.now() / 1000;
}

export function hashEditToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * A new private edit link token for a player. The token goes in the link;
 * only its hash is stored. It is long and random enough that it cannot be
 * guessed, so it needs no rate limiting.
 */
export function newEditToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString('base64url');
  return { token, hash: hashEditToken(token) };
}

/** Fixed-window counter used to slow down password guessing. */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  /** True when `key` has used up its attempts for the current window. */
  blocked(key: string, now = Date.now()): boolean {
    const entry = this.hits.get(key);
    return Boolean(entry && entry.resetAt > now && entry.count >= this.limit);
  }

  record(key: string, now = Date.now()): void {
    for (const [k, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(k);
    const entry = this.hits.get(key);
    if (entry) entry.count += 1;
    else this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  clear(key: string): void {
    this.hits.delete(key);
  }
}
