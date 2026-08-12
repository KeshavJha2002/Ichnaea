CREATE TABLE idempotency_keys (
  idempotency_key TEXT PRIMARY KEY CHECK (
    char_length(idempotency_key) >= 1 AND 
    char_length(idempotency_key) <= 128 AND
    idempotency_key ~ '^[A-Za-z0-9_.-]+$'
  ),
  job_id UUID NOT NULL REFERENCES jobs(job_id) ON DELETE CASCADE,
  request_fingerprint TEXT NOT NULL,
  response_payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idempotency_keys_job_id_idx ON idempotency_keys (job_id);
