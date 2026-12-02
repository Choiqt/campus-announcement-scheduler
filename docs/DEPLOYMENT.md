# Deployment, performance and recovery (Week 16)

## 1. Controlled non-production deployment

Target: one lab PC or VM, fictional data, reachable only on the lab network.

```bash
# on the target machine (Node 18+, Flutter only needed where you build)
git clone <your-repo> cas && cd cas
cd frontend && flutter pub get && flutter build web --release && cd ..
cd backend
npm run setup                     # generates .env with random secrets
# edit .env:  APP_ENV=staging  HOST=0.0.0.0  CORS_ALLOW_LOCALHOST=false
npm start
```

Release checklist:

| # | Check | How |
|---|-------|-----|
| 1 | Tests green on the exact commit | `npm test` and `flutter test`; record the commit hash |
| 2 | No secrets in the repository | `npm run secret-scan` |
| 3 | `.env` created on the target, not copied from a laptop | `npm run setup` on the target |
| 4 | Health and readiness | `curl http://<host>:8080/health` and `/ready` |
| 5 | Smoke test | Postman folders 0-2 against `http://<host>:8080` |
| 6 | Backup taken before upgrade | copy `backend/data/db.json` to `backups/db-<date>.json` |

TLS: put the API behind a reverse proxy that terminates HTTPS (for example Caddy or nginx), or set
`TLS_CERT_FILE` and `TLS_KEY_FILE`. Do not expose port 8090 (gateway) outside the host.

## 2. Workload models

| Model | Virtual users | Think time | Mix | Represents | What it can prove | What it cannot prove |
|-------|---------------|-----------|-----|------------|-------------------|----------------------|
| `ordinary` | 5 | 2 s | browse slots, list, notifications; 5% submit+cancel | a normal office day | typical latency is low and there are no errors at normal load | behaviour at a deadline rush; other hardware |
| `peak` | 40 | 50 ms | same reads; 25% submit+cancel, competing for slots | deadline rush before a big event | the server stays correct under contention (409s, never double-booking or 5xx); where latency starts to rise | real network conditions, many client IPs, long-running stability, multi-instance behaviour |

Run against a live server: `npm run loadtest` / `npm run loadtest:peak` (results go to
`evidence/`). From a single machine the per-IP rate limit (`RATE_LIMIT_GENERAL_PER_MINUTE=600`)
will produce 429s at peak. That is the protection working. To measure raw capacity use
`npm run evidence`, which starts an isolated instance with raised limits.

**Reference observation** (build environment, Node 22, Linux, 8-second runs, `evidence/reference-run-build-environment/`; re-measure on your
own machine and report your numbers, not these):

| Model | Requests | Throughput | p50 | p95 | p99 | 5xx |
|-------|----------|-----------|-----|-----|-----|-----|
| ordinary | 66 | 8.3 req/s | 3.0 ms | 10.4 ms | 53 ms | 0 |
| peak | 7,175 | 897 req/s | 23 ms | 75 ms | 106 ms | 0 (18 × 409 contention, expected) |

Interpretation:
- *Observed:* no 5xx at either load.
- *Reasoned:* p95 latency rises at peak because every write rewrites the JSON file (ADR-002).
- *Recommendation:* move to SQLite before the data grows or volume rises.

## 3. Monitoring checks

| Signal | Where | Healthy | Action when unhealthy |
|--------|-------|---------|-----------------------|
| Liveness | `GET /health` | 200 | restart the process |
| Readiness | `GET /ready` | `ready` | `degraded`: check gateway / breaker; `not_ready` (503): check disk permissions |
| Circuit breaker | Operations screen, `/api/admin/metrics` | CLOSED | OPEN: the gateway is failing. Confirm with the gateway owner; items wait safely. |
| Needs action queue | Operations screen | 0 | read `lastError`, fix the cause, Retry or Cancel |
| Job runs | Operations screen, `/api/admin/jobs` | outcome OK every 30 s | PARTIAL: see counts; ERROR: see `job.failed` in `logs/app.log` |
| Latency p95 | `/api/admin/metrics` | < 200 ms | check data file size and host load |
| Logs | `backend/logs/app.log` (JSON lines) | no `request.unhandled_error` | search by `cid` (correlation ID shown to the user) |

## 4. Safe failure simulation (rehearsal)

1. In Operations, set the gateway mode to **down**. Submit and approve one announcement, then click
   **Run publish job now**.
2. Expect: breaker OPEN, item deferred or NEEDS_ACTION, `/ready` shows `degraded`, and the API
   still serves users.
3. Set the mode to **normal**. Retry any NEEDS_ACTION item and run the job again.
4. Expect: PUBLISHED, breaker CLOSED, `/ready` back to `ready`.
5. Save the job-run records and the log lines (filter `gateway.` and `job.`) as evidence.

## 5. Rollback plan

| Step | Command / action |
|------|------------------|
| 1. Stop the service | Ctrl+C (SIGINT) or stop the service manager. The server finishes in-flight requests. |
| 2. Restore the code | `git checkout <previous-release-tag>` then rebuild the web client |
| 3. Restore data if the schema changed | copy `backups/db-<date>.json` to `backend/data/db.json` |
| 4. Start and verify | `npm start`, then `/health`, `/ready`, Postman folder 0-1 |
| 5. Recover stuck items | none needed: items left in PUBLISHING are returned to APPROVED by the lease check on the next run (TC-38), and the gateway's Idempotency-Key stops a double publication |

## 6. Recovery runbook (common incidents)

| Symptom | Likely cause | Recovery |
|---------|--------------|----------|
| Server exits at start with "Invalid configuration" | missing or placeholder secret | `npm run setup` (or fix the named variable) |
| `EADDRINUSE` | port 8080/8090 busy | stop the other process or change `PORT`/`GATEWAY_PORT` |
| Users cannot sign in after `npm run setup --force` | new demo password; the old db was removed | use the newly printed password |
| Item NEEDS_ACTION: `CONTENT_REJECTED` | gateway rule (permanent) | organizer fixes content: cancel and resubmit |
| Item NEEDS_ACTION: `TIMEOUT` / `503` | gateway outage | wait for the breaker to close, then Retry |
| `DATA_INTEGRITY_ERROR` on contact | ciphertext altered or wrong `DATA_ENCRYPTION_KEY` | restore the db backup or the key; never "fix" by editing ciphertext |
| Flutter app shows "Cannot reach the server" | API down or wrong `API_BASE_URL` | start the API; rebuild with the correct `--dart-define` |

## 7. Readiness recommendation (template)

> Based on the evidence in `evidence/run-<id>/`, the bounded integration is **ready for a
> supervised UAT session with fictional data on a single lab host**. It is **not ready** for
> production use until: university SSO replaces local accounts; the JSON store is replaced with a
> transactional database plus backups; the gateway link uses mTLS/TLS with managed secrets; and an
> independent security review has been done.
