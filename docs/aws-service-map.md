# AWS service map

| Feature | Primary AWS services (CDK) |
|---------|----------------------------|
| parallel-aggregation | Step Functions Express + Lambda |
| etl-pipeline | Step Functions + Lambda |
| order-processing | Lambda + DynamoDB job record + Postgres domain |
| scheduled-archive | EventBridge Scheduler → SFN/Lambda (Rules fallback on LocalStack) |
| human-approval | SFN Standard `waitForTaskToken` + API callback |
| conditional-branching | SFN Choice (local adapter: Lambda branch) |
| race-timeout | SFN Parallel + TimeoutSeconds |
| queue-drain-loop | SQS + Lambda |
| multi-step-validation | SFN Standard |
| crash-recovery | SFN Standard resume |
| nested-parallel-sequence | Nested Parallel |
| inventory-reservation | Lambda + Postgres advisory lock (DDB lock demo optional) |
| refund-compensation | SFN Catch/Retry |
| nightly-report-cron | Scheduler + S3 artifact |
| webhook-callback | waitForTaskToken |
| app-native-pdf | Lambda + S3 PutObject |
| http-enrichment | Lambda HTTP to mock-enricher |
| bulk-per-row | SFN Map / SQS fan-out |
| dual-write-trap | StartExecution ordering vs Postgres write |
| sync-low-latency | API Gateway + Lambda (cold start contrast) |

IaC: [with-aws-serverless/cdk](../with-aws-serverless/cdk) — `ShopOpsStack` with HttpApi, NodejsFunction router, DynamoDB, S3, SQS, state machines.

Local DX: Fastify on :3004 imports the same `handleRequest` module as the Lambda entrypoint.
