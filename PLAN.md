# ReceiveCheck build plan

```
apps/
  api/       Fastify REST, Prisma schema and migrations, worker, seed and measurements
  web/       Next App Router web client, browser tests
  mobile/    Expo app, SQLite outbox and secure session
packages/
  core/      exact quantities, matching rules, input and extraction schemas, tests
docs/        screenshots, measurements and evaluation
scripts/     setup and verification
```

- [x] Establish workspace, dependency lock and decisions
- [x] Build pure rules, validation and deterministic tests
- [x] Migrate database and implement role-scoped audited REST, storage, extraction and transactional approval
- [x] Seed simulated cases and verify API, concurrency, duplicates and company isolation
- [x] Implement ledger web workflows and responsive reconciliation
- [x] Implement offline Expo receiving, photos, conflict handling and retry tests
- [x] Exercise order through approval and capture desktop and phone layouts
- [x] Measure scripted extraction, matching, database plans and timings. Live provider unavailable.
- [x] Package Compose, setup, OpenAPI and README, verify checks and record gaps

Run typecheck, lint and tests after each major implementation phase.

## Verification status

- TypeScript, lint and all nine tests passed with a migrated PostgreSQL instance. Final API and browser script changes were also checked separately.
- The production web build, Android export and Chromium workflow passed. Both work queue screenshots passed the page width and comparison header checks.
- Docker Compose config and setup script syntax were checked. MinIO registry access prevented a full Compose boot. Local verification used an S3-compatible server.
- No live provider credentials or native emulator were available. See README for the remaining deployment and device checks.
