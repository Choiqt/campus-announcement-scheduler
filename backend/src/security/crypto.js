'use strict';
/**
 * Cryptographic helpers built on Node's audited `node:crypto` module.
 * No custom algorithms are implemented here; we only compose established
 * primitives:
 *   - AES-256-GCM (authenticated encryption) for contact details at rest
 *   - scrypt for password hashing (salted, memory-hard)
 *   - HMAC-SHA256 for session tokens and gateway message signatures
 *   - timingSafeEqual for all secret comparisons
 */
const crypto = require('node:crypto');

const KEY_VERSION = 'v1';

// ---------- Authenticated encryption (AES-256-GCM) ----------
function encrypt(plaintext, key, aad = '') {
  const iv = crypto.randomBytes(12); // 96-bit nonce, unique per message
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [KEY_VERSION, iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

/** Throws if the ciphertext, tag, AAD or key does not match (tamper detection). */
function decrypt(envelope, key, aad = '') {
  const parts = String(envelope).split(':');
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) throw new Error('Unsupported ciphertext format');
  const [, ivB64, tagB64, ctB64] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
}

// ---------- Password hashing (scrypt) ----------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  try {
    const [alg, n, saltB64, hashB64] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(n), r: SCRYPT.r, p: SCRYPT.p,
    });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// A real-looking hash used when the username does not exist, so the response
// time of "unknown user" and "wrong password" is similar (limits user enumeration).
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

// ---------- HMAC helpers ----------
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function hmac(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest();
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ---------- Session tokens (HMAC-signed, expiring) ----------
function signToken(payload, secret) {
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(hmac(secret, body));
  return `${body}.${sig}`;
}

/** Returns the payload, or null when the token is malformed, altered or expired. */
function verifyToken(token, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = b64url(hmac(secret, body));
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof payload.exp !== 'number' || payload.exp < nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---------- Gateway message signatures ----------
function signMessage(secret, timestamp, nonce, rawBody) {
  return hmac(secret, `${timestamp}.${nonce}.${rawBody}`).toString('hex');
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;

module.exports = {
  encrypt, decrypt, hashPassword, verifyPassword, DUMMY_HASH,
  signToken, verifyToken, signMessage, safeEqual, sha256, newId, KEY_VERSION,
};
