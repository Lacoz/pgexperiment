# with-aws-serverless

ShopOps API on **AWS managed serverless**, defined with **AWS CDK v2 (TypeScript)**.

## Local (Podman Compose)

```bash
podman compose up --build
curl http://localhost:3004/health
```

Services:
- Postgres :5436 — domain data
- LocalStack :4566 — DynamoDB / S3 / (CDK target)
- API :3004 — Fastify adapter hosting the same handler module as the Lambda router
- mock-enricher

### Optional full CDK deploy into LocalStack

```bash
./scripts/deploy-local.sh
```

Requires `aws-cdk-local` (`cdklocal`). Creates HttpApi, Lambdas, Step Functions, DynamoDB, S3, SQS.
