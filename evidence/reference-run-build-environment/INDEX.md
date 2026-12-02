# Evidence index - REFERENCE run (generated in the build environment, not on your machine)

- Generated: 2026-11-29T15:18:38.102Z
- Environment: Node v22.23.5 on linux 6.18.44-fc-v880 (x64)
- Build: campus-announcement-scheduler-api 1.0.0
- Data: fictional seed data, random per-run secrets, isolated temporary data file
- Command: `npm run evidence` (from backend/)

| File | What it shows |
|------|---------------|
| 01-test-results.txt | Automated test suite (TAP). # tests 47; # pass 47; # fail 0; # duration_ms 5619.473291 |
| 02-failure-injection.json | Week 13 controlled failure injection with full request/response transcript |
| 03-security-checks.json | Adverse cases: 9/9 behaved as expected |
| 07-job-runs.json | Automation execution records (counts, duration, breaker state, outcome) |
| 04-loadtest-ordinary.json | Workload model "ordinary": 66 requests, p95 10.4 ms, 5xx rate 0 |
| 05-loadtest-peak.json | Workload model "peak": 7175 requests, p95 75.1 ms, 5xx rate 0 |
| 06-secret-scan.txt | No secrets found in repository files |
| 08-sample-logs.jsonl | Structured, redacted logs (gateway/job/security/auth events) with correlation IDs |

Observed facts are in the files above. Interpretation and limitations belong in docs/ (see TEST_PLAN.md and DEPLOYMENT.md).
