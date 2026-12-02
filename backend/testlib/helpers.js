'use strict';
/** Test harness: starts an isolated API + gateway on random ports with in-memory data. */
const crypto = require('node:crypto');
const { loadConfig } = require('../src/config');
const { startServices } = require('../src/server');

const PASSWORD = 'Test-Only-Password-1';

async function startTestServer(overrides = {}) {
  const cfg = loadConfig({
    env: {
      APP_ENV: 'test',
      PORT: '0',
      GATEWAY_PORT: '0',
      TOKEN_SECRET: crypto.randomBytes(32).toString('hex'),
      DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
      GATEWAY_SHARED_SECRET: crypto.randomBytes(32).toString('hex'),
      DEMO_PASSWORD: PASSWORD,
      LOG_FILE: '',
      LOG_TO_CONSOLE: 'false',
      JOB_INTERVAL_SECONDS: '0',
      RETRY_BASE_DELAY_MS: '10',
      RETRY_MAX_DELAY_MS: '40',
      GATEWAY_TIMEOUT_MS: '300',
      PUBLISH_WINDOW_HOURS: String(24 * 30),
      RATE_LIMIT_GENERAL_PER_MINUTE: '100000',
      RATE_LIMIT_LOGIN_PER_MINUTE: '1000',
      ...overrides,
    },
  });
  const svc = await startServices(cfg, { memoryStore: true, startScheduler: false });

  async function api(method, path, { token, body, headers = {}, raw } = {}) {
    const res = await fetch(`${svc.baseUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined || raw !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, headers: res.headers, text };
  }

  async function login(username) {
    const r = await api('POST', '/api/auth/login', { body: { username, password: PASSWORD } });
    if (r.status !== 200) throw new Error(`login failed for ${username}: ${r.status} ${r.text}`);
    return r.json.token;
  }

  /** First bookable slot (optionally on a channel) found in the next days. */
  async function freeSlot(token, channelId, skip = 0) {
    for (let i = 1; i <= 10; i++) {
      const date = new Date(Date.now() + i * 86_400_000 + 8 * 3_600_000).toISOString().slice(0, 10);
      const q = `/api/slots?date=${date}${channelId ? `&channelId=${channelId}` : ''}`;
      const r = await api('GET', q, { token });
      const free = r.json.items.filter((s) => s.bookable);
      if (free.length > skip) return free[skip];
      skip -= free.length;
    }
    throw new Error('no free slot');
  }

  const validBody = (slotId, extra = {}) => ({
    slotId,
    title: 'Org Fair at the Quadrangle',
    body: 'Join the student organization fair this Friday at the Quadrangle, 9AM to 4PM.',
    audience: 'STUDENTS',
    category: 'EVENT',
    contactEmail: 'events@example.edu',
    contactPhone: '09171234567',
    ...extra,
  });

  return { svc, api, login, freeSlot, validBody, stop: () => svc.stop() };
}

module.exports = { startTestServer, PASSWORD };
