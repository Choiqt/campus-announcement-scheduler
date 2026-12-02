'use strict';
/**
 * Functional, validation, authentication, authorization and hardening tests.
 * Test IDs (TC-xx) match docs/TEST_PLAN.md.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../testlib/helpers');

let t;
before(async () => { t = await startTestServer(); });
after(async () => { await t.stop(); });

test('TC-01 health and readiness endpoints respond', async () => {
  const h = await t.api('GET', '/health');
  assert.equal(h.status, 200);
  assert.equal(h.json.status, 'ok');
  const r = await t.api('GET', '/ready');
  assert.equal(r.status, 200);
  assert.equal(r.json.checks.storage, 'ok');
  assert.equal(r.json.checks.gateway, 'reachable');
});

test('TC-02 login succeeds with valid credentials and returns a token, never the hash', async () => {
  const r = await t.api('POST', '/api/auth/login', { body: { username: 'organizer1', password: 'Test-Only-Password-1' } });
  assert.equal(r.status, 200);
  assert.ok(r.json.token);
  assert.equal(r.json.user.role, 'ORGANIZER');
  assert.equal(r.json.user.passwordHash, undefined);
});

test('TC-03 login with wrong password gives a generic 401', async () => {
  const r = await t.api('POST', '/api/auth/login', { body: { username: 'organizer1', password: 'wrong' } });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'INVALID_CREDENTIALS');
  const u = await t.api('POST', '/api/auth/login', { body: { username: 'nobody', password: 'wrong' } });
  assert.equal(u.status, 401);
  assert.equal(u.json.error.message, r.json.error.message, 'unknown user and wrong password look identical');
});

test('TC-04 account locks after repeated failures (429 LOGIN_LOCKED)', async () => {
  for (let i = 0; i < 5; i++) await t.api('POST', '/api/auth/login', { body: { username: 'organizer2', password: 'bad' } });
  const r = await t.api('POST', '/api/auth/login', { body: { username: 'organizer2', password: 'Test-Only-Password-1' } });
  assert.equal(r.status, 429);
  assert.equal(r.json.error.code, 'LOGIN_LOCKED');
  assert.ok(r.headers.get('retry-after'));
  t.svc.app.resetLimits();
});

test('TC-05 missing or tampered token is rejected with 401', async () => {
  const none = await t.api('GET', '/api/announcements');
  assert.equal(none.status, 401);
  const token = await t.login('organizer1');
  const tampered = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
  const bad = await t.api('GET', '/api/announcements', { token: tampered });
  assert.equal(bad.status, 401);
  assert.equal(bad.json.error.code, 'UNAUTHENTICATED');
});

test('TC-06 logout revokes the token', async () => {
  const token = await t.login('organizer1');
  assert.equal((await t.api('POST', '/api/auth/logout', { token })).status, 204);
  assert.equal((await t.api('GET', '/api/auth/me', { token })).status, 401);
});

test('TC-07 organizer submits an announcement: 201, slot becomes RESERVED, contact not exposed', async () => {
  const token = await t.login('organizer1');
  const slot = await t.freeSlot(token, 'web-banner');
  const r = await t.api('POST', '/api/announcements', { token, body: t.validBody(slot.id) });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.item.status, 'PENDING_REVIEW');
  assert.equal(r.json.item.contactEnc, undefined);
  assert.ok(!r.text.includes('events@example.edu'), 'contact email must not be in the response');
  const date = slot.campusDate;
  const s = await t.api('GET', `/api/slots?date=${date}&channelId=web-banner`, { token });
  assert.equal(s.json.items.find((x) => x.id === slot.id).status, 'RESERVED');
  // stored encrypted at rest
  const stored = t.svc.store.data.announcements.find((a) => a.id === r.json.item.id);
  assert.match(stored.contactEnc, /^v1:/);
  assert.ok(!JSON.stringify(stored).includes('events@example.edu'));
});

test('TC-08 invalid input returns 422 with per-field messages', async () => {
  const token = await t.login('organizer1');
  const slot = await t.freeSlot(token, 'led-main-gate');
  const r = await t.api('POST', '/api/announcements', {
    token,
    body: { slotId: slot.id, title: 'Hi', body: 'x'.repeat(200), audience: 'ALIENS', category: '', contactEmail: 'not-an-email', contactPhone: '123' },
  });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.code, 'VALIDATION_FAILED');
  for (const f of ['title', 'body', 'audience', 'category', 'contactEmail', 'contactPhone']) assert.ok(r.json.error.fields[f], `missing field error ${f}`);
});

test('TC-09 HTML / script content is rejected (boundary validation)', async () => {
  const token = await t.login('organizer1');
  const slot = await t.freeSlot(token, 'email-bulletin');
  const r = await t.api('POST', '/api/announcements', { token, body: t.validBody(slot.id, { body: 'Hello <script>alert(1)</script> everyone' }) });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.fields.body);
});

test('TC-10 double booking the same slot returns 409 SLOT_UNAVAILABLE', async () => {
  const a = await t.login('organizer1');
  const b = await t.login('organizer2');
  const slot = await t.freeSlot(a, 'pa-system');
  const [r1, r2] = await Promise.all([
    t.api('POST', '/api/announcements', { token: a, body: t.validBody(slot.id) }),
    t.api('POST', '/api/announcements', { token: b, body: t.validBody(slot.id) }),
  ]);
  const codes = [r1.status, r2.status].sort();
  assert.deepEqual(codes, [201, 409]);
  const loser = r1.status === 409 ? r1 : r2;
  assert.equal(loser.json.error.code, 'SLOT_UNAVAILABLE');
});

test('TC-11 duplicate submission with the same Idempotency-Key is replayed, not duplicated', async () => {
  const token = await t.login('organizer2');
  const slot = await t.freeSlot(token, 'web-banner', 2);
  const headers = { 'idempotency-key': 'form-submit-0001' };
  const body = t.validBody(slot.id);
  const r1 = await t.api('POST', '/api/announcements', { token, body, headers });
  const r2 = await t.api('POST', '/api/announcements', { token, body, headers });
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);
  assert.equal(r2.headers.get('idempotent-replayed'), 'true');
  assert.equal(r1.json.item.id, r2.json.item.id);
  const count = t.svc.store.data.announcements.filter((x) => x.slotId === slot.id).length;
  assert.equal(count, 1);
  const r3 = await t.api('POST', '/api/announcements', { token, body: { ...body, title: 'Different title here' }, headers });
  assert.equal(r3.status, 409);
  assert.equal(r3.json.error.code, 'IDEMPOTENCY_CONFLICT');
});

test('TC-12 slots inside the minimum lead time cannot be booked', async () => {
  const token = await t.login('organizer1');
  const soon = t.svc.store.data.slots.find((s) => s.status === 'AVAILABLE' && Date.parse(s.startsAt) > Date.now() && Date.parse(s.startsAt) < Date.now() + 2 * 3_600_000)
    || t.svc.store.data.slots.find((s) => s.status === 'AVAILABLE' && Date.parse(s.startsAt) < Date.now());
  assert.ok(soon, 'expected a slot that is too soon or already past');
  const r = await t.api('POST', '/api/announcements', { token, body: t.validBody(soon.id) });
  assert.equal(r.status, 422);
  assert.match(r.json.error.fields.slotId, /at least/);
});

test('TC-13 organizer cannot approve (403) and cannot see others’ records (404)', async () => {
  const org1 = await t.login('organizer1');
  const org2 = await t.login('organizer2');
  const slot = await t.freeSlot(org2, 'email-bulletin', 3);
  const created = await t.api('POST', '/api/announcements', { token: org2, body: t.validBody(slot.id) });
  const id = created.json.item.id;
  const approve = await t.api('POST', `/api/announcements/${id}/approve`, { token: org2, body: {} });
  assert.equal(approve.status, 403);
  assert.equal(approve.json.error.code, 'FORBIDDEN');
  const peek = await t.api('GET', `/api/announcements/${id}`, { token: org1 });
  assert.equal(peek.status, 404);
  const list = await t.api('GET', '/api/announcements', { token: org1 });
  assert.ok(list.json.items.every((a) => a.organizerName.startsWith('Cedrick')));
});

test('TC-14 unknown announcement id returns 404', async () => {
  const token = await t.login('approver1');
  const r = await t.api('GET', '/api/announcements/ann_doesnotexist', { token });
  assert.equal(r.status, 404);
  assert.equal(r.json.error.code, 'NOT_FOUND');
});

test('TC-15 approver approves: announcement APPROVED, slot APPROVED, organizer notified', async () => {
  const org = await t.login('organizer1');
  const apr = await t.login('approver1');
  const slot = await t.freeSlot(org, 'led-main-gate', 1);
  const c = await t.api('POST', '/api/announcements', { token: org, body: t.validBody(slot.id) });
  const r = await t.api('POST', `/api/announcements/${c.json.item.id}/approve`, { token: apr, body: { note: 'OK' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.item.status, 'APPROVED');
  assert.equal(t.svc.store.data.slots.find((s) => s.id === slot.id).status, 'APPROVED');
  const n = await t.api('GET', '/api/notifications', { token: org });
  assert.ok(n.json.items.some((x) => x.type === 'APPROVED' && x.announcementId === c.json.item.id));
  // approving twice is an invalid state transition
  const again = await t.api('POST', `/api/announcements/${c.json.item.id}/approve`, { token: apr, body: {} });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'INVALID_STATE');
});

test('TC-16 sensitive announcement needs an approval note (human control)', async () => {
  const org = await t.login('organizer1');
  const apr = await t.login('approver1');
  const slot = await t.freeSlot(org, 'pa-system', 1);
  const c = await t.api('POST', '/api/announcements', {
    token: org, body: t.validBody(slot.id, { category: 'ADVISORY', title: 'Classes suspended Friday', body: 'Classes are suspended on Friday due to a typhoon warning.' }),
  });
  assert.equal(c.json.item.sensitive, true);
  const noNote = await t.api('POST', `/api/announcements/${c.json.item.id}/approve`, { token: apr, body: {} });
  assert.equal(noNote.status, 422);
  const ok = await t.api('POST', `/api/announcements/${c.json.item.id}/approve`, { token: apr, body: { note: 'Confirmed with the VP for Academics.' } });
  assert.equal(ok.status, 200);
});

test('TC-17 reject requires a reason and releases the slot back to AVAILABLE', async () => {
  const org = await t.login('organizer2');
  const apr = await t.login('approver1');
  const slot = await t.freeSlot(org, 'web-banner', 4);
  const c = await t.api('POST', '/api/announcements', { token: org, body: t.validBody(slot.id) });
  const noReason = await t.api('POST', `/api/announcements/${c.json.item.id}/reject`, { token: apr, body: {} });
  assert.equal(noReason.status, 422);
  const r = await t.api('POST', `/api/announcements/${c.json.item.id}/reject`, { token: apr, body: { reason: 'Please add the venue.' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.item.status, 'REJECTED');
  assert.equal(t.svc.store.data.slots.find((s) => s.id === slot.id).status, 'AVAILABLE');
});

test('TC-18 organizer can cancel own pending item; slot released', async () => {
  const org = await t.login('organizer2');
  const slot = await t.freeSlot(org, 'pa-system', 5);
  const c = await t.api('POST', '/api/announcements', { token: org, body: t.validBody(slot.id) });
  const r = await t.api('POST', `/api/announcements/${c.json.item.id}/cancel`, { token: org, body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.json.item.status, 'CANCELLED');
  assert.equal(t.svc.store.data.slots.find((s) => s.id === slot.id).status, 'AVAILABLE');
});

test('TC-19 contact details: approver can decrypt (audited); organizer forbidden', async () => {
  const org = await t.login('organizer1');
  const apr = await t.login('approver1');
  const slot = await t.freeSlot(org, 'email-bulletin', 6);
  const c = await t.api('POST', '/api/announcements', { token: org, body: t.validBody(slot.id) });
  const id = c.json.item.id;
  assert.equal((await t.api('GET', `/api/announcements/${id}/contact`, { token: org })).status, 403);
  const r = await t.api('GET', `/api/announcements/${id}/contact`, { token: apr });
  assert.equal(r.status, 200);
  assert.equal(r.json.contact.email, 'events@example.edu');
  assert.ok(t.svc.store.data.audit.some((e) => e.action === 'CONTACT_VIEWED' && e.entityId === id));
});

test('TC-20 tampered ciphertext is detected and fails safely (no data shown)', async () => {
  const org = await t.login('organizer1');
  const apr = await t.login('approver1');
  const adm = await t.login('admin1');
  const slot = await t.freeSlot(org, 'led-main-gate', 2);
  const c = await t.api('POST', '/api/announcements', { token: org, body: t.validBody(slot.id) });
  const id = c.json.item.id;
  assert.equal((await t.api('POST', `/api/admin/lab/tamper/${id}`, { token: adm, body: {} })).status, 200);
  const r = await t.api('GET', `/api/announcements/${id}/contact`, { token: apr });
  assert.equal(r.status, 500);
  assert.equal(r.json.error.code, 'DATA_INTEGRITY_ERROR');
  assert.ok(!r.text.includes('@'), 'no partial plaintext leaks');
});

test('TC-21 malformed JSON -> 400, wrong content type -> 415, oversize body -> 413', async () => {
  const token = await t.login('organizer1');
  const bad = await t.api('POST', '/api/announcements', { token, raw: '{"title": ' });
  assert.equal(bad.status, 400);
  const ct = await t.api('POST', '/api/announcements', { token, raw: 'title=x', headers: { 'content-type': 'text/plain' } });
  assert.equal(ct.status, 415);
  const big = await t.api('POST', '/api/announcements', { token, body: { body: 'x'.repeat(20_000) } });
  assert.equal(big.status, 413);
});

test('TC-22 security headers are present and errors contain no stack traces', async () => {
  const r = await t.api('GET', '/api/does-not-exist');
  assert.equal(r.status, 404);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.ok(r.headers.get('x-correlation-id'));
  assert.ok(!/at .*\.js:\d+/.test(r.text));
});

test('TC-23 CORS allows localhost dev origins and refuses unknown origins', async () => {
  const ok = await t.api('OPTIONS', '/api/announcements', { headers: { origin: 'http://localhost:5000' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5000');
  const evil = await t.api('OPTIONS', '/api/announcements', { headers: { origin: 'https://evil.example.com' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
});

test('TC-24 login rate limiting returns 429 with Retry-After', async () => {
  const t2 = await startTestServer({ RATE_LIMIT_LOGIN_PER_MINUTE: '3' });
  try {
    let last;
    for (let i = 0; i < 4; i++) last = await t2.api('POST', '/api/auth/login', { body: { username: `x${i}`, password: 'y' } });
    assert.equal(last.status, 429);
    assert.equal(last.json.error.code, 'RATE_LIMITED');
    assert.ok(last.headers.get('retry-after'));
  } finally { await t2.stop(); }
});

test('TC-25 admin-only operations are forbidden to approvers; failure injection blocked in production', async () => {
  const apr = await t.login('approver1');
  assert.equal((await t.api('POST', '/api/admin/jobs/run', { token: apr, body: {} })).status, 403);
  assert.equal((await t.api('PUT', '/api/admin/gateway/mode', { token: apr, body: { name: 'down' } })).status, 403);
  const p = await startTestServer({ APP_ENV: 'production', CORS_ALLOW_LOCALHOST: 'false' });
  try {
    const adm = await p.login('admin1');
    const r = await p.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'down' } });
    assert.equal(r.status, 403);
  } finally { await p.stop(); }
});

test('TC-26 pending limit per organizer is enforced (business rule)', async () => {
  const t3 = await startTestServer({ MAX_PENDING_PER_ORGANIZER: '1' });
  try {
    const org = await t3.login('organizer2'); // seed already gives organizer2 one pending item
    const slot = await t3.freeSlot(org);
    const r = await t3.api('POST', '/api/announcements', { token: org, body: t3.validBody(slot.id) });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'PENDING_LIMIT_REACHED');
  } finally { await t3.stop(); }
});

test('TC-27 public board lists only published items and no personal data', async () => {
  const r = await t.api('GET', '/api/board');
  assert.equal(r.status, 200);
  for (const it of r.json.items) {
    assert.equal(it.contactEnc, undefined);
    assert.equal(it.organizerId, undefined);
  }
});
