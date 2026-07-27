CREATE TYPE job_status AS ENUM (
  'ready_s1',
  'running_s1',
  'code_error_s1',
  'infra_failed_s1',
  'ready_s2',
  'running_s2',
  'instrument_error_s2',
  'code_error_s2',
  'infra_failed_s2',
  'completed',
  'timed_out',
  'purged'
);

CREATE TABLE jobs (
  job_id UUID PRIMARY KEY,
  public_job_id TEXT NOT NULL UNIQUE,
  language TEXT NOT NULL CHECK (language = 'cpp'),
  status job_status NOT NULL DEFAULT 'ready_s1',
  original_code_object_id TEXT,
  input_object_id TEXT,
  output_object_id TEXT,
  error JSONB,
  retry_s1_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_s1_count >= 0),
  retry_s2_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_s2_count >= 0),
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  analyzer_version TEXT,
  instrumenter_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX jobs_status_created_at_idx ON jobs (status, created_at);
CREATE INDEX jobs_expires_at_idx ON jobs (expires_at);
CREATE INDEX jobs_lease_expires_at_idx ON jobs (lease_expires_at);
