'use strict';
/**
 * Week 14 secure data exchange tests: authenticated encryption, password
 * hashing, token integrity, and gateway signature / replay / minimization checks.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const C = require('../src/security/crypto');
const { startTestServer } = require('../testlib/helpers');

const key = crypto.randomBytes(32);

test('TC-50 AES-256-GCM round trip; every ciphertext uses a fresh IV', () => {
  const a = C.encrypt('secret@example.edu', key, 'ann_1');
  const b = C.encrypt('secret@example.edu', key, 'ann_1');
  assert.notEqual(a, b);
  assert.equal(C.decrypt(a, key, 'ann_1'), 'secret@example.edu');
});

test('TC-51 altered ciphertext, wrong key, or swapped record (AAD) all fail', () => {
  const env = C.encrypt('hello', key, 'ann_1');
  const parts = env.split(':');
  const ct = Buffer.from(parts[3], 'base64'); ct[0] ^= 1; parts[3] = ct.toString('base64');
  assert.throws(() => C.decrypt(parts.join(':'), key, 'ann_1'));
  assert.throws(() => C.decrypt(env, crypto.randomBytes(32), 'ann_1'));
  assert.throws(() => C.decrypt(env, key, 'ann_2'), 'ciphertext moved to another record is rejected');
});

test('TC-52 passwords are salted scrypt hashes and verify correctly', () => {
  const h1 = C.hashPassword('Pa55word!');
  const h2 = C.hashPassword('Pa55word!');
  assert.notEqual(h1, h2);
  assert.ok(h1.startsWith('scrypt$'));
  assert.ok(C.verifyPassword('Pa55word!', h1));
  assert.ok(!C.verifyPassword('wrong', h1));
});

test('TC-53 session tokens: altered payload or expiry is rejected', () => {
  const secret = 'x'.repeat(40);
  const now = Math.floor(Date.now() / 1000);
  const tok = C.signToken({ sub: 'u1', role: 'ORGANIZER', exp: now + 60 }, secret);
  assert.equal(C.verifyToken(tok, secret).sub, 'u1');
  const [body, sig] = tok.split('.');
  const forged = Buffer.from(JSON.stringify({ sub: 'u1', role: 'ADMIN', exp: now + 60 })).toString('base64url');
  assert.equal(C.verifyToken(`${forged}.${sig}`, secret), null, 'role escalation by editing the token fails');
  assert.equal(C.verifyToken(C.signToken({ sub: 'u1', exp: now - 1 }, secret), secret), null, 'expired');
  assert.equal(C.verifyToken(`${body}.${sig}`, 'y'.repeat(40)), null, 'wrong secret');
});

// ---- gateway receiver checks (direct HTTP, as an attacker on the network would) ----
let t;
before(async () => { t = await startTestServer(); });
after(async () => { await t.stop(); });

function signed(body, { secret = t.svc.cfg.gatewaySecret, ts = Math.floor(Date.now() / 1000), nonce = crypto.randomBytes(8).toString('hex'), key: idem = `k-${Math.random()}` } = {}) {
  const raw = JSON.stringify(body);
  return {
    raw,
    headers: {
      'content-type': 'application/json',
      'x-gateway-timestamp': String(ts),
      'x-gateway-nonce': nonce,
      'x-gateway-signature': C.signMessage(secret, String(ts), nonce, raw),
      'idempotency-key': idem,
    },
  };
}
const post = (req) => fetch(`${t.svc.cfg.gatewayUrl}/v1/announcements`, { method: 'POST', headers: req.headers, body: req.raw });
const msg = { announcementId: 'ann_x', title: 'Test title', body: 'Test body text' };

test('TC-54 gateway accepts a correctly signed, minimized message', async () => {
  const r = await post(signed(msg));
  assert.equal(r.status, 201);
});

test('TC-55 gateway rejects a forged signature and an altered body', async () => {
  assert.equal((await post(signed(msg, { secret: 'attacker-secret-attacker-secret-1234' }))).status, 401);
  const req = signed(msg);
  req.raw = req.raw.replace('Test title', 'Hacked title');
  assert.equal((await post(req)).status, 401);
});

test('TC-56 gateway rejects replayed and stale messages', async () => {
  const req = signed(msg);
  assert.equal((await post(req)).status, 201);
  const replay = await post({ ...req, headers: { ...req.headers, 'idempotency-key': 'different-key' } });
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).error.code, 'REPLAY_DETECTED');
  const stale = await post(signed(msg, { ts: Math.floor(Date.now() / 1000) - 3600 }));
  assert.equal(stale.status, 401);
});

test('TC-57 gateway refuses payloads with extra personal data (minimization)', async () => {
  const r = await post(signed({ ...msg, contactEmail: 'someone@example.edu' }));
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error.code, 'UNEXPECTED_FIELDS');
});

test('TC-58 repository secret scan finds no committed secrets', async () => {
  const { scan } = require('../scripts/secret-scan');
  const findings = scan();
  assert.deepEqual(findings, [], JSON.stringify(findings, null, 2));
});
