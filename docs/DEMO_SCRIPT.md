# Final demonstration script and defense preparation (Week 18)

Total time is about 12 minutes. Open three browser windows (or profiles) side by side:
**Organizer** (organizer1), **Approver** (approver1), **Admin** (admin1). Have a terminal tailing
the logs.

## Before the panel arrives (5 minutes)

1. `start-demo.bat` (Windows) or `./start-demo.sh`. Note the printed demo password.
2. Admin, then Operations, then **Reset demo data**. Sign in again in all three windows.
3. Open `evidence/run-<latest>/INDEX.md` in a tab. This is the **backup evidence path** if anything
   fails live.
4. Terminal: `tail -f backend/logs/app.log` (PowerShell: `Get-Content backend\logs\app.log -Wait`).

## Demo flow

| Min | Show | Say (key point) |
|-----|------|-----------------|
| 0-1 | Architecture diagram (`docs/ARCHITECTURE.md`) | Bounded workflow, the two trust boundaries, human approval kept |
| 1-3 | **Organizer:** Slots, tomorrow. Point at the Available / Reserved / Approved chips. Reserve. Submit with a bad email first (validation), then fix and submit | Client validation for speed; server is authoritative. Idempotency key stops double submits |
| 3-4 | **Organizer 2** (second tab) tries the same slot | 409 SLOT_UNAVAILABLE: atomic reservation, no double booking |
| 4-5 | **Organizer:** open your item and note there is no Approve button. Then run Postman "Organizer tries to approve" | The UI hides it and the server enforces it: 403 |
| 5-6 | **Approver:** Review queue. Open the seeded *sensitive* item and try Approve without a note. Then approve S1 | Human-in-the-loop for exceptional cases |
| 6-7 | **Approver:** View contact, then the audit trail shows CONTACT_VIEWED | Encrypted at rest, minimal access, audited |
| 7-8 | **Admin:** Operations, Run publish job now. Then Board | Normal publication, 1 attempt |
| 8-10 | **Prepared failure:** mode **transient**, approve another item, Run: published after 3 attempts. Mode **permanent**, approve, Run: Needs action plus admin notification. Mode **normal**, Retry, Run: published | Transient vs permanent classification, bounded retry, recovery path |
| 10-11 | Logs terminal: follow one correlation ID from `http.request` through `gateway.retry_scheduled` to `job.finished` | Observability without secrets (show `[REDACTED]`) |
| 11-12 | `evidence/run-*/INDEX.md`: test count, security checks 9/9, load test p95 | Claims backed by reproducible evidence; state the limitations |

Optional (if asked about integrity): Admin, open any item, Lab tools, Tamper. Then Approver, View
contact shows "failed the integrity check", and nothing is revealed.

## If something breaks live

| Problem | Fallback |
|---------|----------|
| Flutter build missing | run `flutter build web --release`, or present the Postman collection run plus evidence files |
| Port in use | change `PORT` in `backend/.env` |
| Network/projector issues | walk through `evidence/run-*/02-failure-injection.json` (full request/response transcript) |

## Likely panel questions (prepare your own answers from your own work)

**Design and trade-offs**
1. Why a polling job instead of publishing on approval? (ADR-003: decoupling from gateway availability; cost is up to 30 s latency.)
2. Why a JSON file and not a database? What breaks first if you run two instances? (ADR-002: the reservation check is no longer atomic across processes.)
3. Why Node built-ins instead of Express? (ADR-001: no dependency surface vs. maintaining our own router.)

**Reliability**
4. How do you know an item is never published twice? (Idempotency-Key `id:vVersion` plus gateway de-duplication, TC-35; the lease plus single-flight guard, TC-38/39.)
5. Which errors are retried and which are not? Why is 429 retried but 422 not? (ADR-005.)
6. What happens if the server crashes mid-publish? (The PUBLISHING lease expires, the item goes back to APPROVED, and the retry is de-duplicated.)
7. What does the circuit breaker protect, and what are HALF_OPEN semantics here?

**Security**
8. Why is the contact ID bound as AAD? What attack does it stop? (Copying ciphertext from one record to another.)
9. Why return 404 instead of 403 for another organizer's record? (No ID enumeration.)
10. Where are the secrets and how would you rotate `DATA_ENCRYPTION_KEY`? (The `v1` envelope; a re-encryption script is a known gap.)
11. Why is the token not in localStorage? What is the trade-off? (XSS exposure vs. losing the session on reload.)
12. What stops an organizer from approving their own announcement by calling the API directly?

**Evidence and limits**
13. What does the peak load test prove and *not* prove?
14. Name three residual risks and who should own them (SECURITY.md).
15. What did **you** personally build? Point to the file and the test. (Each member: prepare one code path to explain live.)

## Individual contribution record (fill in)

| Member | Owned components (files) | Tests written/run | Decision record authored | Evidence files |
|--------|--------------------------|-------------------|--------------------------|----------------|
| | | | | |
