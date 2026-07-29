#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../cdk"
npm install
export AWS_ENDPOINT_URL="${AWS_ENDPOINT_URL:-http://localhost:4566}"
export AWS_ACCESS_KEY_ID=test
export AWS_SECRET_ACCESS_KEY=test
export AWS_DEFAULT_REGION=us-east-1
export AWS_REGION=us-east-1
export CDK_DEFAULT_ACCOUNT=000000000000
export DATABASE_URL="${DATABASE_URL:-postgres://postgres:secret@localhost:5436/postgres}"
npx cdklocal bootstrap || true
npx cdklocal deploy --require-approval never --outputs-file ../cdk-outputs.json
echo "CDK deploy complete. Outputs in cdk-outputs.json"
