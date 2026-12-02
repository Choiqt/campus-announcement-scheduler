'use strict';
/**
 * Structured JSON-lines logger with redaction.
 * Every entry carries a timestamp, level, message and (when available) the
 * request correlation ID, so one request can be traced across API, job and
 * gateway logs. Keys that may hold secrets or personal data are masked.
 */
const fs = require('node:fs');
const path = require('node:path');

const REDACT = /pass(word)?|token|secret|authorization|cookie|key|contact|email|phone|signature/i;
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function redact(value, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 5) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (REDACT.test(k) && k !== 'idempotencyKey' && k !== 'keyVersion') out[k] = '[REDACTED]';
    else out[k] = redact(v, depth + 1);
  }
  return out;
}

function createLogger({ file = '', console: toConsole = true, level = 'info' } = {}) {
  let stream = null;
  if (file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    stream = fs.createWriteStream(file, { flags: 'a' });
  }
  const recent = []; // ring buffer for the admin "recent logs" view
  const min = LEVELS[level] || 20;

  function write(lvl, msg, fields = {}) {
    if ((LEVELS[lvl] || 20) < min) return;
    const entry = { ts: new Date().toISOString(), level: lvl, msg, ...redact(fields) };
    const line = JSON.stringify(entry);
    recent.push(entry);
    if (recent.length > 300) recent.shift();
    if (stream) stream.write(line + '\n');
    if (toConsole) (lvl === 'error' ? process.stderr : process.stdout).write(line + '\n');
  }

  const logger = {
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
    child(base) {
      return {
        debug: (m, f) => write('debug', m, { ...base, ...f }),
        info: (m, f) => write('info', m, { ...base, ...f }),
        warn: (m, f) => write('warn', m, { ...base, ...f }),
        error: (m, f) => write('error', m, { ...base, ...f }),
        child: (more) => logger.child({ ...base, ...more }),
      };
    },
    recent: (n = 100) => recent.slice(-n),
    close: () => new Promise((resolve) => (stream ? stream.end(resolve) : resolve())),
  };
  return logger;
}

module.exports = { createLogger, redact };
