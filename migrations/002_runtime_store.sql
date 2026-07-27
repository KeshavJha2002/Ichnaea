CREATE TYPE runtime_status AS ENUM (
  'idle',
  'attached',
  'draining',
  'unhealthy'
);

CREATE TYPE runtime_stage AS ENUM (
  's1',
  's2'
);

CREATE TABLE runtime_store (
  runtime_id TEXT PRIMARY KEY,
  status runtime_status NOT NULL DEFAULT 'idle',
  attached_job_id UUID REFERENCES jobs(job_id) ON DELETE SET NULL,
  attached_stage runtime_stage,
  attached_at TIMESTAMPTZ,
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX runtime_store_status_idx ON runtime_store (status, heartbeat_at);
CREATE INDEX runtime_store_attached_job_idx ON runtime_store (attached_job_id);
