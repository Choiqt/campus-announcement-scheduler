'use strict';
/**
 * Mock "Campus Display Gateway" - stands in for the external display/notification
 * service owned by another office. It runs as a SEPARATE HTTP server (own port)
 * so the trust boundary is real: the API must sign every request.
 *
 * Receiver-side controls:
 *   - HMAC-SHA256 signature check (constant-time)      -> 401 BAD_SIGNATURE
 *   - timestamp freshness (+/- 300 s)                   -> 401 STALE_REQUEST
 *   - nonce replay cache                                -> 409 REPLAY_DETECTED
 *   - Idempotency-Key de-duplication                    -> 200 { duplicate: true }
 *   - strict schema / data minimization (no extra PII)  -> 422 UNEXPECTED_FIELDS
 *
 * Failure-injection modes (lab only, set through the admin API):
 *   normal | transient | permanent | timeout | slow-success | down
 */
const http = require('node:http');
const { signMessage, safeEqual, newId } = require('../security/crypto');

const MODES = ['normal', 'transient', 'permanent', 'timeout', 'slow-success', 'down'];
const ALLOWED_FIELDS = ['announcementId', 'version', 'channelId', 'channelName', 'startsAt', 'title', 'body', 'audience'];
const MAX_SKEW_SEC = 300;

function createGateway({ secret, logger }) {
  let mode = { name: 'normal', failCount: 2, delayMs: 5000 };
  const nonces = new Map(); // nonce -> expiry
  const byKey = new Map(); // idempotency key -> record
  const attempts = new Map(); // idempotency key -> attempts seen (for transient mode)
  const published = [];
  const stats = { received: 0, accepted: 0, duplicates: 0, rejectedSignature: 0, replays: 0, injectedFailures: 0 };
  const log = logger.child({ component: 'mock-gateway' });

  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const err = (res, status, code, message) => send(res, status, { error: { code, message } });

  function purgeNonces(nowSec) {
    for (const [n, exp] of nonces) if (exp < nowSec) nonces.delete(n);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://gateway');
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { status: 'ok', mode: mode.name });
    if (req.method === 'GET' && url.pathname === '/v1/announcements') return send(res, 200, { items: published.slice(-100) });
    if (req.method !== 'POST' || url.pathname !== '/v1/announcements') return err(res, 404, 'NOT_FOUND', 'Unknown route');

    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > 32_768) return err(res, 413, 'TOO_LARGE', 'Body too large'); chunks.push(c); }
    const raw = Buffer.concat(chunks).toString('utf8');
    stats.received++;
    const cid = req.headers['x-correlation-id'] || null;

    // 1. Authenticity + integrity
    const ts = String(req.headers['x-gateway-timestamp'] || '');
    const nonce = String(req.headers['x-gateway-nonce'] || '');
    const sig = String(req.headers['x-gateway-signature'] || '');
    const expected = signMessage(secret, ts, nonce, raw);
    if (!ts || !nonce || !sig || !safeEqual(sig, expected)) {
      stats.rejectedSignature++;
      log.warn('gateway.rejected_signature', { cid });
      return err(res, 401, 'BAD_SIGNATURE', 'Signature missing or invalid');
    }
    // 2. Freshness + replay
    const nowSec = Math.floor(Date.now() / 1000);
    if (!/^\d+$/.test(ts) || Math.abs(nowSec - Number(ts)) > MAX_SKEW_SEC) {
      return err(res, 401, 'STALE_REQUEST', 'Timestamp outside the allowed window');
    }
    purgeNonces(nowSec);
    if (nonces.has(nonce)) {
      stats.replays++;
      log.warn('gateway.replay_detected', { cid });
      return err(res, 409, 'REPLAY_DETECTED', 'Nonce already used');
    }
    nonces.set(nonce, nowSec + MAX_SKEW_SEC * 2);

    // 3. Schema + minimization
    let body;
    try { body = JSON.parse(raw); } catch { return err(res, 400, 'BAD_JSON', 'Invalid JSON'); }
    const extra = Object.keys(body).filter((k) => !ALLOWED_FIELDS.includes(k));
    if (extra.length) return err(res, 422, 'UNEXPECTED_FIELDS', `Fields not accepted: ${extra.join(', ')}`);
    if (!body.announcementId || !body.title || !body.body) return err(res, 422, 'MISSING_FIELDS', 'announcementId, title and body are required');

    // 4. Idempotency
    const key = String(req.headers['idempotency-key'] || '');
    if (!key) return err(res, 400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');
    if (byKey.has(key)) {
      stats.duplicates++;
      log.info('gateway.duplicate_suppressed', { cid, key });
      return send(res, 200, { ref: byKey.get(key).ref, duplicate: true });
    }

    // 5. Injected failures (lab)
    const n = (attempts.get(key) || 0) + 1;
    attempts.set(key, n);
    switch (mode.name) {
      case 'down':
        stats.injectedFailures++;
        return err(res, 503, 'UNAVAILABLE', 'Display gateway is down (injected)');
      case 'transient':
        if (n <= mode.failCount) { stats.injectedFailures++; return err(res, 503, 'TEMPORARILY_UNAVAILABLE', `Injected transient failure ${n}/${mode.failCount}`); }
        break;
      case 'permanent':
        stats.injectedFailures++;
        return err(res, 422, 'CONTENT_REJECTED', 'Display rejected the content (injected permanent failure)');
      case 'timeout':
        stats.injectedFailures++;
        await new Promise((r) => setTimeout(r, mode.delayMs));
        if (!res.destroyed) err(res, 504, 'UPSTREAM_TIMEOUT', 'Injected timeout');
        return undefined;
      default:
        break;
    }

    const record = { ref: newId('disp'), receivedAt: new Date().toISOString(), ...body };
    byKey.set(key, record);
    published.push(record);
    stats.accepted++;
    log.info('gateway.accepted', { cid, ref: record.ref, announcementId: body.announcementId, attempt: n });

    if (mode.name === 'slow-success' && n === 1) {
      // Recorded, but the response is slower than the client timeout. The client's retry must
      // be recognised as a duplicate, proving the idempotency control.
      stats.injectedFailures++;
      await new Promise((r) => setTimeout(r, mode.delayMs));
    }
    if (!res.destroyed) send(res, 201, { ref: record.ref, duplicate: false });
    return undefined;
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      log.error('gateway.error', { error: e.message });
      if (!res.headersSent) err(res, 500, 'INTERNAL', 'Gateway error');
    });
  });

  return {
    server,
    MODES,
    getMode: () => ({ ...mode }),
    setMode(next) {
      if (!MODES.includes(next.name)) throw new Error('Unknown mode');
      mode = {
        name: next.name,
        failCount: Math.min(10, Math.max(1, Number(next.failCount) || 2)),
        delayMs: Math.min(30_000, Math.max(100, Number(next.delayMs) || 5000)),
      };
      attempts.clear();
      log.warn('gateway.mode_changed', { mode });
      return { ...mode };
    },
    stats: () => ({ ...stats, publishedCount: published.length }),
    published: () => published.slice(),
    reset() { byKey.clear(); attempts.clear(); nonces.clear(); published.length = 0; Object.keys(stats).forEach((k) => { stats[k] = 0; }); },
  };
}

module.exports = { createGateway, MODES };
