#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { ShopOpsStack } from "../lib/shopops-stack";

const app = new cdk.App();
new ShopOpsStack(app, "ShopOpsServerless", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT ?? "000000000000",
    region: process.env.AWS_REGION ?? "us-east-1",
  },
});
