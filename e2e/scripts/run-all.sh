#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/e2e"
npm install

echo "Waiting for variant health endpoints..."
for url in \
  "${BASE_URL_PG_DURABLE:-http://localhost:3001}" \
  "${BASE_URL_WITHOUT:-http://localhost:3002}" \
  "${BASE_URL_VALKEY:-http://localhost:3003}" \
  "${BASE_URL_AWS:-http://localhost:3004}" \
  "${BASE_URL_PG_DURABLE_ELIXIR:-http://localhost:3005}" \
  "${BASE_URL_WITHOUT_ELIXIR:-http://localhost:3006}"
do
  echo -n "  $url ... "
  for i in $(seq 1 60); do
    if curl -sf "$url/health" >/dev/null 2>&1; then
      echo "ok"
      break
    fi
    if [[ $i -eq 60 ]]; then echo "SKIP (down)"; fi
    sleep 2
  done
done

export VARIANTS="${VARIANTS:-pg-durable,without,valkey,aws}"
npm run test:e2e
