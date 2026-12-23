#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -f .env || { echo "Fill .env from .env.example first."; exit 1; }
if grep -q 'replace_' .env; then echo "Replace the example values in .env first."; exit 1; fi
docker compose config -q
pnpm install --frozen-lockfile
pnpm run generate
docker compose build api
docker compose up -d --no-build --wait
if grep -qx 'DEMO=true' .env; then
  export DEMO_PASSWORD
  DEMO_PASSWORD="$(node --env-file=.env -p 'process.env.DEMO_PASSWORD')"
  docker compose exec -T -e DEMO_PASSWORD api pnpm --filter api seed
fi
echo "ReceiveCheck is ready at http://localhost:3000"
