# Architecture - Campus Announcement Scheduler

## 1. Bounded problem

Student organizations ask the Office of Student Affairs (OSA) to put announcements on campus
channels: the LED board at the main gate, the website banner, the PA system and the email
bulletin. Today OSA tracks requests by hand, checks for double bookings, approves them, and then
types each one into the display system.

**The bounded workflow automated here:** an organizer reserves a time slot by submitting an
announcement. An OSA reviewer approves or rejects it, and a scheduled job pushes approved
announcements to the display gateway. The job handles retries and recovery and keeps an audit
trail. **A human decision is never removed:** every announcement needs approval, and sensitive
advisories (suspensions, emergencies) need a written approval note.

| Item | Definition |
|------|------------|
| Actors | Organizer (student officer), Approver (OSA staff), Admin (IT integration owner), Display Gateway (external system) |
| Trigger | Time-based schedule every `JOB_INTERVAL_SECONDS` (default 30 s), plus a manual "Run now" for the admin |
| Trusted inputs | Authenticated API requests that pass server-side validation; the server's own clock and data store |
| Outputs | Published announcement on the gateway; slot status; notifications; audit trail; daily summary |
| External dependency | Campus Display Gateway. A mock runs on its own port in the lab. |
| Human approval points | Approve/reject every item; a note is required for sensitive items; manual retry or cancel for NEEDS_ACTION |
| Explicit non-goals | Real SSO, real SMS/email sending, multi-campus, editing after submission, mobile app packaging, production hosting |

## 2. Component view

```mermaid
flowchart LR
  subgraph Browser["Browser (untrusted client)"]
    UI["Flutter Web client<br/>no secrets, token in memory"]
  end
  subgraph API["API process :8080 (trusted)"]
    R["Router + security middleware<br/>CORS, headers, rate limit, auth, RBAC, body limit"]
    D["Domain rules<br/>validation, state machine"]
    S["Store<br/>JSON file, atomic writes"]
    J["Scheduler job<br/>expire, recover, publish"]
    P["Publisher client<br/>timeout, retry+backoff, breaker, idempotency, HMAC"]
    L["Structured logs<br/>redacted, correlation IDs"]
  end
  subgraph GW["Display Gateway :8090 (other office)"]
    G["Verifies HMAC, timestamp, nonce, schema<br/>de-duplicates by Idempotency-Key"]
  end
  UI -- "HTTPS (TLS at proxy in deployment)<br/>Bearer token" --> R
  R --> D --> S
  J --> S
  J --> P
  P -- "signed, minimized payload" --> G
  R --> L
  J --> L
  P --> L
```

Trust boundaries:
1. **Browser to API.** Everything from the browser is untrusted. The server re-validates every
   field, checks the token, role and object ownership on every request, and never sends ciphertext
   or contact data to organizers.
2. **API to Gateway.** The gateway belongs to another office. Requests carry only the fields it
   needs (no contact details) and are signed with HMAC-SHA256 over the timestamp, nonce and body.
   The gateway refuses unsigned, stale, replayed, altered or over-sharing requests.
3. **API to disk.** Contact details are encrypted at rest with AES-256-GCM, with the record ID
   as associated data. Secrets live only in `backend/.env`, which is git-ignored.

## 3. State machines

**Slot** (shown in the UI as Available / Reserved / Approved):

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE : job creates slots 14 days ahead
  AVAILABLE --> RESERVED : organizer submits announcement
  RESERVED --> APPROVED : approver approves
  RESERVED --> AVAILABLE : rejected / cancelled / review cut-off expired
  APPROVED --> AVAILABLE : cancelled before publication
```

**Announcement:**

```mermaid
stateDiagram-v2
  [*] --> PENDING_REVIEW
  PENDING_REVIEW --> APPROVED : approve (note required if sensitive)
  PENDING_REVIEW --> REJECTED : reject (reason required)
  PENDING_REVIEW --> CANCELLED : organizer/admin cancels
  PENDING_REVIEW --> EXPIRED : not reviewed before cut-off (job)
  APPROVED --> PUBLISHING : job claims with lease
  PUBLISHING --> PUBLISHED : gateway 2xx (incl. duplicate)
  PUBLISHING --> APPROVED : circuit open (deferred) / lease expired (crash recovery)
  PUBLISHING --> NEEDS_ACTION : permanent 4xx or retries exhausted
  APPROVED --> NEEDS_ACTION : slot passed before publication
  NEEDS_ACTION --> APPROVED : admin manual retry
  NEEDS_ACTION --> CANCELLED : admin cancels
  APPROVED --> CANCELLED
```

## 4. Publish sequence (with failure paths)

```mermaid
sequenceDiagram
  autonumber
  participant J as Scheduler job
  participant S as Store
  participant P as Publisher
  participant G as Display Gateway
  J->>S: claim APPROVED item -> PUBLISHING (lease 5 min)
  J->>P: publish(item)
  loop attempt 1..RETRY_MAX_ATTEMPTS (3)
    P->>P: breaker open? -> stop, defer item
    P->>G: POST /v1/announcements (HMAC, nonce, Idempotency-Key, timeout 2 s)
    alt 2xx
      G-->>P: 201 {ref} or 200 {ref, duplicate:true}
      P-->>J: ok
    else 4xx (permanent)
      G-->>P: 422 CONTENT_REJECTED
      P-->>J: PERMANENT (no retry)
    else 5xx / timeout / network (transient)
      P->>P: breaker.failure(); wait base*2^(n-1) with jitter
    end
  end
  J->>S: PUBLISHED | NEEDS_ACTION (+admin notified) | APPROVED (deferred)
  J->>S: audit entry + organizer notification + job run record
```

## 5. Configuration and environments

| Environment | `APP_ENV` | Lab controls (failure injection, reset, tamper) | CORS localhost | Data |
|-------------|-----------|---------------------------------------------------|----------------|------|
| Local lab | development | enabled | allowed | fictional seed |
| Automated tests | test | enabled | allowed | in-memory, per test run |
| Controlled non-production deployment | staging | enabled for the demo only | off | fictional seed |
| Production (not in scope) | production | **refused by code** | **must be off** (config check) | n/a |

All settings come from environment variables (see `backend/.env.example`). The server refuses to
start when a secret is missing, too short, or still a placeholder.

## 6. Technology summary

| Concern | Choice | Notes |
|---------|--------|-------|
| Client | Flutter Web (Material 3) | `http` is the only package. Responsive rail/bottom navigation. |
| API | Node.js 18+ built-ins only | No third-party runtime dependencies, so there is no supply-chain surface. See ADR-001. |
| Storage | JSON document, atomic replace | Single instance only. See ADR-002. |
| Automation | In-process interval scheduler + manual trigger | See ADR-003. |
| Crypto | `node:crypto`: AES-256-GCM, scrypt, HMAC-SHA256 | No custom algorithms. See ADR-004. |
| Docs | OpenAPI 3.1.1 (`docs/openapi.yaml`), Postman collection | |
