import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import * as integrations from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as tasks from "aws-cdk-lib/aws-stepfunctions-tasks";
import * as path from "node:path";

export class ShopOpsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const jobs = new dynamodb.Table(this, "Jobs", {
      tableName: "shopops-jobs",
      partitionKey: { name: "id", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const artifacts = new s3.Bucket(this, "Artifacts", {
      bucketName: undefined,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const workQueue = new sqs.Queue(this, "WorkQueue", {
      visibilityTimeout: cdk.Duration.seconds(60),
    });

    const router = new NodejsFunction(this, "ApiRouter", {
      entry: path.join(__dirname, "../../src/handlers/lambda.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(60),
      memorySize: 512,
      environment: {
        JOBS_TABLE: jobs.tableName,
        ARTIFACTS_BUCKET: artifacts.bucketName,
        WORK_QUEUE_URL: workQueue.queueUrl,
        DATABASE_URL:
          process.env.DATABASE_URL ??
          "postgres://postgres:secret@postgres:5432/postgres",
        ENRICHER_URL:
          process.env.ENRICHER_URL ?? "http://mock-enricher:8080/enrich",
        VARIANT: "with-aws-serverless",
        AWS_ENDPOINT_URL: process.env.AWS_ENDPOINT_URL ?? "",
      },
      bundling: {
        minify: false,
        externalModules: ["pg-native"],
        nodeModules: ["postgres", "zod"],
      },
    });

    jobs.grantReadWriteData(router);
    artifacts.grantReadWrite(router);
    workQueue.grantSendMessages(router);
    workQueue.grantConsumeMessages(router);

    const refreshTask = new tasks.LambdaInvoke(this, "RefreshMetricsTask", {
      lambdaFunction: router,
      payload: sfn.TaskInput.fromObject({
        action: "parallel-aggregation",
        "jobId.$": "$.jobId",
      }),
      outputPath: "$.Payload",
    });

    const parallelAgg = new sfn.StateMachine(this, "ParallelAggregationSM", {
      stateMachineName: "shopops-parallel-aggregation",
      definitionBody: sfn.DefinitionBody.fromChainable(refreshTask),
      stateMachineType: sfn.StateMachineType.EXPRESS,
    });

    const waitApproval = new sfn.CustomState(this, "WaitApprovalToken", {
      stateJson: {
        Type: "Task",
        Resource: "arn:aws:states:::lambda:invoke.waitForTaskToken",
        Parameters: {
          FunctionName: router.functionName,
          Payload: {
            action: "human-approval-wait",
            "jobId.$": "$.jobId",
            "taskToken.$": "$$.Task.Token",
          },
        },
        End: true,
      },
    });

    const approvalSm = new sfn.StateMachine(this, "HumanApprovalSM", {
      stateMachineName: "shopops-human-approval",
      definitionBody: sfn.DefinitionBody.fromChainable(waitApproval),
      stateMachineType: sfn.StateMachineType.STANDARD,
      timeout: cdk.Duration.hours(1),
    });

    parallelAgg.grantStartExecution(router);
    approvalSm.grantStartExecution(router);
    router.addEnvironment("PARALLEL_SM_ARN", parallelAgg.stateMachineArn);
    router.addEnvironment("APPROVAL_SM_ARN", approvalSm.stateMachineArn);

    const httpApi = new apigwv2.HttpApi(this, "ShopOpsHttpApi", {
      apiName: "shopops-api",
    });
    httpApi.addRoutes({
      path: "/{proxy+}",
      methods: [apigwv2.HttpMethod.ANY],
      integration: new integrations.HttpLambdaIntegration("RouterIntegration", router),
    });
    httpApi.addRoutes({
      path: "/",
      methods: [apigwv2.HttpMethod.ANY],
      integration: new integrations.HttpLambdaIntegration("RootIntegration", router),
    });

    new cdk.CfnOutput(this, "ApiUrl", { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, "JobsTable", { value: jobs.tableName });
    new cdk.CfnOutput(this, "ArtifactsBucket", { value: artifacts.bucketName });
    new cdk.CfnOutput(this, "ParallelSmArn", { value: parallelAgg.stateMachineArn });
    new cdk.CfnOutput(this, "ApprovalSmArn", { value: approvalSm.stateMachineArn });
  }
}
