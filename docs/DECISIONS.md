# Decision records

Each record follows the module format: context, decision, alternatives, consequences
(including the disadvantages), evidence, and review condition.

---

## ADR-001 Backend runtime: Node.js with built-in modules only

- **Context.** The course needs an approved backend that any classmate can run on Windows or
  macOS without internet-heavy setup. The panel will ask where every line of code comes from.
- **Decision.** Plain Node.js (18+) with `node:http`, `node:crypto` and `node:test`. The backend
  uses no npm runtime dependencies.
- **Alternatives.**
  - *Express/Fastify.* Familiar routing and middleware, but it adds dependencies to audit and keep
    updated.
  - *Python FastAPI.* Automatic OpenAPI and Pydantic validation, but it needs a Python toolchain
    and virtual environments on every lab PC.
- **Consequences.** Setup is just `npm run setup && npm start`, nothing is installed, and every
  control is visible in our own code. On the down side, we maintain a small router and validation
  layer ourselves, the OpenAPI document is written by hand and can drift from the code (mitigated
  by a path-comparison check), and there is less built-in protection than a mature framework gives.
- **Evidence.** `npm test` passes on a clean checkout. `package.json` has no `dependencies`.
- **Review condition.** If the team grows or the API passes about 30 routes, move to Fastify with
  schema-based validation.

## ADR-002 Storage: single JSON document with atomic writes

- **Context.** The prototype runs as one instance with fictional data and needs atomic,
  all-or-nothing state changes (slot + announcement + audit + notification).
- **Decision.** Keep the state in memory. Each change is made on a cloned draft, written to a temp
  file, and then renamed over the original. Node's single thread serializes the writes.
- **Alternatives.**
  - *SQLite.* Real transactions and unique constraints, but it needs a native module or Node 22's
    experimental `node:sqlite`.
  - *PostgreSQL.* Production-grade, but too heavy for lab PCs.
- **Consequences.** It is simple and there is no partial write (the evidence shows no
  double-booking under concurrent submissions). On the down side, it is **not safe for more than
  one API instance**, every write rewrites the whole file (latency grows with data size; see the
  load tests), and there are no ad-hoc queries.
- **Evidence.** TC-10 (concurrent double booking gives one 201 and one 409). The peak load test
  showed zero 5xx responses.
- **Review condition.** Move to SQLite/PostgreSQL with a unique index on `slot_id` before any
  multi-instance deployment, or when the data passes about 5 MB.

## ADR-003 Automation pattern: scheduled polling job + manual trigger

- **Context.** Approved items must reach the display before their slot. Volume is low (tens per
  day), the gateway may be offline, and we need visible, auditable runs.
- **Decision.** Run an in-process interval job every 30 s, with a single-flight guard, a lease
  checkpoint on each item, and an admin "Run now" trigger.
- **Alternatives.**
  - *Publish immediately on approval (event-driven).* Lowest latency, but it couples the approve
    request to gateway availability and makes the approver wait for retries.
  - *Message queue (RabbitMQ/Redis).* Durable, with built-in retries and a dead-letter queue, but
    it adds infrastructure the lab does not have.
- **Consequences.** It tolerates gateway outages (items wait as APPROVED) and is easy to observe
  (`jobRuns`). On the down side, publication is delayed by up to one interval, the job is lost if
  the process stops (on restart, lease recovery puts items back), and it does not scale across
  instances.
- **Evidence.** TC-30 to TC-39 and `evidence/run-*/02-failure-injection.json`.
- **Review condition.** If latency under 30 s becomes a requirement, or the system runs more than
  one instance, move to a queue with a dead-letter queue.

## ADR-004 Secure exchange: HMAC-signed requests + AES-256-GCM at rest

- **Context.** The gateway is owned by another office. Contact details of student officers are
  personal data. We must not invent cryptography.
- **Decision.**
  - (a) Sign each gateway request with HMAC-SHA256 over `timestamp.nonce.body`, include an
    Idempotency-Key, and have the receiver check freshness (±300 s) and nonce reuse.
  - (b) Encrypt contact details with AES-256-GCM: a random 96-bit IV, the record ID as AAD, and a
    versioned envelope (`v1:iv:tag:ct`).
  - (c) Hash passwords with scrypt, and sign session tokens with HMAC.
- **Alternatives.**
  - *mTLS between API and gateway.* Strong peer authentication, but certificate management is out
    of reach in the lab. Recommended for production.
  - *JWT library / OAuth server.* A standard format, but it is a dependency with known misuse
    pitfalls such as `alg=none`.
  - *Encrypting the whole data file.* Simpler, but it does not limit which roles can read the
    contact details.
- **Consequences.** Tampering, replay and record-swapping are detected (TC-20, TC-51, TC-55,
  TC-56). The disadvantages:
  - The shared secret must be rotated by hand, and both sides must hold it.
  - Key rotation for data at rest needs a re-encryption script (not built yet; the envelope
    carries `v1` for this).
  - Tokens cannot be revoked across instances (the revocation list is local).
  - TLS is not terminated by the app in the lab.
- **Evidence.** `test/security.test.js` and `evidence/run-*/03-security-checks.json`.
- **Review condition.** Before production, use mTLS or an API gateway, a key-management service
  for `DATA_ENCRYPTION_KEY`, SSO (the university IdP) instead of local passwords, and TLS
  everywhere.

## ADR-005 Failure classification and bounded retry

- **Decision.**
  - *Transient* (5xx, 408, 429, timeout, network) gets up to 3 attempts with equal-jitter
    exponential backoff (250 ms base, 2 s cap).
  - *Permanent* (other 4xx) gets no retry and the item goes to NEEDS_ACTION.
  - A circuit breaker opens after 5 consecutive failures for 30 s, and remaining work is deferred.
- **Alternatives.** Unlimited retries would hide failures and keep hammering the dependency.
  No retry would turn every brief blip into human work.
- **Consequences.** The worst-case run time per item is bounded (about 3 × timeout + backoff,
  ≈ 7 s). One item can block the run for that long, because items are processed sequentially.
- **Evidence.** TC-31, TC-32, TC-34, TC-36.
- **Review condition.** Process items concurrently, with a limit, if the queue grows past about
  50 items per run.

## ADR-006 Client: Flutter Web with in-memory token

- **Decision.** Keep the bearer token in Dart memory only. Do not use localStorage or cookies.
- **Alternatives.**
  - *localStorage.* The session survives a reload, but any XSS can read it.
  - *HttpOnly cookie.* Better against XSS, but it needs CSRF protection and a same-site setup.
- **Consequences.** A page reload signs the user out, which is acceptable for a short review
  session. There is a known gap: no Content-Security-Policy is set on the static Flutter files,
  because Flutter Web loads CanvasKit/fonts from Google's CDN by default and needs WebAssembly.
  The API responses do carry `default-src 'none'`, plus nosniff and DENY framing on everything.
- **Review condition.** Move to HttpOnly, SameSite=Strict cookies once the app sits behind the
  university SSO.
