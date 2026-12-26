export class SlidingWindowRateLimiter {
  constructor({ maxRequests = 5, windowMs = 10_000 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  peek(key, now = Date.now()) {
    const timestamps = this.hits.get(key) || [];
    const cutoff = now - this.windowMs;
    const recent = timestamps.filter((ts) => ts > cutoff);
    this.hits.set(key, recent);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0];
      const retryAfterMs = Math.max(100, oldest + this.windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs,
      };
    }

    return {
      allowed: true,
      remaining: this.maxRequests - recent.length,
      retryAfterMs: 0,
    };
  }

  consume(key, now = Date.now()) {
    const check = this.peek(key, now);
    if (!check.allowed) {
      return check;
    }
    const recent = this.hits.get(key) || [];
    recent.push(now);
    this.hits.set(key, recent);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterMs: 0,
    };
  }
}
