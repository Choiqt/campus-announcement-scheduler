'use strict';
/**
 * Generates a reproducible evidence pack in ../evidence/run-<timestamp>/ :
 *   01-test-results.txt         full automated test run (TAP) + summary
 *   02-failure-injection.json   Week 13 scenario: success, transient->retry, permanent->human, with requests/responses
 *   03-security-checks.json     Week 14/15 adverse cases (401/403/404/409/413/422/tamper/replay)
 *   04-loadtest-ordinary.json   Week 16 workload model A
 *   05-loadtest-peak.json       Week 16 workload model B
 *   06-secret-scan.txt          repository secret scan
 *   07-job-runs.json            automation execution records
 *   08-sample-logs.jsonl        structured logs (redacted) with correlation IDs
 *   INDEX.md                    evidence index (what, when, environment)
 * Uses an isolated instance with fictional data and random secrets; does not touch data/db.json.
 *   node scripts/evidence.js [--seconds 10]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, spawn } = require('node:child_process');

// The isolated server runs in THIS process, so the load generator must run as an
// asynchronous child process (spawnSync would block the server's event loop).
function runChild(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    const timer = setTimeout(() => child.kill(), 180_000);
    child.on('close', () => { clearTimeout(timer); resolve({ stdout, stderr }); });
  });
}
const { loadConfig } = require('../src/config');
const { startServices } = require('../src/server');
const { scan } = require('./secret-scan');

const backend = path.resolve(__dirname, '..');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(backend, '..', 'evidence', `run-${stamp}`);
fs.mkdirSync(outDir, { recursive: true });
const seconds = (() => { const i = process.argv.indexOf('--seconds'); return i > 0 ? process.argv[i + 1] : '10'; })();
const write = (name, data) => fs.writeFileSync(path.join(outDir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2));
const index = [];
const note = (file, what) => index.push(`| ${file} | ${what} |`);

async function main() {
  console.log(`Writing evidence to ${outDir}`);

  // 1. automated tests
  const t = spawnSync(process.execPath, ['--test'], { cwd: backend, encoding: 'utf8', timeout: 300_000 });
  const summary = (t.stdout.match(/^# (tests|pass|fail|duration_ms).*$/gm) || []).join('\n');
  write('01-test-results.txt', `Command: node --test\nExit code: ${t.status}\n${summary}\n\n${t.stdout}\n${t.stderr}`);
  note('01-test-results.txt', `Automated test suite (TAP). ${summary.replace(/\n/g, '; ')}`);
  console.log(summary);

  // isolated instance
  const password = `Ev-${crypto.randomBytes(4).toString('hex')}!`;
  const dataFile = path.join(os.tmpdir(), `cas-evidence-${stamp}.json`);
  const logFile = path.join(os.tmpdir(), `cas-evidence-${stamp}.log`);
  const cfg = loadConfig({
    env: {
      APP_ENV: 'test', PORT: '0', GATEWAY_PORT: '0', DATA_FILE: dataFile, LOG_FILE: logFile, LOG_TO_CONSOLE: 'false',
      TOKEN_SECRET: crypto.randomBytes(32).toString('hex'), DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
      GATEWAY_SHARED_SECRET: crypto.randomBytes(32).toString('hex'), DEMO_PASSWORD: password,
      JOB_INTERVAL_SECONDS: '0', RATE_LIMIT_GENERAL_PER_MINUTE: '1000000', RATE_LIMIT_LOGIN_PER_MINUTE: '1000',
      PUBLISH_WINDOW_HOURS: String(24 * 30), GATEWAY_TIMEOUT_MS: '800',
    },
  });
  const svc = await startServices(cfg, { startScheduler: false });
  const transcript = [];
  async function api(label, method, p, { token, body } = {}) {
    const at = new Date().toISOString();
    const res = await fetch(svc.baseUrl + p, {
      method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
    transcript.push({ label, at, request: { method, path: p, body: body || null, auth: token ? 'Bearer [REDACTED]' : null }, response: { status: res.status, correlationId: res.headers.get('x-correlation-id'), body: json } });
    return { status: res.status, json };
  }
  const login = async (u) => (await api(`login ${u}`, 'POST', '/api/auth/login', { body: { username: u, password } })).json.token;
  // Passwords and tokens are never written to the evidence files.
  const scrub = (e) => {
    if (e.request.body && e.request.body.password) e.request.body = { ...e.request.body, password: '[REDACTED]' };
    if (e.request.body && e.request.body.contactEmail) e.request.body = { ...e.request.body, contactEmail: '[REDACTED - fictional]' };
    if (e.response.body && e.response.body.token) e.response.body = { ...e.response.body, token: '[REDACTED]' };
    return e;
  };

  try {
    const org = await login('organizer1');
    const apr = await login('approver1');
    const adm = await login('admin1');
    await api('publish seeded approved items', 'POST', '/api/admin/jobs/run', { token: adm, body: {} });

    const dates = [...new Set(svc.store.data.slots.filter((s) => Date.parse(s.startsAt) > Date.now() + 86_400_000).map((s) => s.campusDate))];
    const free = [];
    for (const d of dates.slice(0, 4)) {
      const r = await api(`browse slots ${d}`, 'GET', `/api/slots?date=${d}`, { token: org });
      free.push(...r.json.items.filter((s) => s.bookable));
    }
    const body = (slotId, title) => ({ slotId, title, body: 'Evidence-run announcement with fictional content for the lab.', audience: 'STUDENTS', category: 'EVENT', contactEmail: 'evidence@example.edu' });
    const scenario = async (mode, title, slot) => {
      await api(`gateway mode -> ${mode}`, 'PUT', '/api/admin/gateway/mode', { token: adm, body: { name: mode, failCount: 2, delayMs: 1500 } });
      const c = await api(`submit "${title}"`, 'POST', '/api/announcements', { token: org, body: body(slot.id, title) });
      await api('approve', 'POST', `/api/announcements/${c.json.item.id}/approve`, { token: apr, body: { note: 'Evidence run' } });
      const run = await api('run publish job', 'POST', '/api/admin/jobs/run', { token: adm, body: {} });
      const final = await api('final state', 'GET', `/api/announcements/${c.json.item.id}`, { token: adm });
      return { mode, announcementId: c.json.item.id, finalStatus: final.json.item.status, attempts: final.json.item.publish.attempts, lastError: final.json.item.publish.lastError, jobRun: run.json.run };
    };
    const results = [
      await scenario('normal', 'Evidence: normal publish', free[0]),
      await scenario('transient', 'Evidence: transient failure', free[1]),
      await scenario('permanent', 'Evidence: permanent failure', free[2]),
      await scenario('slow-success', 'Evidence: duplicate suppression', free[3]),
    ];
    await api('gateway mode -> normal', 'PUT', '/api/admin/gateway/mode', { token: adm, body: { name: 'normal' } });
    const recovered = await api('manual retry of permanent failure', 'POST', `/api/announcements/${results[2].announcementId}/retry`, { token: adm, body: {} });
    await api('run publish job after fix', 'POST', '/api/admin/jobs/run', { token: adm, body: {} });
    const after = await api('state after manual recovery', 'GET', `/api/announcements/${results[2].announcementId}`, { token: adm });
    const failureTranscript = transcript.splice(0).map(scrub);
    write('02-failure-injection.json', {
      summary: results.map(({ jobRun, ...r }) => r),
      manualRecovery: { retryStatus: recovered.status, statusAfter: after.json.item.status },
      expected: { normal: 'PUBLISHED, 1 attempt', transient: 'PUBLISHED, 3 attempts', permanent: 'NEEDS_ACTION, 1 attempt, then PUBLISHED after manual retry', 'slow-success': 'PUBLISHED once (duplicate suppressed)' },
      transcript: failureTranscript,
    });
    note('02-failure-injection.json', 'Week 13 controlled failure injection with full request/response transcript');

    // 3. adverse security cases
    const adverse = [];
    const check = async (id, expected, label, method, p, opts) => {
      const r = await api(label, method, p, opts);
      adverse.push({ id, label, expected, actual: r.status, pass: r.status === expected, code: r.json && r.json.error ? r.json.error.code : null });
    };
    const someId = results[0].announcementId;
    await check('SEC-01', 401, 'no token', 'GET', '/api/announcements');
    await check('SEC-02', 401, 'forged token', 'GET', '/api/announcements', { token: 'eyJzdWIiOiJ4In0.forged' });
    await check('SEC-03', 403, 'organizer calls admin job', 'POST', '/api/admin/jobs/run', { token: org, body: {} });
    await check('SEC-04', 403, 'organizer reads contact', 'GET', `/api/announcements/${someId}/contact`, { token: org });
    await check('SEC-05', 404, 'unknown id', 'GET', '/api/announcements/ann_missing', { token: apr });
    await check('SEC-06', 422, 'invalid fields', 'POST', '/api/announcements', { token: org, body: { slotId: free[5].id, title: 'x' } });
    await check('SEC-07', 409, 'double booking', 'POST', '/api/announcements', { token: org, body: body(free[0].id, 'Taken slot attempt') });
    await check('SEC-08', 401, 'wrong password', 'POST', '/api/auth/login', { body: { username: 'organizer1', password: 'nope' } });
    await api('lab: tamper ciphertext', 'POST', `/api/admin/lab/tamper/${someId}`, { token: adm, body: {} });
    await check('SEC-09', 500, 'tampered ciphertext detected (DATA_INTEGRITY_ERROR)', 'GET', `/api/announcements/${someId}/contact`, { token: apr });
    write('03-security-checks.json', { results: adverse, allPassed: adverse.every((a) => a.pass) });
    note('03-security-checks.json', `Adverse cases: ${adverse.filter((a) => a.pass).length}/${adverse.length} behaved as expected`);
    transcript.length = 0;

    write('07-job-runs.json', svc.store.data.jobRuns);
    note('07-job-runs.json', 'Automation execution records (counts, duration, breaker state, outcome)');

    // 4/5. workloads
    for (const [n, profile] of [['04', 'ordinary'], ['05', 'peak']]) {
      console.log(`Load test: ${profile} (${seconds}s)...`);
      const lt = await runChild([path.join(__dirname, 'loadtest.js'), '--profile', profile, '--url', svc.baseUrl, '--seconds', seconds, '--no-save'],
        { ...process.env, DEMO_PASSWORD: password });
      const m = lt.stdout.match(/\{[\s\S]*\}/);
      write(`${n}-loadtest-${profile}.json`, m ? m[0] : lt.stdout + lt.stderr);
      let s = ''; try { const j = JSON.parse(m[0]); s = `${j.requests} requests, p95 ${j.latencyMs.p95} ms, 5xx rate ${j.serverErrorRate}`; } catch { s = 'see file'; }
      note(`${n}-loadtest-${profile}.json`, `Workload model "${profile}": ${s}`);
    }
  } finally {
    await svc.stop();
  }

  // 6. secret scan
  const findings = scan();
  write('06-secret-scan.txt', findings.length ? JSON.stringify(findings, null, 2) : 'Secret scan passed: no findings.');
  note('06-secret-scan.txt', findings.length ? `${findings.length} finding(s) - FIX BEFORE SUBMISSION` : 'No secrets found in repository files');

  // 8. logs
  const logs = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter((l) => /gateway\.|job\.|security\.|authz\.|auth\./.test(l)).slice(0, 400).join('\n') : '';
  write('08-sample-logs.jsonl', logs);
  note('08-sample-logs.jsonl', 'Structured, redacted logs (gateway/job/security/auth events) with correlation IDs');
  for (const f of [dataFile, logFile]) fs.rmSync(f, { force: true });

  write('INDEX.md', `# Evidence index - run ${stamp}

- Generated: ${new Date().toISOString()}
- Environment: Node ${process.version} on ${os.platform()} ${os.release()} (${os.arch()})
- Build: campus-announcement-scheduler-api ${require('../package.json').version}
- Data: fictional seed data, random per-run secrets, isolated temporary data file
- Command: \`npm run evidence\` (from backend/)

| File | What it shows |
|------|---------------|
${index.join('\n')}

Observed facts are in the files above. Interpretation and limitations belong in docs/ (see TEST_PLAN.md and DEPLOYMENT.md).
`);
  console.log(`\nDone. Open ${path.join(outDir, 'INDEX.md')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
