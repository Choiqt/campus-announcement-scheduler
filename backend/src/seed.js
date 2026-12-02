'use strict';
/**
 * Builds a fresh database with FICTIONAL data only.
 * No real names, emails or phone numbers are used.
 */
const { EMPTY } = require('./store');
const { CHANNELS, ensureSlots, campusDate, addDays } = require('./services/slots');
const { hashPassword, encrypt, newId } = require('./security/crypto');
const { STATUS, audit, isSensitive } = require('./services/announcements');

const USERS = [
  { username: 'organizer1', displayName: 'Cedrick Agras', role: 'ORGANIZER', organization: 'Computer Society (fictional)' },
  { username: 'organizer2', displayName: 'Ben Santos (fictional)', role: 'ORGANIZER', organization: 'Student Council (fictional)' },
  { username: 'approver1', displayName: 'OSA Reviewer (fictional)', role: 'APPROVER', organization: 'Office of Student Affairs' },
  { username: 'admin1', displayName: 'IT Integration Admin (fictional)', role: 'ADMIN', organization: 'IT Office' },
];

function buildSeed(cfg, { now = Date.now() } = {}) {
  if (!cfg.demoPassword) throw new Error('DEMO_PASSWORD is not set. Run "npm run setup" first.');
  const d = EMPTY();
  d.meta.seededAt = new Date(now).toISOString();
  d.channels = CHANNELS.map((c) => ({ ...c }));
  d.users = USERS.map((u) => ({ id: newId('usr'), ...u, passwordHash: hashPassword(cfg.demoPassword), active: true }));
  ensureSlots(d, { now, daysAhead: cfg.slotDaysAhead, offset: cfg.campusUtcOffset });

  const org2 = d.users.find((u) => u.username === 'organizer2');
  const org1 = d.users.find((u) => u.username === 'organizer1');
  const approver = d.users.find((u) => u.username === 'approver1');
  const today = campusDate(now, cfg.campusUtcOffset);
  const day = (n) => addDays(today, n).replaceAll('-', '');

  const samples = [
    { user: org2, slotId: `web-banner-${day(1)}-1000`, status: STATUS.PENDING_REVIEW, title: 'Student Council General Assembly', body: 'All students are invited to the General Assembly at the Gymnasium. Bring your ID for attendance.', audience: 'STUDENTS', category: 'ORGANIZATION', email: 'council@example.edu' },
    { user: org1, slotId: `pa-system-${day(1)}-1300`, status: STATUS.PENDING_REVIEW, title: 'Afternoon classes suspended - drill', body: 'Afternoon classes are suspended for the campus-wide earthquake drill. Proceed to the open field when the alarm sounds.', audience: 'ALL', category: 'ADVISORY', email: 'compsoc@example.edu' },
    { user: org2, slotId: `led-main-gate-${day(2)}-0800`, status: STATUS.APPROVED, title: 'Blood Donation Drive', body: 'Blood Donation Drive at the Student Center, 8AM-3PM. Walk-ins welcome!', audience: 'ALL', category: 'EVENT', email: 'council@example.edu' },
    { user: org1, slotId: `email-bulletin-${day(3)}-1000`, status: STATUS.APPROVED, title: 'IT Week Hackathon Registration', body: 'Registration for the IT Week Hackathon is open until Friday. Teams of three; all year levels welcome. Visit the Computer Society booth for details.', audience: 'STUDENTS', category: 'EVENT', email: 'compsoc@example.edu' },
  ];

  for (const s of samples) {
    const slot = d.slots.find((x) => x.id === s.slotId);
    if (!slot) continue;
    const id = newId('ann');
    const createdAt = new Date(now - 3_600_000).toISOString();
    const ann = {
      id, organizerId: s.user.id, organizerName: s.user.displayName, organization: s.user.organization,
      slotId: slot.id, channelId: slot.channelId, startsAt: slot.startsAt,
      title: s.title, body: s.body, audience: s.audience, category: s.category,
      sensitive: isSensitive(s),
      contactEnc: encrypt(JSON.stringify({ email: s.email, phone: null }), cfg.dataKey, id),
      status: s.status,
      review: s.status === STATUS.APPROVED ? { decision: 'APPROVED', by: approver.username, byName: approver.displayName, at: createdAt, note: 'Seeded sample' } : null,
      publish: { attempts: 0, runs: 0, lastError: null, publishedAt: null, gatewayRef: null, leaseUntil: null },
      createdAt, updatedAt: createdAt, version: 1,
    };
    d.announcements.push(ann);
    slot.status = s.status === STATUS.APPROVED ? 'APPROVED' : 'RESERVED';
    slot.announcementId = id;
    audit(d, { actor: s.user.username, action: 'ANNOUNCEMENT_SUBMITTED', entityId: id, details: { seeded: true } });
  }
  return d;
}

module.exports = { buildSeed, USERS };
