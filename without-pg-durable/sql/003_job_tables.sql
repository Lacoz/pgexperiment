-- Job orchestration tables for without-pg-durable
CREATE TABLE IF NOT EXISTS job_queue (
  id TEXT PRIMARY KEY,
  feature TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  result JSONB,
  error TEXT,
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workflow_steps (
  id SERIAL PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES job_queue(id) ON DELETE CASCADE,
  step_name TEXT NOT NULL,
  step_order INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  depends_on INT[],
  result JSONB,
  error TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS step_variables (
  job_id TEXT NOT NULL REFERENCES job_queue(id) ON DELETE CASCADE,
  var_name TEXT NOT NULL,
  var_value JSONB,
  PRIMARY KEY (job_id, var_name)
);

CREATE TABLE IF NOT EXISTS job_signals (
  job_id TEXT PRIMARY KEY REFERENCES job_queue(id) ON DELETE CASCADE,
  signal_name TEXT NOT NULL,
  payload JSONB,
  received_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_job_queue_pending ON job_queue(status, created_at)
  WHERE status IN ('pending','running');
