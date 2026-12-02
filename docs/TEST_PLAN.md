# Test plan and traceability matrix (Week 15)

**How to run:**
- `cd backend && npm test`: all automated tests (Node's built-in runner, no dependencies).
- `npm run evidence`: the tests plus failure injection, security checks, load tests and a secret
  scan, saved to `evidence/run-<timestamp>/`.
- Postman: import `postman/CampusAnnouncementScheduler.postman_collection.json`, set `demoPassword`,
  run folders 0-4 in order.
- `cd frontend && flutter test`: client validation and widget tests.

Test data is fictional (`example.edu` addresses, "(fictional)" names). Each test server instance
uses random secrets and in-memory storage.

## Requirements

| ID | Requirement |
|----|-------------|
| R1 | Organizers reserve only AVAILABLE slots at least `MIN_LEAD_HOURS` ahead. A slot can never be held twice. |
| R2 | Input is validated on the server, which is authoritative. Errors name the field. |
| R3 | Only authenticated users can use the API. Roles restrict actions. Organizers see only their own records. |
| R4 | Every announcement needs a human approval. Sensitive ones need a note. |
| R5 | Approved items are published automatically. Transient failures are retried within a bound. Permanent failures go to a human. Nothing is published twice. |
| R6 | Personal data is encrypted at rest, minimized in transit, and never logged. Tampering is detected. |
| R7 | The service fails safely: consistent errors, no internals, rate limits, body limits. |
| R8 | Operations are observable: health/readiness, metrics, job runs, audit trail, correlation IDs. |

## Traceability matrix

| Test | Req | Type | Input / condition | Expected result |
|------|-----|------|-------------------|-----------------|
| TC-01 | R8 | positive | GET /health, /ready | 200; storage ok; gateway reachable |
| TC-02 | R3 | positive | valid login | 200 token; no password hash in body |
| TC-03 | R3 | negative | wrong password / unknown user | 401 INVALID_CREDENTIALS, identical message |
| TC-04 | R3 | negative | 5 failed logins then a correct one | 429 LOGIN_LOCKED + Retry-After |
| TC-05 | R3 | auth | no token; altered token | 401 UNAUTHENTICATED |
| TC-06 | R3 | auth | token after logout | 401 |
| TC-07 | R1,R6 | positive | valid submission | 201 PENDING_REVIEW; slot RESERVED; contact not in response; stored `v1:` ciphertext |
| TC-08 | R2 | negative | bad title/body/audience/category/email/phone | 422 with all six field errors |
| TC-09 | R2,R7 | negative | `<script>` in body | 422 body |
| TC-10 | R1 | concurrency | two organizers, same slot, simultaneously | exactly one 201, one 409 SLOT_UNAVAILABLE |
| TC-11 | R1 | duplicate | same Idempotency-Key twice; then different body | 201 replayed (same id, header); 409 IDEMPOTENCY_CONFLICT |
| TC-12 | R1 | boundary | slot within lead time / past | 422 slotId |
| TC-13 | R3 | forbidden | organizer approves; organizer reads another's record | 403 FORBIDDEN; 404 |
| TC-14 | R3 | not-found | unknown id | 404 NOT_FOUND |
| TC-15 | R4 | positive | approver approves; approves again | 200, slot APPROVED, organizer notified; 409 INVALID_STATE |
| TC-16 | R4 | boundary | approve sensitive item without note | 422; with note 200 |
| TC-17 | R4 | negative | reject without reason; with reason | 422; 200, slot AVAILABLE |
| TC-18 | R1 | positive | organizer cancels own pending item | 200 CANCELLED, slot AVAILABLE |
| TC-19 | R6 | authz | organizer vs approver reads contact | 403; 200 + CONTACT_VIEWED audit |
| TC-20 | R6 | tamper | flip one ciphertext bit then read | 500 DATA_INTEGRITY_ERROR, no plaintext |
| TC-21 | R7 | negative | malformed JSON; text/plain; 20 KB body | 400; 415; 413 |
| TC-22 | R7 | hardening | any error | nosniff, DENY, CSP, no-store, correlation id, no stack |
| TC-23 | R7 | hardening | CORS from localhost vs unknown origin | allowed vs no ACAO header |
| TC-24 | R7 | hardening | 4 logins with limit 3/min | 429 RATE_LIMITED + Retry-After |
| TC-25 | R3,R7 | forbidden | approver calls admin ops; prod failure injection | 403; 403 |
| TC-26 | R1 | business rule | pending limit reached | 409 PENDING_LIMIT_REACHED |
| TC-27 | R6 | privacy | public board | only published items, no organizer IDs or ciphertext |
| TC-30 | R5 | recovery-positive | normal gateway | PUBLISHED after 1 attempt; on board |
| TC-31 | R5 | transient | gateway 503 ×2 | PUBLISHED after 3 attempts; 2 retry logs |
| TC-32 | R5 | permanent | gateway 422 | NEEDS_ACTION after 1 attempt; admin notified |
| TC-33 | R5 | recovery | admin retry after fix | PUBLISHED |
| TC-34 | R5 | timeout | gateway slower than timeout | NEEDS_ACTION after exactly 3 attempts; run < 5 s |
| TC-35 | R5 | duplicate | gateway records but replies late | PUBLISHED; duplicates = 1; one copy at gateway |
| TC-36 | R5,R8 | dependency failure | gateway down | breaker OPEN; work deferred; /ready degraded; recovers |
| TC-37 | R4 | automation | pending item reaches review cut-off | EXPIRED; slot AVAILABLE |
| TC-38 | R5 | crash recovery | item stuck PUBLISHING, lease expired | recovered and PUBLISHED |
| TC-39 | R5 | concurrency | two manual runs at once | 200 and 409 JOB_ALREADY_RUNNING |
| TC-40 | R8 | positive | daily summary | slot counts by status |
| TC-41 | R6,R8 | privacy | inspect logs | no email, password or secret; correlation ids |
| TC-50-53 | R6,R3 | crypto unit | GCM round-trip / tamper / wrong key / AAD swap; scrypt; token forgery/expiry | as named |
| TC-54-57 | R6 | gateway | valid signed; forged/altered; replay/stale; extra PII field | 201; 401; 409/401; 422 |
| TC-58 | R6 | secret scan | repository files | no findings |
| UI-01-03 | R2,R3 | Flutter | `flutter test` (validators, sign-in screen) | pass |

## Manual browser checks (record screenshots in evidence/)

| ID | Check | Expected |
|----|-------|----------|
| M-01 | Desktop ≥1000 px, tablet ~768 px, narrow ~390 px (DevTools device toolbar) | Extended rail / compact rail / bottom bar; no clipped text |
| M-02 | Keyboard only: Tab through login, slots, form; Enter submits | Visible focus, logical order, all actions reachable |
| M-03 | Stop the API, then use the app | "Cannot reach the server" with Try again; no crash |
| M-04 | Submit a form with errors | Field messages appear under each field; server errors shown on the same field |
| M-05 | Sign in as organizer, open the Operations URL / admin actions | Not offered; API returns 403 if forced |
| M-06 | Wait for token expiry (set `TOKEN_TTL_MINUTES=1`) | Returned to sign-in with "session expired" |

## Result log

The automated run output is the result log (`evidence/run-*/01-test-results.txt`). Record manual
results here:

| ID | Date/time | Build | Tester | Actual | Pass/Fail | Notes |
|----|-----------|-------|--------|--------|-----------|-------|
| M-01 | | | | | | |
