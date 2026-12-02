'use strict';
/**
 * Lightweight secret scanner for the repository (Week 14/15 evidence).
 * Flags likely credentials in tracked source/config files. The local .env,
 * data/, logs/, node_modules/ and build output are excluded because they are
 * git-ignored and never submitted.
 *   node scripts/secret-scan.js
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'data', 'logs', 'build', '.dart_tool', 'evidence', '.idea', '.vscode']);
const SKIP_FILES = new Set(['.env', 'secret-scan.js']);
const EXT = /\.(js|json|dart|ya?ml|md|env|example|txt|html|sh|bat|ps1)$/i;

const RULES = [
  { id: 'private-key', re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { id: 'aws-key', re: /AKIA[0-9A-Z]{16}/ },
  { id: 'github-token', re: /gh[pousr]_[A-Za-z0-9]{30,}/ },
  { id: 'assigned-secret', re: /^(TOKEN_SECRET|DATA_ENCRYPTION_KEY|GATEWAY_SHARED_SECRET|DEMO_PASSWORD)=(?!__generated_by_setup__)\S+/m },
  { id: 'bearer-literal', re: /Bearer\s+[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}/ },
];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out); }
    else if (!SKIP_FILES.has(e.name) && (EXT.test(e.name) || e.name === '.env.example')) out.push(path.join(dir, e.name));
  }
  return out;
}

function scan() {
  const findings = [];
  for (const file of walk(ROOT)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const r of RULES) {
      const m = text.match(r.re);
      if (m) findings.push({ file: path.relative(ROOT, file), rule: r.id });
    }
  }
  return findings;
}

if (require.main === module) {
  const f = scan();
  if (f.length) { console.error('Possible secrets found:'); console.error(f); process.exit(1); }
  console.log(`Secret scan passed: no findings in ${walk(ROOT).length} files.`);
}

module.exports = { scan };
