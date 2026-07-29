import { z } from "zod";
import { FEATURE_IDS } from "./features.js";

export const JobStatus = z.enum([
  "pending",
  "running",
  "completed",
  "failed",
  "cancelled",
  "waiting_signal",
]);
export type JobStatus = z.infer<typeof JobStatus>;

export const JobView = z.object({
  id: z.string(),
  feature: z.enum(FEATURE_IDS),
  status: JobStatus,
  result: z.unknown().optional(),
  error: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type JobView = z.infer<typeof JobView>;

export const StartJobResponse = z.object({
  jobId: z.string(),
  status: JobStatus,
});
export type StartJobResponse = z.infer<typeof StartJobResponse>;

export const HealthResponse = z.object({
  ok: z.literal(true),
  variant: z.string(),
});

export const FeatureListResponse = z.object({
  features: z.array(
    z.object({
      id: z.enum(FEATURE_IDS),
      title: z.string(),
      parity: z.enum(["strict", "expect-divergence", "skip"]),
    }),
  ),
});

/** Canonical result shapes used by e2e normalizer */
export const MetricsRefreshResult = z.object({
  customers: z.number(),
  orders: z.number(),
  revenue: z.number(),
});

export const EtlResult = z.object({
  staged: z.number(),
  transformed: z.number(),
  loaded: z.number(),
});

export const OrderProcessResult = z.object({
  orderId: z.string(),
  status: z.literal("fulfilled"),
});

export const ApprovalResult = z.object({
  decision: z.enum(["approved", "rejected", "waiting"]),
  approvalId: z.string(),
});

export const ConditionalResult = z.object({
  branch: z.enum(["process", "skip"]),
  pendingCount: z.number(),
});

export const RaceResult = z.object({
  winner: z.enum(["fast", "timeout"]),
});

export const DrainResult = z.object({
  processed: z.number(),
});

export const ValidationResult = z.object({
  valid: z.boolean(),
  checks: z.array(z.string()),
});

export const CrashRecoveryResult = z.object({
  checkpoint: z.literal("done"),
  stepsCompleted: z.number(),
});

export const ReportBuildResult = z.object({
  sections: z.number(),
  assembled: z.literal(true),
});

export const InventoryResult = z.object({
  sku: z.string(),
  reserved: z.number(),
  ok: z.boolean(),
});

export const RefundResult = z.object({
  refundId: z.string(),
  compensated: z.boolean(),
  finalStatus: z.enum(["refunded", "compensated", "failed"]),
});

export const ArchiveStartResult = z.object({
  started: z.literal(true),
  label: z.string(),
});

export const NightlyReportResult = z.object({
  reportReady: z.literal(true),
  orderCount: z.number(),
});

export const WebhookStartResult = z.object({
  waiting: z.literal(true),
});

export const WebhookCompleteResult = z.object({
  renderStatus: z.enum(["done", "failed"]),
});

export const PdfResult = z.object({
  invoiceId: z.string(),
  artifact: z.string(),
  engine: z.enum(["sql-stub", "node", "lambda"]),
});

export const EnrichResult = z.object({
  entityId: z.string(),
  enriched: z.boolean(),
  source: z.enum(["http", "blocked", "mock"]),
});

export const BulkResult = z.object({
  requested: z.number(),
  completed: z.number(),
});

export const DualWriteResult = z.object({
  mode: z.enum(["pg-first", "broker-first", "fail-after-pg", "single-plane"]),
  orphanRisk: z.boolean(),
  jobRecorded: z.boolean(),
  domainRecorded: z.boolean(),
});

export const CartAddResult = z.object({
  cartId: z.string(),
  itemCount: z.number(),
  path: z.literal("sync"),
});
