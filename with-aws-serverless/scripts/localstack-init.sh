#!/bin/sh
set -e
echo "Creating DynamoDB table and S3 bucket in LocalStack..."
awslocal dynamodb create-table \
  --table-name shopops-jobs \
  --attribute-definitions AttributeName=id,AttributeType=S \
  --key-schema AttributeName=id,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST \
  || true
awslocal s3 mb s3://shopops-artifacts || true
echo "LocalStack init done. For full CDK deploy run: ./scripts/deploy-local.sh"
