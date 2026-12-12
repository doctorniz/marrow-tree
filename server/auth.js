import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(expected, actual);
}

// Used so that "unknown user" and "wrong password" take the same time.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));
export function burnPasswordCheck(password) {
  verifyPassword(password, DUMMY_HASH);
}

export function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 200) return 'Password is too long.';
  return null;
}

export function validateUsername(username) {
  if (typeof username !== 'string' || !/^[a-zA-Z0-9._-]{2,40}$/.test(username)) {
    return 'Usernames are 2–40 characters: letters, numbers, dots, dashes or underscores.';
  }
  return null;
}

/**
 * Simple in-memory limiter: at most `max` failures per key per window.
 * Good enough for a single-process family server.
 */
export class RateLimiter {
  constructor({ max = 10, windowMs = 15 * 60 * 1000 } = {}) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
  }
  isBlocked(key) {
    const entry = this.hits.get(key);
    if (!entry) return false;
    if (Date.now() - entry.start > this.windowMs) {
      this.hits.delete(key);
      return false;
    }
    return entry.count >= this.max;
  }
  fail(key) {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || now - entry.start > this.windowMs) this.hits.set(key, { start: now, count: 1 });
    else entry.count++;
    if (this.hits.size > 10000) this.sweep();
  }
  reset(key) {
    this.hits.delete(key);
  }
  sweep() {
    const now = Date.now();
    for (const [k, v] of this.hits) if (now - v.start > this.windowMs) this.hits.delete(k);
  }
}
