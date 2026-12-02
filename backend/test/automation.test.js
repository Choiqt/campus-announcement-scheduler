'use strict';
/**
 * Automation / reliability tests (Week 13 + Week 15 dependency-failure cases).
 * Demonstrates: success, transient failure recovered by retry, permanent failure
 * routed to a human, timeout, duplicate suppression, circuit breaker, expiry,
 * crash recovery and manual retry.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../testlib/helpers');

let t; let org; let apr; let adm;

before(async () => {
  t = await startTestServer();
  org = await t.login('organizer1');
  apr = await t.login('approver1');
  adm = await t.login('admin1');
  // publish the seeded approved items so each test starts from a clean queue
  await t.api('POST', '/api/admin/jobs/run', { token: adm, body: {} });
});
after(async () => { await t.stop(); });
beforeEach(async () => {
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'normal' } });
});

let skip = 0;
async function approvedItem(channel = 'web-banner', extra = {}) {
  const slot = await t.freeSlot(org, channel, skip++);
  const c = await t.api('POST', '/api/announcements', { token: org, body: t.validBody(slot.id, extra) });
  assert.equal(c.status, 201, c.text);
  const a = await t.api('POST', `/api/announcements/${c.json.item.id}/approve`, { token: apr, body: { note: 'Approved in test' } });
  assert.equal(a.status, 200, a.text);
  return c.json.item.id;
}
const runJob = async () => (await t.api('POST', '/api/admin/jobs/run', { token: adm, body: {} })).json.run;
const get = async (id) => (await t.api('GET', `/api/announcements/${id}`, { token: adm })).json.item;

test('TC-30 normal run publishes an approved announcement in one attempt', async () => {
  const id = await approvedItem();
  const run = await runJob();
  assert.equal(run.outcome, 'OK');
  const a = await get(id);
  assert.equal(a.status, 'PUBLISHED');
  assert.equal(a.publish.attempts, 1);
  assert.ok(a.publish.gatewayRef.startsWith('disp_'));
  const board = await t.api('GET', '/api/board');
  assert.ok(board.json.items.some((x) => x.id === id));
});

test('TC-31 transient failure (2x 503) is recovered by bounded retry', async () => {
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'transient', failCount: 2 } });
  const id = await approvedItem('led-main-gate');
  const run = await runJob();
  const a = await get(id);
  assert.equal(a.status, 'PUBLISHED');
  assert.equal(a.publish.attempts, 3);
  assert.equal(run.counts.retriedOk, 1);
  const logs = t.svc.logger.recent(300).filter((l) => l.cid === run.id && l.msg === 'gateway.retry_scheduled');
  assert.equal(logs.length, 2, 'two retries were scheduled with backoff');
});

test('TC-32 permanent failure (422) is not retried and is routed to a human (NEEDS_ACTION)', async () => {
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'permanent' } });
  const id = await approvedItem('pa-system');
  await runJob();
  const a = await get(id);
  assert.equal(a.status, 'NEEDS_ACTION');
  assert.equal(a.publish.attempts, 1, 'no pointless retries for a permanent error');
  assert.match(a.publish.lastError, /CONTENT_REJECTED/);
  const n = await t.api('GET', '/api/notifications', { token: adm });
  assert.ok(n.json.items.some((x) => x.type === 'NEEDS_ACTION' && x.announcementId === id));

  // TC-33 manual recovery: admin retries after the cause is fixed
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'normal' } });
  const r = await t.api('POST', `/api/announcements/${id}/retry`, { token: adm, body: {} });
  assert.equal(r.status, 200);
  await runJob();
  assert.equal((await get(id)).status, 'PUBLISHED');
});

test('TC-34 timeouts exhaust the retry budget (no endless retry) and route to a human', async () => {
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'timeout', delayMs: 800 } });
  const id = await approvedItem('email-bulletin');
  const started = Date.now();
  await runJob();
  const a = await get(id);
  assert.equal(a.status, 'NEEDS_ACTION');
  assert.equal(a.publish.attempts, 3);
  assert.match(a.publish.lastError, /TIMEOUT/);
  assert.ok(Date.now() - started < 5000, 'bounded: run finishes quickly');
  await t.api('POST', `/api/announcements/${id}/cancel`, { token: adm, body: {} });
});

test('TC-35 slow success + retry is recognised as a duplicate (published exactly once)', async () => {
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'slow-success', delayMs: 800 } });
  const id = await approvedItem('web-banner');
  const run = await runJob();
  const a = await get(id);
  assert.equal(a.status, 'PUBLISHED');
  assert.equal(run.counts.duplicates, 1);
  const copies = t.svc.gateway.published().filter((p) => p.announcementId === id);
  assert.equal(copies.length, 1, 'gateway holds exactly one publication');
});

test('TC-36 circuit breaker opens when the gateway is down and defers remaining work', async () => {
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'down' } });
  const ids = [await approvedItem('led-main-gate'), await approvedItem('led-main-gate'), await approvedItem('pa-system')];
  const run = await runJob();
  assert.equal(run.breaker, 'OPEN');
  assert.ok(run.counts.deferred >= 1, 'later items deferred instead of hammering the dependency');
  const statuses = await Promise.all(ids.map(get));
  assert.ok(statuses.some((s) => s.status === 'APPROVED'), 'deferred items stay APPROVED for the next run');
  const ready = await t.api('GET', '/ready');
  assert.equal(ready.json.status, 'degraded');
  // recovery: gateway back to normal closes the breaker and the next run publishes deferred items
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'normal' } });
  for (const s of statuses) if (s.status === 'NEEDS_ACTION') await t.api('POST', `/api/announcements/${s.id}/retry`, { token: adm, body: {} });
  await runJob();
  for (const id of ids) assert.equal((await get(id)).status, 'PUBLISHED');
});

test('TC-37 unreviewed reservations expire before the slot and release it', async () => {
  const slot = await t.freeSlot(org, 'email-bulletin', skip++);
  const c = await t.api('POST', '/api/announcements', { token: org, body: t.validBody(slot.id) });
  // simulate time passing: move the slot start inside the review cut-off
  t.svc.store.update((d) => {
    const soon = new Date(Date.now() + 30 * 60_000).toISOString();
    d.announcements.find((a) => a.id === c.json.item.id).startsAt = soon;
  });
  const run = await runJob();
  assert.ok(run.counts.expired >= 1);
  assert.equal((await get(c.json.item.id)).status, 'EXPIRED');
  assert.equal(t.svc.store.data.slots.find((s) => s.id === slot.id).status, 'AVAILABLE');
});

test('TC-38 item stuck in PUBLISHING after a crash is recovered via its lease', async () => {
  const id = await approvedItem('web-banner');
  t.svc.store.update((d) => {
    const a = d.announcements.find((x) => x.id === id);
    a.status = 'PUBLISHING';
    a.publish.leaseUntil = new Date(Date.now() - 1000).toISOString(); // expired lease
  });
  const run = await runJob();
  assert.ok(run.counts.recovered >= 1);
  assert.equal((await get(id)).status, 'PUBLISHED');
});

test('TC-39 overlapping job runs are refused (single-flight)', async () => {
  await t.api('PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'slow-success', delayMs: 600 } });
  await approvedItem('pa-system');
  const [a, b] = await Promise.all([
    t.api('POST', '/api/admin/jobs/run', { token: adm, body: {} }),
    new Promise((r) => setTimeout(r, 50)).then(() => t.api('POST', '/api/admin/jobs/run', { token: adm, body: {} })),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
});

test('TC-40 daily summary reports slot and status counts', async () => {
  const r = await t.api('GET', '/api/admin/summary', { token: adm });
  assert.equal(r.status, 200);
  assert.ok(r.json.slots.total > 0);
  assert.ok('AVAILABLE' in r.json.slots);
});

test('TC-41 logs carry correlation IDs and never contain secrets or contact data', async () => {
  const logs = JSON.stringify(t.svc.logger.recent(300));
  assert.ok(!logs.includes('events@example.edu'));
  assert.ok(!logs.includes('Test-Only-Password-1'));
  assert.ok(!logs.includes(t.svc.cfg.tokenSecret));
  assert.ok(t.svc.logger.recent(50).every((l) => l.cid || l.component || l.msg.startsWith('store') || l.msg.endsWith('listening')));
});
