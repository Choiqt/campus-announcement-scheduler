'use strict';
/**
 * Automation job (time-based schedule + manual trigger).
 * Each run is idempotent and bounded:
 *   1. ensure future slots exist
 *   2. recover items stuck in PUBLISHING after a crash (lease checkpoint)
 *   3. expire reservations nobody reviewed before the review cut-off (releases the slot)
 *   4. publish APPROVED announcements whose slot is inside the publish window,
 *      with retry/backoff/circuit breaker; permanent failures go to NEEDS_ACTION (human)
 * Runs never overlap (single-flight guard).
 */
const { ensureSlots, campusDate } = require('./slots');
const { STATUS, audit, notify, releaseSlot } = require('./announcements');
const { newId } = require('../security/crypto');

function createScheduler({ cfg, store, publisher, logger }) {
  let running = false;
  let timer = null;
  let lastRun = null;

  async function runOnce({ trigger = 'schedule', actor = 'system', cid = newId('job') } = {}) {
    if (running) return { skipped: true, reason: 'A job run is already in progress.' };
    running = true;
    const log = logger.child({ cid, job: 'publish-cycle' });
    const startedAt = Date.now();
    const counts = { slotsCreated: 0, recovered: 0, expired: 0, missed: 0, published: 0, duplicates: 0, retriedOk: 0, needsAction: 0, deferred: 0, attempts: 0 };
    let outcome = 'OK';
    log.info('job.started', { trigger, actor });

    try {
      const now = Date.now();
      // Steps 1-3 in one atomic update
      store.update((d) => {
        counts.slotsCreated = ensureSlots(d, { now, daysAhead: cfg.slotDaysAhead, offset: cfg.campusUtcOffset }).created;

        for (const a of d.announcements) {
          if (a.status === STATUS.PUBLISHING && a.publish.leaseUntil && Date.parse(a.publish.leaseUntil) < now) {
            a.status = STATUS.APPROVED;
            a.publish.leaseUntil = null;
            counts.recovered++;
            audit(d, { actor: 'system', action: 'PUBLISH_LEASE_RECOVERED', entityId: a.id, details: {}, cid });
          }
          if (a.status === STATUS.PENDING_REVIEW && Date.parse(a.startsAt) <= now + cfg.reviewCutoffMinutes * 60_000) {
            a.status = STATUS.EXPIRED;
            a.updatedAt = new Date(now).toISOString();
            a.version++;
            releaseSlot(d, a);
            counts.expired++;
            audit(d, { actor: 'system', action: 'RESERVATION_EXPIRED', entityId: a.id, details: { slotId: a.slotId }, cid });
            notify(d, { userId: a.organizerId, type: 'EXPIRED', announcementId: a.id, message: `"${a.title}" was not reviewed in time; the slot was released.` });
          }
          if (a.status === STATUS.APPROVED && Date.parse(a.startsAt) < now) {
            a.status = STATUS.NEEDS_ACTION;
            a.publish.lastError = 'Slot start time passed before publication.';
            a.version++;
            counts.missed++;
            audit(d, { actor: 'system', action: 'PUBLISH_MISSED', entityId: a.id, details: {}, cid });
            notify(d, { role: 'ADMIN', type: 'NEEDS_ACTION', announcementId: a.id, message: `"${a.title}" missed its slot and needs action.` });
          }
        }
      });

      // Step 4: publish due items, one at a time, oldest slot first
      const horizon = Date.now() + cfg.publishWindowHours * 3_600_000;
      const due = store.data.announcements
        .filter((a) => a.status === STATUS.APPROVED && Date.parse(a.startsAt) <= horizon)
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .map((a) => a.id);

      for (const id of due) {
        // Claim with a lease (checkpoint) so a crash mid-call is recoverable and no other run takes it.
        const claimed = store.update((d) => {
          const a = d.announcements.find((x) => x.id === id);
          if (!a || a.status !== STATUS.APPROVED) return null;
          a.status = STATUS.PUBLISHING;
          a.publish.leaseUntil = new Date(Date.now() + cfg.publishingLeaseMs).toISOString();
          a.publish.runs += 1;
          return structuredClone(a);
        });
        if (!claimed) continue;
        const channel = store.data.channels.find((c) => c.id === claimed.channelId);
        const result = await publisher.publish(claimed, channel ? channel.name : claimed.channelId, { cid, log });
        counts.attempts += result.attempts;

        store.update((d) => {
          const a = d.announcements.find((x) => x.id === id);
          if (!a) return;
          a.publish.attempts += result.attempts;
          a.publish.leaseUntil = null;
          a.updatedAt = new Date().toISOString();
          if (a.status !== STATUS.PUBLISHING) return; // cancelled meanwhile: leave as is
          if (result.ok) {
            a.status = STATUS.PUBLISHED;
            a.publish.publishedAt = new Date().toISOString();
            a.publish.gatewayRef = result.ref || null;
            a.publish.lastError = null;
            counts.published++;
            if (result.duplicate) counts.duplicates++;
            if (result.attempts > 1) counts.retriedOk++;
            audit(d, { actor: 'system', action: 'ANNOUNCEMENT_PUBLISHED', entityId: id, details: { attempts: result.attempts, ref: result.ref, duplicate: result.duplicate }, cid });
            notify(d, { userId: a.organizerId, type: 'PUBLISHED', announcementId: id, message: `"${a.title}" was sent to ${channel ? channel.name : 'the display'}.` });
          } else if (result.kind === 'CIRCUIT_OPEN') {
            a.status = STATUS.APPROVED; // try again on a later run
            a.publish.lastError = result.error;
            counts.deferred++;
            audit(d, { actor: 'system', action: 'PUBLISH_DEFERRED', entityId: id, details: { reason: result.error }, cid });
          } else {
            a.status = STATUS.NEEDS_ACTION;
            a.publish.lastError = result.kind === 'PERMANENT'
              ? `Gateway rejected the announcement (${result.error}).`
              : `Gateway unavailable after ${result.attempts} attempts (${result.error}).`;
            a.version++;
            counts.needsAction++;
            audit(d, { actor: 'system', action: 'PUBLISH_FAILED_ROUTED_TO_HUMAN', entityId: id, details: { kind: result.kind, attempts: result.attempts, error: result.error }, cid });
            notify(d, { role: 'ADMIN', type: 'NEEDS_ACTION', announcementId: id, message: `"${a.title}" could not be published (${result.kind.toLowerCase()}). Review and retry or cancel.` });
            notify(d, { userId: a.organizerId, type: 'DELAYED', announcementId: id, message: `"${a.title}" is delayed; the IT office has been notified.` });
          }
        });
        if (result.kind === 'CIRCUIT_OPEN') {
          // Leave the remaining due items untouched; they will be picked up later.
          counts.deferred += due.length - due.indexOf(id) - 1;
          break;
        }
      }
      if (counts.needsAction || counts.deferred) outcome = 'PARTIAL';
    } catch (err) {
      outcome = 'ERROR';
      log.error('job.failed', { error: err.message, stack: err.stack });
    } finally {
      running = false;
    }

    const run = {
      id: cid, trigger, actor, startedAt: new Date(startedAt).toISOString(), finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt, outcome, counts, breaker: publisher.breaker.snapshot().state,
    };
    store.update((d) => {
      d.jobRuns.push(run);
      if (d.jobRuns.length > 200) d.jobRuns.splice(0, d.jobRuns.length - 200);
    });
    lastRun = run;
    log.info('job.finished', { outcome, durationMs: run.durationMs, ...counts });
    return run;
  }

  function start() {
    if (cfg.jobIntervalSeconds <= 0) return;
    const tick = () => runOnce().catch((e) => logger.error('job.unhandled', { error: e.message }));
    timer = setInterval(tick, cfg.jobIntervalSeconds * 1000);
    timer.unref();
    setTimeout(tick, 1500).unref();
  }

  function stop() { if (timer) clearInterval(timer); timer = null; }

  return { runOnce, start, stop, isRunning: () => running, lastRun: () => lastRun };
}

/** Daily summary: what used to be prepared by hand. */
function dailySummary(data, date, offset) {
  const slots = data.slots.filter((s) => s.campusDate === date);
  const bySlot = { AVAILABLE: 0, RESERVED: 0, APPROVED: 0 };
  for (const s of slots) bySlot[s.status] = (bySlot[s.status] || 0) + 1;
  const submitted = data.announcements.filter((a) => campusDate(Date.parse(a.createdAt), offset) === date);
  const scheduled = data.announcements.filter((a) => campusDate(Date.parse(a.startsAt), offset) === date);
  const byStatus = {};
  for (const a of scheduled) byStatus[a.status] = (byStatus[a.status] || 0) + 1;
  return {
    date,
    slots: { total: slots.length, ...bySlot },
    submittedThatDay: submitted.length,
    scheduledForDay: { total: scheduled.length, byStatus },
    needsAction: data.announcements.filter((a) => a.status === 'NEEDS_ACTION').map((a) => ({ id: a.id, title: a.title, error: a.publish.lastError })),
    generatedAt: new Date().toISOString(),
  };
}

module.exports = { createScheduler, dailySummary };
