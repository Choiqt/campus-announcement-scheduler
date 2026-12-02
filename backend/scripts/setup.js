'use strict';
/**
 * Creates backend/.env from .env.example and fills every secret with fresh
 * random values. Never overwrites an existing .env unless --force is given.
 *   node scripts/setup.js [--force]
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const example = path.join(root, '.env.example');
const target = path.join(root, '.env');
const force = process.argv.includes('--force');

if (fs.existsSync(target) && !force) {
  console.log('.env already exists - keeping it. Use "npm run setup -- --force" to regenerate secrets.');
  process.exit(0);
}

const demoPassword = `Demo-${crypto.randomBytes(3).toString('hex')}!`;
const generated = {
  TOKEN_SECRET: crypto.randomBytes(48).toString('base64url'),
  DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
  GATEWAY_SHARED_SECRET: crypto.randomBytes(48).toString('base64url'),
  DEMO_PASSWORD: demoPassword,
};

const out = fs.readFileSync(example, 'utf8')
  .split(/\r?\n/)
  .map((line) => {
    const m = line.match(/^([A-Z_]+)=__generated_by_setup__$/);
    return m && generated[m[1]] ? `${m[1]}=${generated[m[1]]}` : line;
  })
  .join('\n')
  .replace('EXAMPLE configuration (no secrets)', 'LOCAL configuration - contains secrets, never commit');

fs.writeFileSync(target, out, { mode: 0o600 });
// A fresh password only applies to freshly seeded data.
const db = path.join(root, 'data', 'db.json');
if (fs.existsSync(db)) { fs.rmSync(db); console.log('Removed old data/db.json so demo users are re-seeded with the new password.'); }

console.log('\nCreated backend/.env with new random secrets.');
console.log('Demo accounts (fictional): organizer1, organizer2, approver1, admin1');
console.log(`Demo password for all of them: ${demoPassword}`);
console.log('(It is also stored as DEMO_PASSWORD in backend/.env.)\n');
