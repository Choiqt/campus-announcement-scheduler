# Campus Announcement Scheduler

**PFEBSIT 002 - Integrative Programming and Technologies 2, Weeks 13-18**
University of La Salette, College of Information Technology

| Project | Slot statuses | Assigned student |
|---------|---------------|------------------|
| Campus Announcement Scheduler | Available / Reserved / Approved | _your name here_ |

Student organizations reserve broadcast slots on campus channels: the LED board, the website
banner, the PA system and the email bulletin. They do this by submitting an announcement. The
Office of Student Affairs approves or rejects each one. A scheduled automation job then publishes
approved announcements to the Campus Display Gateway. It retries transient failures within a
fixed limit, de-duplicates retried requests, opens a circuit breaker when the gateway keeps
failing, and routes permanent failures to a human.

- **Client:** Flutter Web (required by the module)
- **API:** Node.js using only built-in modules (no npm installs needed)
- **External service:** a mock Campus Display Gateway on its own port, with signed requests and
  failure injection
- **Data:** fictional only

> A working prototype for evaluation. **Not production ready**; see [Limitations](#limitations).

---

## Quick start (presentation mode)

**Requirements:** Node.js 18 or newer, Flutter 3.22+ (stable) with web enabled, and Chrome or Edge.

```bat
:: Windows - double-click or run from the project folder
start-demo.bat
```
```bash
# macOS / Linux
chmod +x start-demo.sh && ./start-demo.sh
```

The script:
1. creates `backend/.env` with fresh random secrets and prints the **demo password**;
2. builds the Flutter Web client (`frontend/build/web`) if it isn't built yet;
3. starts the API, the web client and the mock gateway. Open **http://127.0.0.1:8080**.

**Demo accounts (fictional):**

| Username | Role | Can |
|----------|------|-----|
| `organizer1`, `organizer2` | Organizer | browse slots, reserve by submitting, cancel own items |
| `approver1` | Approver (OSA) | review queue, approve (note required if sensitive), reject, view encrypted contact |
| `admin1` | Admin (IT) | Operations: run job, failure injection, Needs action recovery, metrics, logs, reset demo |

All four accounts use the password printed by setup (also in `backend/.env` as `DEMO_PASSWORD`).

## Manual setup (development)

```bash
# 1) API
cd backend
npm run setup          # once: generates .env with random secrets
npm start              # http://127.0.0.1:8080  (gateway on :8090)

# 2) Flutter Web client with hot reload (second terminal)
cd frontend
flutter create . --platforms=web --project-name campus_announcement_scheduler   # once
flutter pub get
flutter run -d chrome --web-port 5000 --dart-define=API_BASE_URL=http://127.0.0.1:8080

# or build once and let the API serve it on :8080
flutter build web --release
```

## Commands

| Where | Command | What it does |
|-------|---------|--------------|
| backend | `npm run setup` | create `.env` with random secrets (`-- --force` regenerates and re-seeds) |
| backend | `npm start` | API + mock gateway + scheduler |
| backend | `npm test` | 47 automated tests: functional, adverse, security, automation |
| backend | `npm run evidence` | full evidence pack in `evidence/run-<timestamp>/` |
| backend | `npm run loadtest` / `loadtest:peak` | workload models against the running server |
| backend | `npm run secret-scan` | check the repository for committed secrets |
| backend | `npm run seed` | reset `data/db.json` to fictional seed data (server stopped) |
| frontend | `flutter test` | validator and widget tests |
| postman | import the collection | 57 scripted checks (set `demoPassword` first) |

## Project structure

```
backend/
  src/server.js            entry point: API, gateway, scheduler
  src/app.js               routes, auth, RBAC, CORS, headers, rate limits, errors, static hosting
  src/config.js            env loading + fail-fast validation of secrets
  src/services/            announcements (domain rules), slots, scheduler (job), publisher (retry/breaker)
  src/gateway/             mock Campus Display Gateway (HMAC, replay, idempotency, failure modes)
  src/security/            AES-256-GCM, scrypt, HMAC tokens, rate limiting
  test/                    node:test suites (TC-xx IDs match docs/TEST_PLAN.md)
  scripts/                 setup, seed, evidence, load test, secret scan, Postman generator
frontend/
  lib/                     Flutter Web app (screens, API client, validators, widgets)
  test/                    flutter tests
docs/                      architecture, decisions, OpenAPI, security, test plan, deployment, UAT, demo script
postman/                   Postman collection
evidence/                  generated evidence packs (+ INDEX.md per run)
```

## How this maps to the module

| Week | Module requirement | Where it is |
|------|--------------------|-------------|
| 13 Automation | trigger, retry limits, recovery, idempotency, logging, protected config; success, transient-recovered and permanent-to-human runs | `services/scheduler.js`, `services/publisher.js`, Operations screen, TC-30 to TC-41, `evidence/*/02-failure-injection.json`, ADR-003/005 |
| 14 Secure exchange | minimized record, authenticated encryption, keys outside code, reject altered/replayed messages | `security/crypto.js`, `gateway/mockGateway.js`, TC-20, TC-50 to TC-58, `docs/SECURITY.md`, ADR-004 |
| 15 Testing and hardening | normal, invalid, unauthorized, forbidden, not-found, duplicate, timeout and dependency-failure tests; hardening with regression | `test/`, `postman/`, `docs/TEST_PLAN.md`, `docs/SECURITY.md` (hardening table) |
| 16 Performance and deployment | workload models, measurements, health/readiness, monitoring, failure simulation, rollback | `/health`, `/ready`, `/api/admin/metrics`, `scripts/loadtest.js`, `docs/DEPLOYMENT.md` |
| 17 UAT and documentation | UAT scenarios and criteria, OpenAPI, architecture comparison, handover | `docs/UAT.md`, `docs/openapi.yaml`, `docs/ARCHITECTURE.md` |
| 18 Defense | end-to-end demo, access control, recovery path, viva prep | `docs/DEMO_SCRIPT.md` |
| Flutter Web requirements | responsive layout; validation; loading, empty, auth, authz, network and server-error states; no secrets in client; keyboard and labels | `frontend/lib/`, `widgets/state_views.dart`, `widgets/status_chip.dart` |

## Configuration

Everything is set through environment variables; see `backend/.env.example` (no real values).
The server **refuses to start** if a secret is missing, a placeholder, or too short. Key settings:
`JOB_INTERVAL_SECONDS`, `RETRY_MAX_ATTEMPTS`, `GATEWAY_TIMEOUT_MS`, `BREAKER_*`, `MIN_LEAD_HOURS`,
`PUBLISH_WINDOW_HOURS`, `CORS_ORIGINS`, `APP_ENV`.

## Limitations

- Local demo accounts instead of university SSO. The token lives in memory, so a page reload signs you out.
- A single-instance JSON store. It is not safe for more than one API process, and it has no automated backups.
- The gateway is a lab mock. One shared HMAC secret with manual rotation; no mTLS.
- Rate limits, lockouts and token revocation are per process and reset on restart.
- No Content-Security-Policy on the static Flutter files (the API responses do have one).
- No email/SMS delivery: notifications are in-app only.
- Load figures come from one machine and are not representative of production.

Full residual-risk list: `docs/SECURITY.md`. Next improvement: move the store to SQLite with a unique slot index.

## Academic integrity and AI use

This project scaffold was prepared with AI assistance. Following the module's AI disclaimer and
institutional policy, **acknowledge this in your submission**. You must also be able to explain
and modify every part you submit. Before submitting:
- run `npm run evidence` on **your own machine** and use those results;
- record your own UAT and manual test results;
- fill in the contribution table in `docs/DEMO_SCRIPT.md`.
