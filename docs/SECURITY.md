# Security summary (Weeks 14-15)

## Assets and threats

| Asset | Threat | Control (where) | Verified by |
|-------|--------|-----------------|-------------|
| Organizer contact email/phone (personal data) | Disclosure via API, logs, backups or the gateway | AES-256-GCM at rest with record-bound AAD (`announcements.js`). Never in list/detail responses. Decrypt endpoint for APPROVER/ADMIN only, and audited. Logger redacts `email`, `phone`, `contact`. Gateway payload minimized and the receiver rejects extra fields. | TC-07, TC-19, TC-41, TC-57 |
| Stored ciphertext | Tampering / swapping between records | GCM auth tag plus AAD = announcement ID. Failure returns `DATA_INTEGRITY_ERROR` with no partial data. | TC-20, TC-51 |
| Accounts | Password guessing, enumeration | scrypt hashes. Same message and similar timing for unknown user and wrong password (dummy hash). Lockout after 5 failures. Login rate limit per IP. | TC-03, TC-04, TC-24 |
| Session token | Forgery, role escalation, reuse after logout | HMAC-SHA256 signature checked in constant time. Role in the token must match the stored user. Expiry. Revocation list on logout. Kept in browser memory only. | TC-05, TC-06, TC-53 |
| Approval decision | Organizer approving own content; admin bypassing OSA | Role checks on the server (APPROVER only approves/rejects). Self-approval blocked. Object-level checks (organizers get 404 for others' records). | TC-13, TC-25 |
| Slot inventory | Double booking, duplicate submissions | Serialized atomic update with a slot status check. Idempotency-Key replay with a payload hash. | TC-10, TC-11 |
| Gateway channel | Spoofed / altered / replayed publish requests | HMAC over `timestamp.nonce.body`, ±300 s window, nonce cache, Idempotency-Key de-duplication. | TC-54 to TC-56, TC-35 |
| Display content | HTML/script injection on displays | Plain-text rule: `<` and `>` rejected. Length limits per channel. | TC-09 |
| Availability | Request floods, huge bodies, slow dependency | General and login rate limits, 16 KB body limit, request/header timeouts, gateway timeout, bounded retries, circuit breaker. | TC-21, TC-24, TC-34, TC-36 |
| Secrets | Committed to the repository or exposed in the client | `.env` generated locally and git-ignored. Server refuses placeholder or short secrets. No secrets in Flutter. `npm run secret-scan`. | TC-58, `06-secret-scan.txt` |
| Diagnostics | Stack traces / internals leaked to users | Generic error with a correlation ID. Details only in the server log. | TC-22 |
| Lab tools | Failure injection or reset used in production | Code refuses them when `APP_ENV=production`. Config check forbids localhost CORS there. | TC-25 |

## Secure exchange design (Week 14 lab mapping)

- **Minimized record:** the gateway receives `announcementId, version, channelId, channelName,
  startsAt, title, body, audience` and nothing else.
- **Transport:** loopback HTTP in the lab. For a controlled deployment, run behind a
  TLS-terminating reverse proxy, or set `TLS_CERT_FILE`/`TLS_KEY_FILE` for the API and use an
  `https://` `GATEWAY_URL`. The publisher picks `https` automatically.
- **Authenticated encryption:** `node:crypto` AES-256-GCM with a random 12-byte IV per message.
  The key comes from `DATA_ENCRYPTION_KEY` (32 bytes, base64), outside the source code.
- **Reject altered or replayed messages:** see the gateway receiver (`src/gateway/mockGateway.js`).
- **Evidence without secrets:** the evidence script redacts tokens, passwords and contact data,
  and generates random per-run secrets.

## Hardening sprint (Week 15) - before and after

These are the five hardening controls in this build, each tied to a test. To produce genuine
before-and-after evidence, temporarily disable one control (for example comment out the
`minLeadHours` check), run `npm test`, save the failing output, restore the control, and rerun.
Do not present this table as history you did not observe.

| # | Weakness without the control | Risk | Control | Evidence |
|---|-----------------------------------|------|-----|----------|
| 1 | Slots in the past or within minutes could be booked | Unreviewable reservations | `MIN_LEAD_HOURS` rule and `bookable` flag | TC-12 |
| 2 | Double-clicking Submit created two records | Duplicate reservations | Idempotency-Key per form plus a server replay store | TC-11 |
| 3 | Unknown users answered faster than wrong passwords | Username enumeration | Dummy scrypt verification | TC-03 |
| 4 | Retrying a slow gateway published twice | Duplicate display | Gateway de-duplicates by Idempotency-Key | TC-35 |
| 5 | Gateway outage made every item retry 3× | Hammering the dependency, long runs | Circuit breaker defers the remaining queue | TC-36 |

Add the weaknesses *your* team actually found during testing and link the fixing commits.

## Residual risks (honest limitation statement)

1. Local accounts instead of university SSO. Passwords are only as good as their distribution.
2. One shared HMAC secret for the gateway, with manual rotation. No mTLS.
3. No re-encryption tool for rotating `DATA_ENCRYPTION_KEY` (the envelope is versioned to allow one).
4. Rate limits, lockout and token revocation are held in memory per process: they reset on
   restart and are not shared across instances.
5. No CSP on the static Flutter files. Flutter loads CanvasKit/fonts from a CDN by default.
6. The JSON store has no backup/restore automation and no encryption of non-personal fields.
7. Audit entries can be edited by anyone with file-system access (they are not tamper-evident).
8. The prototype is **not production ready** and has not had an independent penetration test.
