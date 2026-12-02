'use strict';
/**
 * Minimal JSON document store.
 * - All writes go through update(fn): fn receives a private copy (draft); if it
 *   throws, nothing changes. On success the draft is written atomically
 *   (write temp file, then rename) and becomes the current state.
 * - Node runs JavaScript on one thread, and fn is synchronous, so two requests
 *   cannot interleave inside update(): this is what prevents double-booking.
 * Limitation (documented): suitable for a single-instance prototype only.
 */
const fs = require('node:fs');
const path = require('node:path');

const EMPTY = () => ({
  meta: { schemaVersion: 1, seededAt: null },
  users: [],
  channels: [],
  slots: [],
  announcements: [],
  notifications: [],
  audit: [],
  jobRuns: [],
  idempotency: [],
  revokedTokens: [],
});

function createStore(file, { memory = false } = {}) {
  let data = EMPTY();
  let writes = 0;

  if (!memory) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      data = { ...EMPTY(), ...parsed };
    }
  }

  function persist(next) {
    if (memory) return;
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next));
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); break; } catch (e) {
        // Windows can briefly lock the target (antivirus/indexer); retry a few times.
        if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      }
    }
  }

  return {
    /** Read-only view. Do not mutate the returned object. */
    get data() { return data; },
    read(fn) { return fn(data); },
    update(fn) {
      const draft = structuredClone(data);
      const result = fn(draft);
      persist(draft);
      data = draft;
      writes += 1;
      return result;
    },
    replaceAll(next) { persist(next); data = next; writes += 1; },
    stats() { return { writes, file: memory ? ':memory:' : file }; },
    healthy() {
      try { if (!memory) fs.accessSync(path.dirname(file), fs.constants.W_OK); return true; } catch { return false; }
    },
  };
}

module.exports = { createStore, EMPTY };
