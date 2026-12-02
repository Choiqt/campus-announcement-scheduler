'use strict';
/** Fixed-window, in-memory rate limiter (per key, e.g. client IP). */
function createRateLimiter({ limit, windowMs = 60_000 }) {
  const buckets = new Map();
  return {
    /** @returns {{allowed:boolean, retryAfterSec:number, remaining:number}} */
    hit(key, now = Date.now()) {
      let b = buckets.get(key);
      if (!b || now >= b.resetAt) {
        b = { count: 0, resetAt: now + windowMs };
        buckets.set(key, b);
      }
      b.count += 1;
      if (buckets.size > 10_000) {
        for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
      }
      return {
        allowed: b.count <= limit,
        remaining: Math.max(0, limit - b.count),
        retryAfterSec: Math.ceil((b.resetAt - now) / 1000),
      };
    },
    reset: () => buckets.clear(),
  };
}

/** Tracks failed logins per username and locks the account temporarily. */
function createLockout({ threshold, minutes }) {
  const state = new Map();
  return {
    isLocked(username, now = Date.now()) {
      const s = state.get(username);
      if (s && s.lockedUntil > now) return Math.ceil((s.lockedUntil - now) / 1000);
      return 0;
    },
    fail(username, now = Date.now()) {
      const s = state.get(username) || { count: 0, lockedUntil: 0 };
      if (s.lockedUntil && s.lockedUntil <= now) { s.count = 0; s.lockedUntil = 0; }
      s.count += 1;
      if (s.count >= threshold) s.lockedUntil = now + minutes * 60_000;
      state.set(username, s);
      return s;
    },
    succeed(username) { state.delete(username); },
    reset: () => state.clear(),
  };
}

module.exports = { createRateLimiter, createLockout };
