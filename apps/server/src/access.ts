import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();

export function createAccessGate(key: string | undefined, production = false, now = Date.now) {
  if (production && (!key || key.length < 16)) throw new Error('Production requires GAME_ACCESS_KEY with at least 16 characters');
  const expected = key ? digest(key) : undefined;
  const sessions = new Map<string, number>();
  const attempts = new Map<string, { count: number; until: number }>();
  return (auth: { accessKey?: unknown; accessToken?: unknown }, address: string) => {
    if (!expected) return {};
    const time = now();
    for (const [token, expires] of sessions) if (expires <= time) sessions.delete(token);
    for (const [ip, attempt] of attempts) if (attempt.until <= time) attempts.delete(ip);
    if (typeof auth.accessToken === 'string' && sessions.has(auth.accessToken)) return { token: auth.accessToken };
    if (!auth.accessKey) return { error: 'ACCESS_REQUIRED' };
    const attempt = attempts.get(address) ?? { count: 0, until: time + 60000 };
    if (attempt.count >= 10) return { error: 'ACCESS_RATE_LIMIT' };
    if (typeof auth.accessKey !== 'string' || auth.accessKey.length > 256 || !timingSafeEqual(digest(auth.accessKey), expected)) {
      attempt.count += 1;
      attempts.set(address, attempt);
      if (attempts.size > 10000) attempts.delete(attempts.keys().next().value!);
      return { error: 'ACCESS_DENIED' };
    }
    attempts.delete(address);
    const token = randomBytes(32).toString('hex');
    sessions.set(token, time + 24 * 60 * 60 * 1000);
    if (sessions.size > 10000) sessions.delete(sessions.keys().next().value!);
    return { token };
  };
}
