'use strict';
/** Generates postman/CampusAnnouncementScheduler.postman_collection.json (v2.1). */
const fs = require('node:fs');
const path = require('node:path');

const tests = (lines) => [{ listen: 'test', script: { type: 'text/javascript', exec: lines } }];
const pre = (lines) => ({ listen: 'prerequest', script: { type: 'text/javascript', exec: lines } });
const req = (name, method, url, { token, body, headers = [], test = [], prerequest } = {}) => ({
  name,
  event: [...tests(test), ...(prerequest ? [pre(prerequest)] : [])],
  request: {
    method,
    header: [
      ...(body !== undefined ? [{ key: 'Content-Type', value: 'application/json' }] : []),
      ...(token ? [{ key: 'Authorization', value: `Bearer {{${token}}}` }] : []),
      ...headers,
    ],
    url: { raw: `{{baseUrl}}${url}`, host: ['{{baseUrl}}'], path: url.split('?')[0].split('/').filter(Boolean), ...(url.includes('?') ? { query: url.split('?')[1].split('&').map((kv) => ({ key: kv.split('=')[0], value: kv.split('=')[1] })) } : {}) },
    ...(body !== undefined ? { body: { mode: 'raw', raw: typeof body === 'string' ? body : JSON.stringify(body, null, 2) } } : {}),
  },
});
const status = (code) => [`pm.test('status is ${code}', () => pm.response.to.have.status(${code}));`];
const errCode = (code) => [`pm.test('error code ${code}', () => pm.expect(pm.response.json().error.code).to.eql('${code}'));`];
const login = (user, varName) => req(`Login ${user}`, 'POST', '/api/auth/login', {
  body: { username: user, password: '{{demoPassword}}' },
  test: [...status(200), `pm.collectionVariables.set('${varName}', pm.response.json().token);`],
});
const annBody = (slotVar, title = 'Postman: Org Fair') => ({
  slotId: `{{${slotVar}}}`, title, body: 'Join the organization fair at the Quadrangle, 9AM to 4PM.', audience: 'STUDENTS', category: 'EVENT', contactEmail: 'events@example.edu',
});
const pickSlot = (varName, idx) => [
  ...status(200),
  'const free = pm.response.json().items.filter(s => s.bookable);',
  `pm.test('has at least ${idx + 1} bookable slot(s)', () => pm.expect(free.length).to.be.above(${idx}));`,
  `pm.collectionVariables.set('${varName}', free[${idx}].id);`,
];
const setDate = [
  "const d = new Date(Date.now() + (Number(pm.collectionVariables.get('daysAhead')) || 1) * 86400000 + 8 * 3600000);",
  "pm.collectionVariables.set('slotDate', d.toISOString().slice(0, 10));",
];
const mode = (name, extra = {}) => req(`Lab: gateway mode -> ${name}`, 'PUT', '/api/admin/gateway/mode', { token: 'adminToken', body: { name, ...extra }, test: status(200) });

const collection = {
  info: {
    name: 'Campus Announcement Scheduler - Integration Tests',
    description: 'Normal, invalid, unauthorized, forbidden, not-found, duplicate, timeout and dependency-failure cases (Week 15).\nSet demoPassword to the DEMO_PASSWORD printed by `npm run setup`. Run the folders in order with the Collection Runner. daysAhead=1 keeps the test slots inside PUBLISH_WINDOW_HOURS (48 h) so the publish job picks them up. Use fictional data only.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'http://127.0.0.1:8080' },
    { key: 'demoPassword', value: '' },
    { key: 'daysAhead', value: '1' },
    { key: 'slotDate', value: '' },
    { key: 'orgToken', value: '' }, { key: 'org2Token', value: '' }, { key: 'approverToken', value: '' }, { key: 'adminToken', value: '' },
    { key: 'slotA', value: '' }, { key: 'slotB', value: '' }, { key: 'annId', value: '' }, { key: 'annTimeoutId', value: '' },
  ],
  item: [
    {
      name: '0 Operations',
      item: [
        req('Health', 'GET', '/health', { test: [...status(200), "pm.test('ok', () => pm.expect(pm.response.json().status).to.eql('ok'));"] }),
        req('Readiness', 'GET', '/ready', { test: status(200) }),
      ],
    },
    {
      name: '1 Authentication',
      item: [
        login('organizer1', 'orgToken'), login('organizer2', 'org2Token'), login('approver1', 'approverToken'), login('admin1', 'adminToken'),
        mode('normal'),
        req('Wrong password -> 401', 'POST', '/api/auth/login', { body: { username: 'organizer1', password: 'wrong-password' }, test: [...status(401), ...errCode('INVALID_CREDENTIALS')] }),
        req('No token -> 401', 'GET', '/api/announcements', { test: [...status(401), ...errCode('UNAUTHENTICATED')] }),
        req('Forged token -> 401', 'GET', '/api/announcements', { headers: [{ key: 'Authorization', value: 'Bearer eyJzdWIiOiJhZG1pbiJ9.forged' }], test: status(401) }),
      ],
    },
    {
      name: '2 Normal workflow',
      item: [
        req('Browse slots (pick two free slots)', 'GET', '/api/slots?date={{slotDate}}&channelId=web-banner', { token: 'orgToken', prerequest: setDate, test: [...pickSlot('slotA', 0), "pm.collectionVariables.set('slotB', pm.response.json().items.filter(s => s.bookable)[1].id);"] }),
        req('Submit announcement -> 201 RESERVED', 'POST', '/api/announcements', {
          token: 'orgToken', body: annBody('slotA'), headers: [{ key: 'Idempotency-Key', value: 'postman-{{slotA}}' }],
          test: [...status(201), "const a = pm.response.json().item; pm.collectionVariables.set('annId', a.id);", "pm.test('pending review', () => pm.expect(a.status).to.eql('PENDING_REVIEW'));", "pm.test('no contact in response', () => pm.expect(pm.response.text()).to.not.include('events@example.edu'));"],
        }),
        req('Duplicate submit (same Idempotency-Key) -> replayed', 'POST', '/api/announcements', {
          token: 'orgToken', body: annBody('slotA'), headers: [{ key: 'Idempotency-Key', value: 'postman-{{slotA}}' }],
          test: [...status(201), "pm.test('replayed header', () => pm.expect(pm.response.headers.get('idempotent-replayed')).to.eql('true'));", "pm.test('same id', () => pm.expect(pm.response.json().item.id).to.eql(pm.collectionVariables.get('annId')));"],
        }),
        req('Approver approves -> 200', 'POST', '/api/announcements/{{annId}}/approve', { token: 'approverToken', body: { note: 'Checked by OSA' }, test: [...status(200), "pm.test('approved', () => pm.expect(pm.response.json().item.status).to.eql('APPROVED'));"] }),
        req('Run publish job', 'POST', '/api/admin/jobs/run', { token: 'adminToken', body: {}, test: status(200) }),
        req('Announcement is PUBLISHED', 'GET', '/api/announcements/{{annId}}', { token: 'orgToken', test: [...status(200), "pm.test('published', () => pm.expect(pm.response.json().item.status).to.eql('PUBLISHED'));"] }),
        req('Audit trail', 'GET', '/api/announcements/{{annId}}/audit', { token: 'approverToken', test: [...status(200), "pm.test('has entries', () => pm.expect(pm.response.json().items.length).to.be.above(2));"] }),
      ],
    },
    {
      name: '3 Adverse cases',
      item: [
        req('Invalid fields -> 422', 'POST', '/api/announcements', { token: 'orgToken', body: { slotId: '{{slotB}}', title: 'Hi', body: 'short', audience: 'NOBODY', category: 'X', contactEmail: 'nope' }, test: [...status(422), ...errCode('VALIDATION_FAILED'), "pm.test('field errors', () => pm.expect(Object.keys(pm.response.json().error.fields)).to.include.members(['title','body','audience','category','contactEmail']));"] }),
        req('Malformed JSON -> 400', 'POST', '/api/announcements', { token: 'orgToken', body: '{"title": ', test: status(400) }),
        req('Double booking taken slot -> 409', 'POST', '/api/announcements', { token: 'org2Token', body: annBody('slotA', 'Trying a taken slot'), test: [...status(409), ...errCode('SLOT_UNAVAILABLE')] }),
        req('Organizer tries to approve -> 403', 'POST', '/api/announcements/{{annId}}/approve', { token: 'orgToken', body: {}, test: [...status(403), ...errCode('FORBIDDEN')] }),
        req('Organizer reads contact -> 403', 'GET', '/api/announcements/{{annId}}/contact', { token: 'orgToken', test: status(403) }),
        req("Other organizer's record -> 404", 'GET', '/api/announcements/{{annId}}', { token: 'org2Token', test: status(404) }),
        req('Unknown id -> 404', 'GET', '/api/announcements/ann_doesnotexist', { token: 'approverToken', test: [...status(404), ...errCode('NOT_FOUND')] }),
        req('Approve twice -> 409 INVALID_STATE', 'POST', '/api/announcements/{{annId}}/approve', { token: 'approverToken', body: {}, test: [...status(409), ...errCode('INVALID_STATE')] }),
      ],
    },
    {
      name: '4 Dependency failure and recovery',
      item: [
        mode('timeout', { delayMs: 5000 }),
        req('Submit second announcement', 'POST', '/api/announcements', { token: 'orgToken', body: annBody('slotB', 'Postman: timeout case'), test: [...status(201), "pm.collectionVariables.set('annTimeoutId', pm.response.json().item.id);"] }),
        req('Approve it', 'POST', '/api/announcements/{{annTimeoutId}}/approve', { token: 'approverToken', body: {}, test: status(200) }),
        req('Run job (gateway times out, bounded retries)', 'POST', '/api/admin/jobs/run', { token: 'adminToken', body: {}, test: [...status(200), "pm.test('partial outcome', () => pm.expect(pm.response.json().run.outcome).to.eql('PARTIAL'));"] }),
        req('Item routed to human: NEEDS_ACTION', 'GET', '/api/announcements/{{annTimeoutId}}', { token: 'adminToken', test: [...status(200), "const a = pm.response.json().item;", "pm.test('needs action', () => pm.expect(a.status).to.eql('NEEDS_ACTION'));", "pm.test('3 attempts, not endless', () => pm.expect(a.publish.attempts).to.eql(3));"] }),
        mode('normal'),
        req('Admin manual retry -> 200', 'POST', '/api/announcements/{{annTimeoutId}}/retry', { token: 'adminToken', body: {}, test: status(200) }),
        req('Run job again', 'POST', '/api/admin/jobs/run', { token: 'adminToken', body: {}, test: status(200) }),
        req('Recovered: PUBLISHED', 'GET', '/api/announcements/{{annTimeoutId}}', { token: 'adminToken', test: [...status(200), "pm.test('published', () => pm.expect(pm.response.json().item.status).to.eql('PUBLISHED'));"] }),
        req('Metrics', 'GET', '/api/admin/metrics', { token: 'adminToken', test: status(200) }),
        req('Daily summary', 'GET', '/api/admin/summary', { token: 'approverToken', test: status(200) }),
      ],
    },
  ],
};

const out = path.resolve(__dirname, '..', '..', 'postman', 'CampusAnnouncementScheduler.postman_collection.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(collection, null, 2));
console.log(`Wrote ${out}`);
