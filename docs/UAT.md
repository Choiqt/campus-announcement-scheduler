# User acceptance testing plan and record (Week 17)

## 1. Scope and participants

| Role in UAT | Represents | Account | Authorized to accept |
|-------------|-----------|---------|----------------------|
| Organizer tester | student organization officer | organizer1 / organizer2 | usability of submission |
| OSA reviewer | Office of Student Affairs staff | approver1 | **approval workflow (decision maker)** |
| IT integration owner | campus IT | admin1 | **operations and recovery (decision maker)** |
| Facilitator / recorder | project team | - | none (records only) |

Conditions: lab build `<commit hash>`, fictional data only (`Reset demo data` before the session),
desktop browser plus one phone-width browser window.

## 2. Measurable acceptance criteria

| ID | Vague statement | Measurable criterion | Decision maker | Evidence |
|----|-----------------|----------------------|----------------|----------|
| AC-1 | "Easy to submit" | A first-time organizer submits a valid announcement in **≤ 3 minutes** without help, in 4 of 5 attempts | OSA reviewer | timed observation sheet |
| AC-2 | "No double bookings" | In 100% of attempts, a second reservation of a taken slot is refused with a clear message | OSA reviewer | TC-10 + screenshot |
| AC-3 | "Reviewers stay in control" | 0 announcements reach the board without approval; sensitive ones show the approval note in the audit trail | OSA reviewer | audit trail export |
| AC-4 | "Works when the display is flaky" | With gateway mode `transient`, 100% of approved items are published by the next run, with no duplicates | IT owner | job run record, gateway stats |
| AC-5 | "Problems are visible" | With mode `permanent`, the item appears under Needs action within one job interval (≤ 30 s), and an admin notification exists | IT owner | Operations screenshot |
| AC-6 | "Usable on phones" | All organizer tasks can be completed at 390 px width with no horizontal scrolling | OSA reviewer | screenshots |
| AC-7 | "Private data is protected" | Contact details are never shown to organizers or on the board; each reviewer view is audited | IT owner | TC-19, audit entry |

## 3. Scenarios

| # | Scenario | Steps | Expected |
|---|----------|-------|----------|
| S1 | Reserve and submit | organizer1: Slots, tomorrow, Reserve on an Available slot, fill the form, Submit | Snackbar; slot shows Reserved; My announcements shows Pending review |
| S2 | Validation feedback | Submit with a 3-character title and an invalid email | Messages under the fields; nothing saved |
| S3 | Contention | organizer2 tries the same slot (open the form before S1 submits) | "Slot no longer available" dialog |
| S4 | Approve routine | approver1: Review queue, open S1, Approve | Status Approved; slot Approved; organizer notified |
| S5 | Sensitive approval | approver1 opens the seeded "Afternoon classes suspended" item, tries Approve without a note | Note required; approves with a note |
| S6 | Reject | approver1 rejects one item with a reason | Organizer sees the reason in Notifications; slot Available |
| S7 | Publish | admin1: Operations, Run publish job now | S4 item Published; visible on Board |
| S8 | Transient outage | admin1: mode transient; approve a new item; Run | Published after 3 attempts |
| S9 | Permanent failure + recovery | mode permanent; approve; Run; mode normal; Retry; Run | Needs action, then Published |
| S10 | Privacy | organizer1 opens an item: no "View contact" button. approver1 uses View contact | Contact shown to the reviewer; CONTACT_VIEWED in the audit trail |

## 4. Findings record

| Finding | Scenario | Observed | Severity (H/M/L) | Disposition (fix now / defer / reject) | Owner | Retest result |
|---------|----------|----------|------------------|----------------------------------------|-------|---------------|
| F-01 | | | | | | |
| F-02 | | | | | | |

## 5. Acceptance decision

| Criterion | Result (met / not met / conditional) | Decision maker | Signature/date |
|-----------|--------------------------------------|----------------|----------------|
| AC-1 | | | |
| AC-2 | | | |
| AC-3 | | | |
| AC-4 | | | |
| AC-5 | | | |
| AC-6 | | | |
| AC-7 | | | |

## 6. Conditional handover statement (template)

> The Campus Announcement Scheduler prototype (build `<hash>`, `<date>`) **demonstrated**:
> slot reservation without double booking; human approval with a required note for sensitive
> advisories; automated publication with bounded retry, duplicate suppression, circuit breaking
> and manual recovery; encrypted contact details with audited access; and responsive operation at
> desktop and phone widths, using fictional data on one lab host.
>
> It is handed over **for evaluation only**. **Before operational use, an authorized maintainer
> must:**
> 1. integrate university SSO and remove local accounts;
> 2. replace the JSON store with a transactional database and scheduled backups;
> 3. secure the gateway link with TLS/mTLS and managed secret rotation;
> 4. obtain an independent security review and a data privacy impact assessment (RA 10173);
> 5. agree service ownership and on-call for the Needs action queue with OSA and IT.

## 7. Architecture alternatives (Week 17 Activity 2)

Weights were agreed with the stakeholders before scoring. Scores run 1-5.

| Criterion | Weight | A: current (single Node process + JSON + polling job) | B: Node API + PostgreSQL + queue worker |
|-----------|--------|-----|-----|
| Fits lab constraints (setup, cost) | 0.25 | 5 | 2 |
| Reliability under failure | 0.20 | 3 | 5 |
| Security / auditability | 0.20 | 3 | 4 |
| Scalability | 0.10 | 2 | 5 |
| Maintainability by a student team | 0.15 | 4 | 3 |
| Time to deliver in 6 weeks | 0.10 | 5 | 2 |
| **Weighted total** | 1.00 | **3.75** | **3.45** |

**Sensitivity check.** Move 0.15 of weight from "fits lab constraints" (0.25 to 0.10) to
reliability (0.20 to 0.30) and scalability (0.10 to 0.15), and B wins: 3.90 vs 3.40. **Recommendation:** use A for the course
deliverable, and B as the target architecture for any real deployment. That recommendation is
conditional on the volume and ownership agreed with OSA.
