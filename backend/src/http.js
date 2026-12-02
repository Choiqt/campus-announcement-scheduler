'use strict';
/** HTTP helpers: safe error type, body parsing with size limit, JSON responses. */

class HttpError extends Error {
  /**
   * @param {number} status HTTP status code
   * @param {string} code stable machine-readable error code
   * @param {string} message safe, user-facing message (never internal detail)
   * @param {object} [extra] e.g. { fields: { title: '...' } }
   */
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const E = {
  badRequest: (msg = 'The request could not be read.') => new HttpError(400, 'BAD_REQUEST', msg),
  validation: (fields, msg = 'Some fields need attention.') => new HttpError(422, 'VALIDATION_FAILED', msg, { fields }),
  unauthenticated: (msg = 'Please sign in to continue.') => new HttpError(401, 'UNAUTHENTICATED', msg),
  forbidden: (msg = 'You do not have permission to do this.') => new HttpError(403, 'FORBIDDEN', msg),
  notFound: (msg = 'The requested item was not found.') => new HttpError(404, 'NOT_FOUND', msg),
  conflict: (code, msg) => new HttpError(409, code, msg),
  tooLarge: () => new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.'),
  rateLimited: (retryAfterSec, code = 'RATE_LIMITED', msg = 'Too many requests. Please wait and try again.') =>
    new HttpError(429, code, msg, { retryAfterSec }),
  unsupported: () => new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the request body as application/json.'),
};

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let failed = false;
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > maxBytes) {
        failed = true;
        reject(E.tooLarge());
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', (e) => { if (!failed) reject(e); });
  });
}

async function parseJsonBody(req, maxBytes) {
  const raw = await readBody(req, maxBytes);
  if (!raw) return {};
  const ct = String(req.headers['content-type'] || '');
  if (!ct.includes('application/json')) throw E.unsupported();
  try {
    const v = JSON.parse(raw);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    return v;
  } catch {
    throw E.badRequest('The request body is not valid JSON.');
  }
}

module.exports = { HttpError, E, readBody, parseJsonBody };
