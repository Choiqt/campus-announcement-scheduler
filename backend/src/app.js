'use strict';
/**
 * HTTP application: routing, authentication, authorization, validation
 * boundary, consistent errors, security headers, CORS, rate limiting,
 * metrics and static hosting of the compiled Flutter Web client.
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { E, HttpError, parseJsonBody } = require('./http');
const { signToken, verifyToken, verifyPassword, DUMMY_HASH, decrypt, sha256, newId } = require('./security/crypto');
const { createRateLimiter, createLockout } = require('./security/rateLimit');
const Ann = require('./services/announcements');
const { campusDate, SLOT_STATUS } = require('./services/slots');
const { dailySummary } = require('./services/scheduler');
const { buildSeed } = require('./seed');

const VERSION = '1.0.0';
const ROLES = ['ORGANIZER', 'APPROVER', 'ADMIN'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
  '.frag': 'text/plain', '.bin': 'application/octet-stream',
};

function createApp({ cfg, store, logger, publisher, scheduler, gateway }) {
  const startedAt = Date.now();
  const loginLimiter = createRateLimiter({ limit: cfg.rateLimit.loginPerMinute });
  const generalLimiter = createRateLimiter({ limit: cfg.rateLimit.generalPerMinute });
  const lockout = createLockout(cfg.lockout);
  const metrics = { requests: 0, byStatus: {}, byRoute: {}, latencies: [] };
  const routes = [];

  const route = (method, pattern, opts, handler) => routes.push({ method, parts: pattern.split('/').filter(Boolean), opts, handler });

  function match(method, pathname) {
    const segs = pathname.split('/').filter(Boolean);
    let methodMismatch = false;
    for (const r of routes) {
      if (r.parts.length !== segs.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        if (r.parts[i].startsWith(':')) params[r.parts[i].slice(1)] = decodeURIComponent(segs[i]);
        else if (r.parts[i] !== segs[i]) { ok = false; break; }
      }
      if (!ok) continue;
      if (r.method !== method) { methodMismatch = true; continue; }
      return { r, params };
    }
    return methodMismatch ? { methodMismatch } : null;
  }

  // ------------------------------------------------------------------ auth
  function authenticate(req) {
    const h = String(req.headers.authorization || '');
    if (!h.startsWith('Bearer ')) return null;
    const payload = verifyToken(h.slice(7), cfg.tokenSecret);
    if (!payload) return null;
    if (store.data.revokedTokens.some((t) => t.jti === payload.jti)) return null;
    const user = store.data.users.find((u) => u.id === payload.sub && u.active);
    if (!user || user.role !== payload.role) return null;
    return { user, payload };
  }

  const publicUser = (u) => ({ id: u.id, username: u.username, displayName: u.displayName, role: u.role, organization: u.organization });

  // ------------------------------------------------------------------ routes
  route('GET', '/health', { auth: false }, () => ({ body: { status: 'ok', version: VERSION, uptimeSec: Math.round((Date.now() - startedAt) / 1000) } }));

  route('GET', '/ready', { auth: false }, async () => {
    const storage = store.healthy();
    const gw = await probeGateway(cfg.gatewayUrl);
    const breaker = publisher.breaker.snapshot();
    const status = !storage ? 'not_ready' : (gw && breaker.state === 'CLOSED' ? 'ready' : 'degraded');
    return {
      status: storage ? 200 : 503,
      body: { status, checks: { storage: storage ? 'ok' : 'fail', config: 'ok', gateway: gw ? 'reachable' : 'unreachable', circuitBreaker: breaker.state }, version: VERSION },
    };
  });

  route('POST', '/api/auth/login', { auth: false, limiter: 'login' }, async (ctx) => {
    const username = typeof ctx.body.username === 'string' ? ctx.body.username.trim().toLowerCase() : '';
    const password = typeof ctx.body.password === 'string' ? ctx.body.password : '';
    const fields = {};
    if (!username) fields.username = 'Username is required.';
    if (!password) fields.password = 'Password is required.';
    if (username.length > 64) fields.username = 'Username is too long.';
    if (password.length > 128) fields.password = 'Password is too long.';
    if (Object.keys(fields).length) throw E.validation(fields);

    const locked = lockout.isLocked(username);
    if (locked) throw E.rateLimited(locked, 'LOGIN_LOCKED', `Too many failed sign-in attempts. Try again in ${Math.ceil(locked / 60)} minute(s).`);

    const user = store.data.users.find((u) => u.username === username && u.active);
    const ok = verifyPassword(password, user ? user.passwordHash : DUMMY_HASH) && Boolean(user);
    if (!ok) {
      const s = lockout.fail(username);
      ctx.log.warn('auth.login_failed', { username, failures: s.count, ip: ctx.ip });
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect username or password.');
    }
    lockout.succeed(username);
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + cfg.tokenTtlMinutes * 60;
    const token = signToken({ sub: user.id, role: user.role, jti: newId('jti'), iat, exp }, cfg.tokenSecret);
    store.update((d) => Ann.audit(d, { actor: user.username, action: 'LOGIN', entityId: user.id, details: { ip: ctx.ip }, cid: ctx.cid }));
    ctx.log.info('auth.login_ok', { username: user.username, role: user.role });
    return { body: { token, expiresAt: new Date(exp * 1000).toISOString(), user: publicUser(user) } };
  });

  route('POST', '/api/auth/logout', { auth: true }, (ctx) => {
    store.update((d) => {
      const now = Math.floor(Date.now() / 1000);
      d.revokedTokens = d.revokedTokens.filter((t) => t.exp > now);
      d.revokedTokens.push({ jti: ctx.token.jti, exp: ctx.token.exp });
      Ann.audit(d, { actor: ctx.user.username, action: 'LOGOUT', entityId: ctx.user.id, cid: ctx.cid });
    });
    return { status: 204 };
  });

  route('GET', '/api/auth/me', { auth: true }, (ctx) => ({ body: { user: publicUser(ctx.user), expiresAt: new Date(ctx.token.exp * 1000).toISOString() } }));

  route('GET', '/api/channels', { auth: true }, () => ({ body: { items: store.data.channels } }));

  route('GET', '/api/slots', { auth: true }, (ctx) => {
    const date = ctx.query.get('date') || campusDate(Date.now(), cfg.campusUtcOffset);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw E.validation({ date: 'Use the format YYYY-MM-DD.' });
    const channelId = ctx.query.get('channelId');
    const status = ctx.query.get('status');
    if (status && !Object.values(SLOT_STATUS).includes(status)) throw E.validation({ status: 'Unknown slot status.' });
    const d = store.data;
    const earliest = Date.now() + cfg.minLeadHours * 3_600_000;
    const items = d.slots
      .filter((s) => s.campusDate === date && (!channelId || s.channelId === channelId) && (!status || s.status === status))
      .map((s) => {
        const a = s.announcementId ? d.announcements.find((x) => x.id === s.announcementId) : null;
        const mine = Boolean(a && a.organizerId === ctx.user.id);
        const canSeeDetails = mine || ctx.user.role !== 'ORGANIZER';
        return {
          ...s,
          bookable: s.status === SLOT_STATUS.AVAILABLE && Date.parse(s.startsAt) >= earliest,
          mine,
          announcement: a && canSeeDetails ? { id: a.id, title: a.title, status: a.status, organizerName: a.organizerName } : null,
        };
      });
    return { body: { date, items, minLeadHours: cfg.minLeadHours } };
  });

  route('GET', '/api/announcements', { auth: true }, (ctx) => {
    const status = ctx.query.get('status');
    if (status && !Object.values(Ann.STATUS).includes(status)) throw E.validation({ status: 'Unknown status filter.' });
    const d = store.data;
    const items = d.announcements
      .filter((a) => (ctx.user.role === 'ORGANIZER' ? a.organizerId === ctx.user.id : true))
      .filter((a) => !status || a.status === status)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((a) => Ann.view(d, a));
    return { body: { items } };
  });

  route('POST', '/api/announcements', { auth: ['ORGANIZER'] }, (ctx) => {
    const key = String(ctx.req.headers['idempotency-key'] || '').trim();
    if (key && (key.length < 8 || key.length > 100)) throw E.validation({ idempotencyKey: 'Idempotency-Key must be 8-100 characters.' });
    const hash = sha256(JSON.stringify(ctx.body));
    if (key) {
      const prior = store.data.idempotency.find((i) => i.key === key && i.userId === ctx.user.id);
      if (prior) {
        if (prior.hash !== hash) throw E.conflict('IDEMPOTENCY_CONFLICT', 'This request key was already used with different data.');
        ctx.log.info('announcement.idempotent_replay', { key });
        return { status: prior.status, body: prior.body, headers: { 'idempotent-replayed': 'true' } };
      }
    }
    const body = store.update((d) => {
      const ann = Ann.create(d, { user: ctx.user, raw: ctx.body, now: Date.now(), cfg, cid: ctx.cid });
      const view = { item: Ann.view(d, ann) };
      if (key) {
        const cutoff = Date.now() - 86_400_000;
        d.idempotency = d.idempotency.filter((i) => Date.parse(i.at) > cutoff);
        d.idempotency.push({ key, userId: ctx.user.id, hash, status: 201, body: view, at: new Date().toISOString() });
      }
      return view;
    });
    ctx.log.info('announcement.created', { announcementId: body.item.id, slotId: body.item.slotId, sensitive: body.item.sensitive });
    return { status: 201, body };
  });

  route('GET', '/api/announcements/:id', { auth: true }, (ctx) => {
    const d = store.data;
    const a = Ann.getOr404(d, ctx.params.id, ctx.user);
    return { body: { item: Ann.view(d, a) } };
  });

  route('GET', '/api/announcements/:id/audit', { auth: true }, (ctx) => {
    const d = store.data;
    const a = Ann.getOr404(d, ctx.params.id, ctx.user);
    const items = d.audit.filter((e) => e.entityId === a.id || (e.entityId === a.slotId && e.details && e.details.announcementId === a.id));
    return { body: { items } };
  });

  route('GET', '/api/announcements/:id/contact', { auth: ['APPROVER', 'ADMIN'] }, (ctx) => {
    const a = Ann.getOr404(store.data, ctx.params.id);
    let contact;
    try {
      contact = JSON.parse(decrypt(a.contactEnc, cfg.dataKey, a.id));
    } catch {
      ctx.log.error('security.integrity_failure', { announcementId: a.id });
      store.update((d) => Ann.audit(d, { actor: ctx.user.username, action: 'CONTACT_INTEGRITY_FAILURE', entityId: a.id, cid: ctx.cid }));
      throw new HttpError(500, 'DATA_INTEGRITY_ERROR', 'Stored contact details failed the integrity check and were not shown.');
    }
    store.update((d) => Ann.audit(d, { actor: ctx.user.username, action: 'CONTACT_VIEWED', entityId: a.id, cid: ctx.cid }));
    return { body: { contact } };
  });

  const command = (fn, logMsg) => (ctx) => {
    const body = store.update((d) => {
      const a = fn(d, { user: ctx.user, id: ctx.params.id, now: Date.now(), cid: ctx.cid, note: ctx.body.note, reason: ctx.body.reason });
      return { item: Ann.view(d, a) };
    });
    ctx.log.info(logMsg, { announcementId: ctx.params.id });
    return { body };
  };
  route('POST', '/api/announcements/:id/approve', { auth: ['APPROVER'] }, command(Ann.approve, 'announcement.approved'));
  route('POST', '/api/announcements/:id/reject', { auth: ['APPROVER'] }, command(Ann.reject, 'announcement.rejected'));
  route('POST', '/api/announcements/:id/cancel', { auth: ['ORGANIZER', 'ADMIN'] }, command(Ann.cancel, 'announcement.cancelled'));
  route('POST', '/api/announcements/:id/retry', { auth: ['ADMIN'] }, command(Ann.retry, 'announcement.retry_requested'));

  const myNotifications = (d, u) => d.notifications.filter((n) => n.userId === u.id || (n.role && n.role === u.role));
  route('GET', '/api/notifications', { auth: true }, (ctx) => {
    const items = myNotifications(store.data, ctx.user).slice(-50).reverse();
    return { body: { items, unread: items.filter((n) => !n.read).length } };
  });
  route('POST', '/api/notifications/read-all', { auth: true }, (ctx) => {
    store.update((d) => myNotifications(d, ctx.user).forEach((n) => { n.read = true; }));
    return { status: 204 };
  });

  route('GET', '/api/board', { auth: false }, () => {
    const d = store.data;
    const since = Date.now() - 86_400_000;
    const items = d.announcements
      .filter((a) => a.status === Ann.STATUS.PUBLISHED && Date.parse(a.startsAt) >= since)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((a) => ({ id: a.id, title: a.title, body: a.body, audience: a.audience, startsAt: a.startsAt, channelName: Ann.view(d, a).channelName }));
    return { body: { items } };
  });

  // ---- admin / operations
  route('POST', '/api/admin/jobs/run', { auth: ['ADMIN'] }, async (ctx) => {
    const run = await scheduler.runOnce({ trigger: 'manual', actor: ctx.user.username, cid: ctx.cid });
    if (run.skipped) throw E.conflict('JOB_ALREADY_RUNNING', run.reason);
    return { body: { run } };
  });
  route('GET', '/api/admin/jobs', { auth: ['ADMIN'] }, () => ({ body: { items: store.data.jobRuns.slice(-50).reverse(), running: scheduler.isRunning() } }));

  route('GET', '/api/admin/gateway', { auth: ['ADMIN'] }, () => ({
    body: {
      mode: gateway ? gateway.getMode() : null, modes: gateway ? gateway.MODES : [], stats: gateway ? gateway.stats() : null,
      breaker: publisher.breaker.snapshot(), labControls: Boolean(gateway) && !cfg.isProduction,
    },
  }));
  route('PUT', '/api/admin/gateway/mode', { auth: ['ADMIN'] }, (ctx) => {
    if (!gateway || cfg.isProduction) throw E.forbidden('Failure injection is only available in the lab environment.');
    const name = String(ctx.body.name || '');
    if (!gateway.MODES.includes(name)) throw E.validation({ name: `Mode must be one of ${gateway.MODES.join(', ')}.` });
    const mode = gateway.setMode({ name, failCount: ctx.body.failCount, delayMs: ctx.body.delayMs });
    if (name === 'normal') publisher.breaker.success();
    store.update((d) => Ann.audit(d, { actor: ctx.user.username, action: 'LAB_GATEWAY_MODE_CHANGED', entityId: 'gateway', details: mode, cid: ctx.cid }));
    return { body: { mode } };
  });

  route('GET', '/api/admin/metrics', { auth: ['ADMIN'] }, () => {
    const lat = metrics.latencies.slice().sort((a, b) => a - b);
    const pct = (p) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))] : 0);
    const d = store.data;
    const byStatus = {};
    for (const a of d.announcements) byStatus[a.status] = (byStatus[a.status] || 0) + 1;
    return {
      body: {
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        http: { requests: metrics.requests, byStatus: metrics.byStatus, latencyMs: { p50: pct(50), p95: pct(95), p99: pct(99), samples: lat.length } },
        announcements: byStatus,
        jobs: { lastRun: scheduler.lastRun(), running: scheduler.isRunning(), intervalSeconds: cfg.jobIntervalSeconds },
        breaker: publisher.breaker.snapshot(),
        gateway: gateway ? { mode: gateway.getMode().name, ...gateway.stats() } : null,
        storage: store.stats(),
        memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      },
    };
  });

  route('GET', '/api/admin/summary', { auth: ['ADMIN', 'APPROVER'] }, (ctx) => {
    const date = ctx.query.get('date') || campusDate(Date.now(), cfg.campusUtcOffset);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw E.validation({ date: 'Use the format YYYY-MM-DD.' });
    return { body: dailySummary(store.data, date, cfg.campusUtcOffset) };
  });

  route('GET', '/api/admin/logs', { auth: ['ADMIN'] }, (ctx) => {
    const limit = Math.min(300, Math.max(1, Number(ctx.query.get('limit')) || 100));
    return { body: { items: logger.recent(limit).reverse() } };
  });

  route('GET', '/api/admin/audit', { auth: ['ADMIN'] }, (ctx) => {
    const limit = Math.min(500, Math.max(1, Number(ctx.query.get('limit')) || 100));
    return { body: { items: store.data.audit.slice(-limit).reverse() } };
  });

  route('POST', '/api/admin/reset-demo', { auth: ['ADMIN'] }, (ctx) => {
    if (cfg.isProduction) throw E.forbidden('Demo reset is disabled in production.');
    store.replaceAll(buildSeed(cfg));
    if (gateway) { gateway.reset(); gateway.setMode({ name: 'normal' }); }
    publisher.breaker.success();
    lockout.reset();
    ctx.log.warn('lab.demo_reset', { by: ctx.user.username });
    return { body: { ok: true, message: 'Demo data restored. Please sign in again.' } };
  });

  route('POST', '/api/admin/lab/tamper/:id', { auth: ['ADMIN'] }, (ctx) => {
    if (cfg.isProduction) throw E.forbidden('Lab tools are disabled in production.');
    store.update((d) => {
      const a = Ann.getOr404(d, ctx.params.id);
      const parts = a.contactEnc.split(':');
      const ct = Buffer.from(parts[3], 'base64');
      ct[0] ^= 0x01; // flip one bit of the ciphertext
      parts[3] = ct.toString('base64');
      a.contactEnc = parts.join(':');
      Ann.audit(d, { actor: ctx.user.username, action: 'LAB_CIPHERTEXT_TAMPERED', entityId: a.id, cid: ctx.cid });
    });
    return { body: { ok: true, message: 'One bit of the stored ciphertext was flipped. Viewing the contact should now fail safely.' } };
  });

  // ------------------------------------------------------------------ static
  function serveStatic(req, res, pathname) {
    const root = cfg.staticDir;
    if (!fs.existsSync(path.join(root, 'index.html'))) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8"><title>Campus Announcement Scheduler API</title>
<body style="font-family:system-ui;max-width:640px;margin:3rem auto;line-height:1.5">
<h1>Campus Announcement Scheduler API is running</h1>
<p>The Flutter Web client has not been built yet. In <code>frontend/</code> run:</p>
<pre>flutter pub get\nflutter build web --release</pre>
<p>then reload this page. Or run it in development with <code>flutter run -d chrome --web-port 5000</code>.</p>
<p>Health: <a href="/health">/health</a> &middot; Readiness: <a href="/ready">/ready</a></p></body>`);
      return;
    }
    let rel = decodeURIComponent(pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(path.resolve(root))) { res.writeHead(403).end(); return; } // path traversal guard
    let target = file;
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) target = path.join(root, 'index.html'); // SPA fallback
    const ext = path.extname(target).toLowerCase();
    const isIndex = target.endsWith('index.html') || target.endsWith('flutter_service_worker.js') || target.endsWith('flutter_bootstrap.js');
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': isIndex ? 'no-cache' : 'public, max-age=3600' });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(target).pipe(res);
  }

  // ------------------------------------------------------------------ main handler
  function corsHeaders(req) {
    const origin = req.headers.origin;
    if (!origin) return {};
    const allowed = cfg.corsOrigins.includes(origin)
      || (cfg.corsAllowLocalhost && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
    if (!allowed) return {};
    return {
      'access-control-allow-origin': origin,
      vary: 'Origin',
      'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
      'access-control-allow-headers': 'authorization,content-type,idempotency-key,x-correlation-id',
      'access-control-expose-headers': 'x-correlation-id,idempotent-replayed,retry-after',
      'access-control-max-age': '600',
    };
  }

  function baseHeaders(isApi) {
    const h = {
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    };
    if (isApi) {
      h['cache-control'] = 'no-store';
      h['content-security-policy'] = "default-src 'none'; frame-ancestors 'none'";
    }
    if (cfg.tlsCertFile) h['strict-transport-security'] = 'max-age=15552000';
    return h;
  }

  async function handler(req, res) {
    const t0 = process.hrtime.bigint();
    const inCid = String(req.headers['x-correlation-id'] || '');
    const cid = /^[A-Za-z0-9_-]{8,64}$/.test(inCid) ? inCid : newId('req');
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    const isApi = pathname.startsWith('/api/') || pathname === '/health' || pathname === '/ready';
    const ip = req.socket.remoteAddress || 'unknown';
    const log = logger.child({ cid });
    const headers = { ...baseHeaders(isApi), ...corsHeaders(req), 'x-correlation-id': cid };
    let status = 500;
    let routeKey = isApi ? 'unmatched' : 'static';

    const sendJson = (code, body, extra = {}) => {
      status = code;
      if (code === 204) { res.writeHead(204, { ...headers, ...extra }); res.end(); return; }
      res.writeHead(code, { ...headers, ...extra, 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };

    try {
      if (req.method === 'OPTIONS') { sendJson(204); return; }
      if (!isApi) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
        serveStatic(req, res, pathname);
        status = 200;
        return;
      }
      const m = match(req.method, pathname);
      if (!m) throw E.notFound('Unknown API route.');
      if (m.methodMismatch) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed for this route.');
      const { r, params } = m;
      routeKey = `${r.method} /${r.parts.join('/')}`;

      const g = generalLimiter.hit(ip);
      if (!g.allowed) throw E.rateLimited(g.retryAfterSec);
      if (r.opts.limiter === 'login') {
        const l = loginLimiter.hit(ip);
        if (!l.allowed) throw E.rateLimited(l.retryAfterSec);
      }

      const ctx = { req, res, params, query: url.searchParams, cid, ip, log, body: {} };
      if (r.opts.auth) {
        const a = authenticate(req);
        if (!a) throw E.unauthenticated(req.headers.authorization ? 'Your session is invalid or has expired. Please sign in again.' : undefined);
        ctx.user = a.user;
        ctx.token = a.payload;
        if (Array.isArray(r.opts.auth) && !r.opts.auth.includes(a.user.role)) {
          log.warn('authz.denied', { route: routeKey, username: a.user.username, role: a.user.role });
          throw E.forbidden();
        }
      }
      if (req.method === 'POST' || req.method === 'PUT') ctx.body = await parseJsonBody(req, cfg.maxBodyBytes);

      const out = (await r.handler(ctx)) || {};
      sendJson(out.status || 200, out.body, out.headers);
    } catch (err) {
      if (err instanceof HttpError) {
        const extra = err.status === 429 && err.extra.retryAfterSec ? { 'retry-after': String(err.extra.retryAfterSec) } : {};
        if (err.status >= 500) log.error('request.failed', { route: routeKey, code: err.code });
        sendJson(err.status, { error: { code: err.code, message: err.message, correlationId: cid, ...err.extra } }, extra);
      } else {
        // Unexpected: full detail only in the protected log, generic message to the client.
        log.error('request.unhandled_error', { route: routeKey, error: err.message, stack: err.stack });
        sendJson(500, { error: { code: 'INTERNAL', message: `Something went wrong on our side. Quote reference ${cid} when reporting it.`, correlationId: cid } });
      }
    } finally {
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      if (isApi) {
        metrics.requests++;
        const cls = `${Math.floor(status / 100)}xx`;
        metrics.byStatus[cls] = (metrics.byStatus[cls] || 0) + 1;
        metrics.latencies.push(Math.round(ms * 100) / 100);
        if (metrics.latencies.length > 2000) metrics.latencies.shift();
        log.info('http.request', { method: req.method, route: routeKey, status, ms: Math.round(ms * 10) / 10 });
      }
    }
  }

  return { handler, metrics, ROLES, resetLimits: () => { loginLimiter.reset(); generalLimiter.reset(); lockout.reset(); } };
}

function probeGateway(baseUrl) {
  return new Promise((resolve) => {
    try {
      const req = http.get(`${baseUrl}/health`, { timeout: 700 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.on('error', () => resolve(false));
    } catch { resolve(false); }
  });
}

module.exports = { createApp, VERSION };
