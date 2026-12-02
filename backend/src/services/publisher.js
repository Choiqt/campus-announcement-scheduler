'use strict';
/**
 * Client for the Campus Display Gateway (the bounded external service).
 * Reliability controls:
 *   - per-attempt timeout (AbortController)
 *   - bounded retries with exponential backoff + full jitter
 *   - transient vs permanent failure classification
 *   - circuit breaker (stops hammering a failing dependency)
 *   - Idempotency-Key so a retried request is never published twice
 * Security controls:
 *   - minimized payload (no contact details leave the system)
 *   - HMAC-SHA256 signature over timestamp + nonce + body (integrity, authenticity, replay protection)
 */
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { signMessage } = require('../security/crypto');

class CircuitBreaker {
  constructor({ failureThreshold, cooldownMs }, now = () => Date.now()) {
    this.threshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.now = now;
    this.failures = 0;
    this.state = 'CLOSED';
    this.openedAt = 0;
  }
  canRequest() {
    if (this.state === 'OPEN' && this.now() - this.openedAt >= this.cooldownMs) this.state = 'HALF_OPEN';
    return this.state !== 'OPEN';
  }
  success() { this.failures = 0; this.state = 'CLOSED'; }
  failure() {
    this.failures += 1;
    if (this.state === 'HALF_OPEN' || this.failures >= this.threshold) { this.state = 'OPEN'; this.openedAt = this.now(); }
  }
  snapshot() {
    this.canRequest();
    return { state: this.state, consecutiveFailures: this.failures, openedAt: this.openedAt ? new Date(this.openedAt).toISOString() : null };
  }
}

function backoffDelay(attempt, base, max) {
  const exp = Math.min(max, base * 2 ** (attempt - 1));
  return Math.round(exp / 2 + Math.random() * (exp / 2)); // "equal jitter": never zero, never above cap
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function postJson(urlStr, bodyStr, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(bodyStr), ...headers },
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* non-JSON body */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('timeout', () => { req.destroy(Object.assign(new Error(`timeout after ${timeoutMs}ms`), { code: 'ETIMEDOUT' })); });
    req.on('error', reject);
    req.end(bodyStr);
  });
}

function createPublisher(cfg, logger) {
  const breaker = new CircuitBreaker(cfg.breaker);

  function minimizedPayload(ann, channelName) {
    return {
      announcementId: ann.id,
      version: ann.version,
      channelId: ann.channelId,
      channelName,
      startsAt: ann.startsAt,
      title: ann.title,
      body: ann.body,
      audience: ann.audience,
    };
  }

  /**
   * @returns {Promise<{ok:true, ref:string, attempts:number, duplicate:boolean} |
   *                   {ok:false, kind:'PERMANENT'|'EXHAUSTED'|'CIRCUIT_OPEN', attempts:number, error:string}>}
   */
  async function publish(ann, channelName, { cid, log = logger } = {}) {
    const payload = minimizedPayload(ann, channelName);
    const raw = JSON.stringify(payload);
    const idemKey = `${ann.id}:v${ann.version}`;
    let lastError = '';

    for (let attempt = 1; attempt <= cfg.retry.maxAttempts; attempt++) {
      if (!breaker.canRequest()) {
        log.warn('gateway.circuit_open', { cid, announcementId: ann.id, attempt });
        return { ok: false, kind: 'CIRCUIT_OPEN', attempts: attempt - 1, error: 'Circuit breaker open: gateway recently failing' };
      }
      const ts = Math.floor(Date.now() / 1000).toString();
      const nonce = crypto.randomBytes(12).toString('hex');
      const started = Date.now();
      try {
        const res = await postJson(`${cfg.gatewayUrl}/v1/announcements`, raw, {
          'x-gateway-timestamp': ts,
          'x-gateway-nonce': nonce,
          'x-gateway-signature': signMessage(cfg.gatewaySecret, ts, nonce, raw),
          'idempotency-key': idemKey,
          'x-correlation-id': cid || '',
        }, cfg.retry.timeoutMs);
        const ms = Date.now() - started;

        if (res.status >= 200 && res.status < 300) {
          breaker.success();
          log.info('gateway.publish_ok', { cid, announcementId: ann.id, attempt, ms, duplicate: Boolean(res.json && res.json.duplicate) });
          return { ok: true, ref: res.json && res.json.ref, attempts: attempt, duplicate: Boolean(res.json && res.json.duplicate) };
        }
        const code = (res.json && res.json.error && res.json.error.code) || `HTTP_${res.status}`;
        lastError = `${res.status} ${code}`;
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          // Permanent / business-rule failure: retrying cannot help. The gateway is healthy.
          breaker.success();
          log.warn('gateway.publish_permanent_failure', { cid, announcementId: ann.id, attempt, status: res.status, code, ms });
          return { ok: false, kind: 'PERMANENT', attempts: attempt, error: lastError };
        }
        breaker.failure();
        log.warn('gateway.publish_transient_failure', { cid, announcementId: ann.id, attempt, status: res.status, code, ms });
      } catch (err) {
        breaker.failure();
        lastError = err.code === 'ETIMEDOUT' ? `TIMEOUT after ${cfg.retry.timeoutMs}ms` : `NETWORK ${err.code || err.message}`;
        log.warn('gateway.publish_transient_failure', { cid, announcementId: ann.id, attempt, error: lastError, ms: Date.now() - started });
      }
      if (attempt < cfg.retry.maxAttempts) {
        const delay = backoffDelay(attempt, cfg.retry.baseDelayMs, cfg.retry.maxDelayMs);
        log.info('gateway.retry_scheduled', { cid, announcementId: ann.id, nextAttempt: attempt + 1, delayMs: delay });
        await sleep(delay);
      }
    }
    return { ok: false, kind: 'EXHAUSTED', attempts: cfg.retry.maxAttempts, error: lastError };
  }

  return { publish, breaker };
}

module.exports = { createPublisher, CircuitBreaker, backoffDelay };
