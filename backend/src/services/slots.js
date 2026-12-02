'use strict';
/**
 * Broadcast slots. Each channel has fixed daily time slots in campus local time.
 * Slot lifecycle:  AVAILABLE --(organizer submits)--> RESERVED --(approver approves)--> APPROVED
 *                  RESERVED --(rejected / cancelled / expired)--> AVAILABLE
 */
const SLOT_STATUS = Object.freeze({ AVAILABLE: 'AVAILABLE', RESERVED: 'RESERVED', APPROVED: 'APPROVED' });

const CHANNELS = [
  { id: 'led-main-gate', name: 'LED Board - Main Gate', description: 'Scrolling LED display at the main gate.', maxChars: 160 },
  { id: 'web-banner', name: 'Campus Website Banner', description: 'Banner on the campus web portal home page.', maxChars: 300 },
  { id: 'pa-system', name: 'PA System Broadcast', description: 'Read aloud over the campus public-address system.', maxChars: 400 },
  { id: 'email-bulletin', name: 'Email Bulletin', description: 'Included in the campus email bulletin.', maxChars: 1000 },
];

const SLOT_TIMES = ['08:00', '10:00', '13:00', '15:00'];
const SLOT_MINUTES = 60;

function offsetMinutes(offset) {
  const sign = offset.startsWith('-') ? -1 : 1;
  const [h, m] = offset.slice(1).split(':').map(Number);
  return sign * (h * 60 + m);
}

/** Campus-local calendar date (YYYY-MM-DD) for an instant. */
function campusDate(ms, offset) {
  const d = new Date(ms + offsetMinutes(offset) * 60_000);
  return d.toISOString().slice(0, 10);
}

/** UTC instant for a campus-local date + HH:MM. */
function campusInstant(dateStr, hhmm, offset) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) - offsetMinutes(offset) * 60_000;
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * Idempotently ensure slots exist for today .. today+daysAhead (campus time).
 * Safe to call on every job run: existing slot IDs are never duplicated.
 */
function ensureSlots(draft, { now = Date.now(), daysAhead, offset }) {
  const existing = new Set(draft.slots.map((s) => s.id));
  const today = campusDate(now, offset);
  let created = 0;
  for (let i = 0; i <= daysAhead; i++) {
    const date = addDays(today, i);
    for (const ch of draft.channels) {
      for (const t of SLOT_TIMES) {
        const id = `${ch.id}-${date.replaceAll('-', '')}-${t.replace(':', '')}`;
        if (existing.has(id)) continue;
        const start = campusInstant(date, t, offset);
        draft.slots.push({
          id,
          channelId: ch.id,
          campusDate: date,
          startsAt: new Date(start).toISOString(),
          endsAt: new Date(start + SLOT_MINUTES * 60_000).toISOString(),
          status: SLOT_STATUS.AVAILABLE,
          announcementId: null,
        });
        existing.add(id);
        created++;
      }
    }
  }
  // Housekeeping: drop unused slots that ended more than 7 days ago.
  const cutoff = now - 7 * 86_400_000;
  const before = draft.slots.length;
  draft.slots = draft.slots.filter((s) => !(s.status === SLOT_STATUS.AVAILABLE && Date.parse(s.endsAt) < cutoff));
  draft.slots.sort((a, b) => (a.startsAt === b.startsAt ? a.channelId.localeCompare(b.channelId) : a.startsAt.localeCompare(b.startsAt)));
  return { created, pruned: before - draft.slots.length };
}

module.exports = { SLOT_STATUS, CHANNELS, SLOT_TIMES, ensureSlots, campusDate, campusInstant, addDays };
