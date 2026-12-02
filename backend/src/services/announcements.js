'use strict';
/**
 * Announcement domain rules. Functions here operate on a store *draft* inside
 * store.update(), so every state change, its slot change, its audit entry and
 * its notification are committed together or not at all.
 */
const { E } = require('../http');
const { encrypt, newId } = require('../security/crypto');
const { SLOT_STATUS } = require('./slots');

const STATUS = Object.freeze({
  PENDING_REVIEW: 'PENDING_REVIEW',
  APPROVED: 'APPROVED',
  PUBLISHING: 'PUBLISHING',
  PUBLISHED: 'PUBLISHED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
  NEEDS_ACTION: 'NEEDS_ACTION',
});

const AUDIENCES = ['ALL', 'STUDENTS', 'FACULTY', 'STAFF'];
const CATEGORIES = ['ACADEMIC', 'EVENT', 'ADVISORY', 'ORGANIZATION'];
const SENSITIVE_WORDS = /\b(suspen\w*|cancel\w*|emergenc\w*|evacuat\w*|lockdown|typhoon|earthquake|outbreak|closure|closed|threat\w*)\b/i;
const EMAIL = /^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[A-Za-z]{2,24}$/;
const PH_MOBILE = /^(\+639|09)\d{9}$/;

// ---------------- helpers ----------------
function audit(draft, { actor, action, entityId, details = {}, cid }) {
  draft.audit.push({
    id: newId('aud'), at: new Date().toISOString(), actor, action, entityId, details, correlationId: cid || null,
  });
  if (draft.audit.length > 5000) draft.audit.splice(0, draft.audit.length - 5000);
}

function notify(draft, { userId = null, role = null, type, message, announcementId = null }) {
  draft.notifications.push({
    id: newId('ntf'), at: new Date().toISOString(), userId, role, type, message, announcementId, read: false,
  });
  if (draft.notifications.length > 2000) draft.notifications.splice(0, draft.notifications.length - 2000);
}

function isSensitive(input) {
  return input.category === 'ADVISORY' || SENSITIVE_WORDS.test(`${input.title} ${input.body}`);
}

function str(v) { return typeof v === 'string' ? v.trim() : ''; }

// ---------------- validation (server side is authoritative) ----------------
function validateInput(raw, { draft, now, cfg }) {
  const input = {
    slotId: str(raw.slotId),
    title: str(raw.title),
    body: str(raw.body),
    audience: str(raw.audience).toUpperCase(),
    category: str(raw.category).toUpperCase(),
    contactEmail: str(raw.contactEmail).toLowerCase(),
    contactPhone: str(raw.contactPhone).replace(/[\s-]/g, ''),
  };
  const f = {};
  const slot = draft.slots.find((s) => s.id === input.slotId);
  const channel = slot && draft.channels.find((c) => c.id === slot.channelId);

  if (!input.slotId) f.slotId = 'Choose a broadcast slot.';
  else if (!slot) f.slotId = 'The selected slot does not exist.';

  if (input.title.length < 5 || input.title.length > 80) f.title = 'Title must be 5 to 80 characters.';
  const max = channel ? channel.maxChars : 1000;
  if (input.body.length < 10 || input.body.length > max) f.body = `Message must be 10 to ${max} characters for this channel.`;
  for (const k of ['title', 'body']) {
    if (!f[k] && /[<>]/.test(input[k])) f[k] = 'Angle brackets (< >) are not allowed; use plain text.';
  }
  if (!AUDIENCES.includes(input.audience)) f.audience = `Audience must be one of ${AUDIENCES.join(', ')}.`;
  if (!CATEGORIES.includes(input.category)) f.category = `Category must be one of ${CATEGORIES.join(', ')}.`;
  if (!EMAIL.test(input.contactEmail)) f.contactEmail = 'Enter a valid contact email address.';
  if (input.contactPhone && !PH_MOBILE.test(input.contactPhone)) f.contactPhone = 'Use a mobile number like 09171234567 or +639171234567.';

  if (slot && !f.slotId) {
    const earliest = now + cfg.minLeadHours * 3_600_000;
    if (Date.parse(slot.startsAt) < earliest) f.slotId = `Slots must start at least ${cfg.minLeadHours} hour(s) from now.`;
  }
  return { input, fields: f, slot, channel };
}

// ---------------- commands ----------------
function create(draft, { user, raw, now, cfg, cid }) {
  const { input, fields, slot, channel } = validateInput(raw, { draft, now, cfg });
  if (Object.keys(fields).length) throw E.validation(fields);

  // Business rule checked after field validation
  const pending = draft.announcements.filter((a) => a.organizerId === user.id && a.status === STATUS.PENDING_REVIEW).length;
  if (pending >= cfg.maxPendingPerOrganizer) {
    throw E.conflict('PENDING_LIMIT_REACHED', `You already have ${pending} announcements waiting for review (limit ${cfg.maxPendingPerOrganizer}).`);
  }
  if (slot.status !== SLOT_STATUS.AVAILABLE) {
    throw E.conflict('SLOT_UNAVAILABLE', 'That slot was just reserved by someone else. Please pick another slot.');
  }

  const id = newId('ann');
  const nowIso = new Date(now).toISOString();
  const contact = JSON.stringify({ email: input.contactEmail, phone: input.contactPhone || null });
  const ann = {
    id,
    organizerId: user.id,
    organizerName: user.displayName,
    organization: user.organization || null,
    slotId: slot.id,
    channelId: channel.id,
    startsAt: slot.startsAt,
    title: input.title,
    body: input.body,
    audience: input.audience,
    category: input.category,
    sensitive: isSensitive(input),
    // Contact details are personal data: encrypted at rest (AES-256-GCM).
    // The announcement ID is bound as AAD so ciphertext cannot be swapped between records.
    contactEnc: encrypt(contact, cfg.dataKey, id),
    status: STATUS.PENDING_REVIEW,
    review: null,
    publish: { attempts: 0, runs: 0, lastError: null, publishedAt: null, gatewayRef: null, leaseUntil: null },
    createdAt: nowIso,
    updatedAt: nowIso,
    version: 1,
  };
  draft.announcements.push(ann);
  slot.status = SLOT_STATUS.RESERVED;
  slot.announcementId = id;

  audit(draft, { actor: user.username, action: 'ANNOUNCEMENT_SUBMITTED', entityId: id, details: { slotId: slot.id, sensitive: ann.sensitive }, cid });
  audit(draft, { actor: user.username, action: 'SLOT_RESERVED', entityId: slot.id, details: { announcementId: id }, cid });
  notify(draft, {
    role: 'APPROVER', type: ann.sensitive ? 'SENSITIVE_REVIEW' : 'REVIEW_REQUESTED', announcementId: id,
    message: `${ann.sensitive ? '[Sensitive] ' : ''}"${ann.title}" is waiting for review.`,
  });
  return ann;
}

function getOr404(draft, id, viewer) {
  const ann = draft.announcements.find((a) => a.id === id);
  // Organizers may only see their own records. Return 404 (not 403) so IDs of
  // other organizers' announcements cannot be discovered.
  if (!ann || (viewer && viewer.role === 'ORGANIZER' && ann.organizerId !== viewer.id)) throw E.notFound();
  return ann;
}

function slotOf(draft, ann) { return draft.slots.find((s) => s.id === ann.slotId); }

function releaseSlot(draft, ann) {
  const slot = slotOf(draft, ann);
  if (slot && slot.announcementId === ann.id) { slot.status = SLOT_STATUS.AVAILABLE; slot.announcementId = null; }
}

function requireState(ann, allowed, verb) {
  if (!allowed.includes(ann.status)) {
    throw E.conflict('INVALID_STATE', `Cannot ${verb} an announcement that is ${ann.status.replaceAll('_', ' ').toLowerCase()}.`);
  }
}

function touch(ann, now) { ann.updatedAt = new Date(now).toISOString(); ann.version += 1; }

function approve(draft, { user, id, note, now, cid }) {
  const ann = getOr404(draft, id);
  requireState(ann, [STATUS.PENDING_REVIEW], 'approve');
  const n = str(note);
  if (ann.sensitive && n.length < 10) {
    throw E.validation({ note: 'Sensitive announcements need an approval note of at least 10 characters.' });
  }
  if (n.length > 300) throw E.validation({ note: 'Note must be 300 characters or fewer.' });
  if (ann.organizerId === user.id) throw E.forbidden('You cannot approve your own announcement.');
  const slot = slotOf(draft, ann);
  ann.status = STATUS.APPROVED;
  ann.review = { decision: 'APPROVED', by: user.username, byName: user.displayName, at: new Date(now).toISOString(), note: n || null };
  touch(ann, now);
  if (slot) slot.status = SLOT_STATUS.APPROVED;
  audit(draft, { actor: user.username, action: 'ANNOUNCEMENT_APPROVED', entityId: id, details: { slotId: ann.slotId }, cid });
  audit(draft, { actor: user.username, action: 'SLOT_APPROVED', entityId: ann.slotId, details: { announcementId: id }, cid });
  notify(draft, { userId: ann.organizerId, type: 'APPROVED', announcementId: id, message: `"${ann.title}" was approved and will be published automatically.` });
  return ann;
}

function reject(draft, { user, id, reason, now, cid }) {
  const ann = getOr404(draft, id);
  requireState(ann, [STATUS.PENDING_REVIEW], 'reject');
  const r = str(reason);
  if (r.length < 5 || r.length > 300) throw E.validation({ reason: 'Give a reason of 5 to 300 characters so the organizer can fix it.' });
  ann.status = STATUS.REJECTED;
  ann.review = { decision: 'REJECTED', by: user.username, byName: user.displayName, at: new Date(now).toISOString(), note: r };
  touch(ann, now);
  releaseSlot(draft, ann);
  audit(draft, { actor: user.username, action: 'ANNOUNCEMENT_REJECTED', entityId: id, details: {}, cid });
  audit(draft, { actor: user.username, action: 'SLOT_RELEASED', entityId: ann.slotId, details: { reason: 'rejected' }, cid });
  notify(draft, { userId: ann.organizerId, type: 'REJECTED', announcementId: id, message: `"${ann.title}" was not approved: ${r}` });
  return ann;
}

function cancel(draft, { user, id, now, cid }) {
  const ann = getOr404(draft, id, user);
  if (user.role === 'ORGANIZER' && ann.organizerId !== user.id) throw E.notFound();
  requireState(ann, [STATUS.PENDING_REVIEW, STATUS.APPROVED, STATUS.NEEDS_ACTION], 'cancel');
  ann.status = STATUS.CANCELLED;
  touch(ann, now);
  releaseSlot(draft, ann);
  audit(draft, { actor: user.username, action: 'ANNOUNCEMENT_CANCELLED', entityId: id, details: {}, cid });
  audit(draft, { actor: user.username, action: 'SLOT_RELEASED', entityId: ann.slotId, details: { reason: 'cancelled' }, cid });
  if (user.id !== ann.organizerId) {
    notify(draft, { userId: ann.organizerId, type: 'CANCELLED', announcementId: id, message: `"${ann.title}" was cancelled by ${user.displayName}.` });
  }
  return ann;
}

/** Manual recovery for items routed to a human after a permanent failure. */
function retry(draft, { user, id, now, cid }) {
  const ann = getOr404(draft, id);
  requireState(ann, [STATUS.NEEDS_ACTION], 'retry');
  if (Date.parse(ann.startsAt) < now) {
    throw E.conflict('SLOT_PASSED', 'The broadcast slot has already started; cancel this item and resubmit for a new slot.');
  }
  ann.status = STATUS.APPROVED;
  ann.publish.lastError = null;
  touch(ann, now);
  audit(draft, { actor: user.username, action: 'MANUAL_RETRY_REQUESTED', entityId: id, details: {}, cid });
  return ann;
}

/** Public projection. Never includes ciphertext or decrypted contact details. */
function view(draft, ann) {
  const channel = draft.channels.find((c) => c.id === ann.channelId);
  const { contactEnc, ...rest } = ann;
  return { ...rest, channelName: channel ? channel.name : ann.channelId, hasContact: Boolean(contactEnc) };
}

module.exports = {
  STATUS, AUDIENCES, CATEGORIES, validateInput, create, approve, reject, cancel, retry,
  getOr404, view, audit, notify, releaseSlot, isSensitive,
};
