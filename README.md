# ReceiveCheck

ReceiveCheck compares supplier invoices with issued purchase orders and accepted deliveries. Finance can approve, hold or dispute an invoice. Approval records a decision and consumes available units. It does not initiate a payment.

**All sample records, PDFs, measurements and screenshots use simulated data.**

## Start locally

Use Node 24, pnpm 10.34.10, Bash, Docker and Docker Compose v2 with the `--wait` option. The lockfile pins dependencies, including Expo 58, React Native 0.88, React 19.3, Next 16, Fastify 5 and Prisma 7. The web and API ports are 3000 and 4000.

1. Copy `.env.example` to `.env`. Use independent random hex values for the password and keys. Run `openssl rand -hex 32` once per value. Put the same database password in POSTGRES_PASSWORD and DATABASE_URL. Set a local DEMO_PASSWORD of at least 12 characters. Keep the Compose hostnames db and storage. Leave LLM_KEY blank for manual entry.
2. Run `pnpm run setup`. It checks Compose, installs locked dependencies, generates Prisma Client, builds the service image, starts PostgreSQL, MinIO, Fastify, worker and Next, deploys the migrations and seeds the demo once.
3. Open [ReceiveCheck](http://localhost:3000). Use company ID `demo` and your local DEMO_PASSWORD.

| Email | Access |
| --- | --- |
| finance@demo.local | Work queue, documents, confirmation, decisions and reports |
| purchaser@demo.local | New orders, revisions, issuing and closing |
| receiver@demo.local | Expo receiving, assigned and unassigned orders, no prices |
| admin@demo.local | Users, access, suppliers, items, settings and audit history |

Demo seeding requires DEMO=true and refuses NODE_ENV=production. Seed records use a single development password. Never expose the local services publicly. Stop with `docker compose down` to preserve the named volumes.

## Connect a phone

Use a compatible Expo Go build for SDK 58 or an SDK 58 development build with camera, SQLite, SecureStore and file system modules. Put the phone and workstation on the same trusted network. Substitute the workstation LAN address and allow TCP 4000 and 8090 from the phone. Run the following in the repository root.

```sh
EXPO_PUBLIC_API_URL=http://192.168.1.20:4000 pnpm run mobile
```

Scan Metro's QR code. The API address must point to the computer, since localhost on the phone means the phone. HTTP is limited to local development. Use a trusted HTTPS endpoint if cleartext is blocked and for all release builds. Only the API URL goes in Expo's public environment.

Sign in online once. Refresh the order list, go offline, enter each quantity and photograph any damage. Review and submit. Check Sync after reconnecting. Each submission keeps a UUID through retries. A cancelled, changed or completed order leaves the record in conflict for review. Check the latest order and reconcile with the purchaser before recording a replacement. Logging out warns about unsent data. Sign in again with the same account and API address to recover it.

## Architecture

```mermaid
flowchart LR
  Web[Next App Router] -->|cookie and CSRF via /api| API[Fastify REST]
  Phone[Expo with SecureStore] -->|rotating bearer token| API
  Phone <--> Local[SQLite and local photos]
  API --> Rules[Zod and deterministic core]
  API -->|Prisma and row locks| DB[(PostgreSQL)]
  API --> Files[Private S3 or MinIO]
  Worker -->|lease extraction runs| DB
  Worker -->|read invoices| Files
  Worker -->|document only| Provider[Responses API]
  Worker -->|validate output| Rules
```

- [Core](packages/core/index.ts) contains the shared schemas and arithmetic. [Workflow](apps/api/workflow.ts) rechecks the invoice with transaction-scoped advisory locks on the invoice, supplier and order. The worker claims jobs with FOR UPDATE SKIP LOCKED and a two-minute lease. Failed jobs allow retry or manual entry.
- [OpenAPI](docs/openapi.json) is also served at [the API](http://localhost:4000/openapi.json). Lists accept page and size up to 200. Business writes require an Idempotency-Key. Reusing it with different input fails. The error object contains code, message and requestId.
- The login body selects a company. All subsequent company scope comes from the session. Web sessions use an HTTP-only SameSite cookie with a separate CSRF header. Mobile sessions rotate on restoration. The app stores only token hashes on the server, uses Argon2id for passwords, rate-limits requests and omits request bodies from logs. PostgreSQL enforces company-scoped references.
- Invoice and photo uploads travel as base64. The server decodes and checks content, limits each file to 8 MiB, each image to 24 megapixels and PDFs to 12 pages. An authenticated gateway signs private file URLs for five minutes. Reload to renew. The worker alone receives the provider key. Document text is untrusted. No model result enters matching before a person confirms it.
- The SQL [supplier report](apps/api/report.ts) measures the share of orders with receipts that are short on any item, counts invoices whose latest match reports a price difference and sums disputed invoice totals. Corrected deliveries replace the originals for these calculations.

## Reconciliation

Use integer paise for INR and decimal strings with up to three decimal places for quantities. Tax rates are basis points. For example, 4800 means ₹48 per unit and 500 means 5%. Each supplier code maps to an item, unit and base units per supplier pack. Quantities use bigint thousandths. Reject pack conversions that need more precision.

1. Sum received less damaged for all active deliveries of each billed item. Keep the gross and damaged quantities for review.
2. Compute payable units as `max(0, min(ordered, accepted) − previously approved)`. Compare billed base units with payable. Compare price per pack with order price times pack size.
3. Multiply quantity by unit price. Round the line net half up to the nearest paise. Apply the PO tax rate to that rounded net and round tax half up. Sum the rounded line amounts. Compare the result with the document's net amounts, taxes and grand total.
4. Identify shortages, damage, excess receipts, excess claims, price differences, unknown items, wrong units, calculation differences, tax differences and missing receipts. A supplier's normalized invoice number is unique. Same supplier, total and date warns of a probable duplicate. Each result records the tolerances applied. See [decisions](DECISIONS.md) for risk and version rules.
5. Approval repeats the calculation under lock. Recording any delivery on the order disqualifies that user from approval, even after a role change. Excess quantity, unknown items and unit mismatches must be resolved. Other exceptions require a written reason. Tolerances never authorize a double claim.

## Three-minute demo

| Time | Action |
| --- | --- |
| 0:00–0:45 | Sign in as Finance. Expand INV-4821. Compare 100 kg of tomatoes ordered, 80 kg accepted and 100 kg billed. The 20 kg overclaim at ₹48 plus 5% tax puts ₹1,008 at risk. |
| 0:45–1:20 | Open View match. Check the document, tolerance and payable columns. Approval is blocked. Enter a reason and dispute the invoice. |
| 1:20–2:00 | Open Needs review. Choose Golden Grain Traders, compare the PDF with the extracted fields, confirm and match. Inspect the computed net and tax before approving. |
| 2:00–2:30 | Open Supplier performance. Find the disputed amount for Green Valley Farms. |
| 2:30–3:00 | On a connected phone, use the Receiver login, open a partial order, enter quantities, review and check Sync. Recheck the invoice from Finance after a new receipt. |

## Screenshots

[Desktop at 1440 px](docs/web-1440.png) · [Phone web layout at 390 px](docs/web-390.png)

![Simulated desktop work queue](docs/web-1440.png)

## Verification and measurements

Use a disposable development database. The host needs DATABASE_URL pointing at a migrated PostgreSQL instance to include the integration test. Compose's db hostname resolves inside the Compose network. With the stack running, run `docker compose exec -T api pnpm test` for database tests inside the network. On the host, `pnpm check` runs TypeScript, ESLint and node:test. Without DATABASE_URL the database test is skipped. Use `pnpm --filter web build` for production compilation and `pnpm --filter mobile exec expo export --platform android` for the Android bundle.

For the browser test, leave the model key unset, install Chromium with `pnpm exec playwright install chromium` if needed, and run `node --env-file=.env --import tsx scripts/browser.ts`. It uses the running web service, creates a simulated order, records a delivery via API, uploads a PDF, confirms it manually and verifies approval in invoice history. Screenshots are written to docs. The check expects the original INV-4821 to remain open.

| Measurement | Result in this Cloud workspace |
| --- | --- |
| Deterministic matching on 40 simulated documents | 52 of 52 planted invoice-level exception labels caught, 0 misses, 0 false alarms |
| Scripted provider test on 40 PDFs | 4 deliberately omitted number fields corrected against truth, 4 deliberately invalid outputs rejected |
| Live provider | 40 skipped because no key was configured. Field accuracy, failures and correction counts are unknown. |
| PostgreSQL lookup before indexing | 204.15 ms median, 735.51 ms p95, sequential scan |
| Same query after indexing (org_id, invoice_id) | 2.74 ms median, 14.65 ms p95, index scan |

Run `pnpm --filter api evaluate` to regenerate the [PDF corpus](docs/corpus), [ground truth](docs/ground-truth.json) and [matching results](docs/results.json). With LLM_KEY, LLM_MODEL and LLM_URL exported, it also submits all 40 simulated PDFs to the configured provider and counts differences from expected fields. This may incur charges. The scripted test exercises validation and corrections only. Matching uses the correct transcription independently.

Run `pnpm --filter api bench` with DATABASE_URL exported to reproduce the [query plans](docs/benchmark.json). The benchmark creates 100,000 simulated lines in a temporary copy, looks up ten rows 31 times before and after adding the index, and rolls back. Times include local PostgreSQL client round trips on a shared Cloud CPU. They do not measure REST latency or predict production throughput.

## Deployment and limits

1. Build the Docker image with the locked dependencies. Supply private Postgres and S3-compatible services. Adjust API_INTERNAL at web build time for a different internal API origin. Use separate service identities and managed secrets. Restrict bucket access, enable encryption and backups, and test restores.
2. Disable demo seeding, use a fresh database, enable COOKIE_SECURE and terminate TLS before web and API traffic. Run `pnpm --filter api exec prisma migrate deploy` once before deploying the API and worker. Configure ingress limits for the base64 body and prevent direct public access to the local Compose ports.
3. Provision the first organization and its administrator through a trusted database provisioning process with an Argon2id password hash. Subsequent users can be created in Users. Configure the worker's approved Responses-compatible endpoint and key only after checking data processing terms.
4. Verify sign-in, signed documents, tenant isolation and an approval race on staging. Monitor queue leases, failed extraction runs, object retention and database performance. Keep audit history and original documents with their corrections.

This build supports one purchase order per invoice, one line per item, one role per user and INR. Revisions cannot change approved invoices. Delivery corrections use the API. The Expo app keeps offline data in its private app directory and retries while active. There is no background sync guarantee, push notification, bank integration or production identity provisioning service. The web client gathers paginated lists for local filtering, which needs load testing for large companies.

PostgreSQL 19 and a local S3-compatible test server were used for the running checks. The MinIO registries denied image access here. Compose configuration was validated, but the full fresh-clone Docker startup, PostgreSQL 17 container integration and MinIO were not exercised together. Android bundling was checked without an emulator. Native camera, device storage, physical offline use, iOS, live AI and a full assistive-technology review remain unverified.
