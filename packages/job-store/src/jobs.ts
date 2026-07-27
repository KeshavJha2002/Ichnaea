import type { Pool } from "pg";

import type { ArtifactManifest } from "@tracer/core";
import type { JobStatus } from "@tracer/core";

export type CreateJobInput = {
  jobId: string;
  signedPublicJobId: string;
  language: "cpp";
  status: Extract<JobStatus, "ready_s1">;
  originalCodeObjectId?: string;
  inputObjectId?: string;
  outputObjectId?: string;
  expiresAt: Date;
};

export type JobRecord = {
  jobId: string;
  signedPublicJobId: string;
  language: "cpp";
  status: JobStatus;
  originalCodeObjectId: string | null;
  inputObjectId: string | null;
  outputObjectId: string | null;
  error: unknown | null;
  artifactManifest: ArtifactManifest | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type ClaimStageOneJobInput = {
  jobId: string;
  leaseOwner: string;
  leaseExpiresAt: Date;
};

export type CompleteStageOneJobInput = {
  jobId: string;
  leaseOwner: string;
  artifactManifest?: ArtifactManifest;
  outputObjectId?: string;
};

export type FailStageOneJobInput = {
  jobId: string;
  leaseOwner: string;
  status: Extract<JobStatus, "code_error_s1" | "infra_failed_s1" | "timed_out">;
  error: unknown;
  retryable: boolean;
};

export type RetryStageOneJobInput = {
  jobId: string;
  leaseOwner: string;
  error: unknown;
};

export type ClaimStageTwoJobInput = {
  jobId: string;
  leaseOwner: string;
  leaseExpiresAt: Date;
};

export type CompleteStageTwoJobInput = {
  jobId: string;
  leaseOwner: string;
  artifactManifest: ArtifactManifest;
  outputObjectId?: string;
};

export type FailStageTwoJobInput = {
  jobId: string;
  leaseOwner: string;
  status: Extract<
    JobStatus,
    "instrument_error_s2" | "code_error_s2" | "infra_failed_s2" | "timed_out"
  >;
  error: unknown;
  retryable: boolean;
};

export type RetryStageTwoJobInput = {
  jobId: string;
  leaseOwner: string;
  error: unknown;
};

export type ListExpiredJobsInput = {
  now: Date;
  limit: number;
};

export type MarkJobPurgedInput = {
  jobId: string;
};

export async function createJob(
  pool: Pool,
  input: CreateJobInput,
): Promise<JobRecord> {
  const result = await pool.query<JobRow>(
    `
      INSERT INTO jobs (
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        expires_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [
      input.jobId,
      input.signedPublicJobId,
      input.language,
      input.status,
      input.originalCodeObjectId ?? null,
      input.inputObjectId ?? null,
      input.outputObjectId ?? null,
      input.expiresAt,
    ],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error("job insert returned no row");
  }

  return mapJobRow(row);
}

export async function getJobBySignedPublicId(
  pool: Pool,
  signedPublicJobId: string,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      SELECT
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
      FROM jobs
      WHERE public_job_id = $1
    `,
    [signedPublicJobId],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function listExpiredJobs(
  pool: Pool,
  input: ListExpiredJobsInput,
): Promise<JobRecord[]> {
  const result = await pool.query<JobRow>(
    `
      SELECT
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
      FROM jobs
      WHERE expires_at <= $1
        AND status <> 'purged'
      ORDER BY expires_at ASC
      LIMIT $2
    `,
    [input.now, input.limit],
  );

  return result.rows.map(mapJobRow);
}

export async function markJobPurged(
  pool: Pool,
  input: MarkJobPurgedInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = 'purged',
        lease_owner = NULL,
        lease_expires_at = NULL,
        updated_at = now()
      WHERE job_id = $1
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [input.jobId],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function claimStageOneJob(
  pool: Pool,
  input: ClaimStageOneJobInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = 'running_s1',
        lease_owner = $2,
        lease_expires_at = $3,
        updated_at = now()
      WHERE job_id = $1
        AND status = 'ready_s1'
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [input.jobId, input.leaseOwner, input.leaseExpiresAt],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function completeStageOneJob(
  pool: Pool,
  input: CompleteStageOneJobInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = 'ready_s2',
        output_object_id = COALESCE($3, output_object_id),
        artifact_manifest = COALESCE($4, artifact_manifest),
        lease_owner = NULL,
        lease_expires_at = NULL,
        updated_at = now()
      WHERE job_id = $1
        AND status = 'running_s1'
        AND lease_owner = $2
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [
      input.jobId,
      input.leaseOwner,
      input.outputObjectId ?? null,
      input.artifactManifest ? JSON.stringify(input.artifactManifest) : null,
    ],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function failStageOneJob(
  pool: Pool,
  input: FailStageOneJobInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = $3,
        error = $4,
        retry_s1_count = retry_s1_count + $5,
        lease_owner = NULL,
        lease_expires_at = NULL,
        updated_at = now()
      WHERE job_id = $1
        AND status = 'running_s1'
        AND lease_owner = $2
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [
      input.jobId,
      input.leaseOwner,
      input.status,
      JSON.stringify(input.error),
      input.retryable ? 1 : 0,
    ],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function retryStageOneJob(
  pool: Pool,
  input: RetryStageOneJobInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = 'ready_s1',
        error = $3,
        retry_s1_count = retry_s1_count + 1,
        lease_owner = NULL,
        lease_expires_at = NULL,
        updated_at = now()
      WHERE job_id = $1
        AND status = 'running_s1'
        AND lease_owner = $2
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [input.jobId, input.leaseOwner, JSON.stringify(input.error)],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function claimStageTwoJob(
  pool: Pool,
  input: ClaimStageTwoJobInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = 'running_s2',
        lease_owner = $2,
        lease_expires_at = $3,
        updated_at = now()
      WHERE job_id = $1
        AND status = 'ready_s2'
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [input.jobId, input.leaseOwner, input.leaseExpiresAt],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function completeStageTwoJob(
  pool: Pool,
  input: CompleteStageTwoJobInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = 'completed',
        output_object_id = COALESCE($3, output_object_id),
        artifact_manifest = $4,
        lease_owner = NULL,
        lease_expires_at = NULL,
        updated_at = now()
      WHERE job_id = $1
        AND status = 'running_s2'
        AND lease_owner = $2
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [
      input.jobId,
      input.leaseOwner,
      input.outputObjectId ?? null,
      JSON.stringify(input.artifactManifest),
    ],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function failStageTwoJob(
  pool: Pool,
  input: FailStageTwoJobInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = $3,
        error = $4,
        retry_s2_count = retry_s2_count + $5,
        lease_owner = NULL,
        lease_expires_at = NULL,
        updated_at = now()
      WHERE job_id = $1
        AND status = 'running_s2'
        AND lease_owner = $2
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [
      input.jobId,
      input.leaseOwner,
      input.status,
      JSON.stringify(input.error),
      input.retryable ? 1 : 0,
    ],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

export async function retryStageTwoJob(
  pool: Pool,
  input: RetryStageTwoJobInput,
): Promise<JobRecord | null> {
  const result = await pool.query<JobRow>(
    `
      UPDATE jobs
      SET
        status = 'ready_s2',
        error = $3,
        retry_s2_count = retry_s2_count + 1,
        lease_owner = NULL,
        lease_expires_at = NULL,
        updated_at = now()
      WHERE job_id = $1
        AND status = 'running_s2'
        AND lease_owner = $2
      RETURNING
        job_id,
        public_job_id,
        language,
        status,
        original_code_object_id,
        input_object_id,
        output_object_id,
        error,
        artifact_manifest,
        expires_at,
        created_at,
        updated_at
    `,
    [input.jobId, input.leaseOwner, JSON.stringify(input.error)],
  );

  const row = result.rows[0];
  return row ? mapJobRow(row) : null;
}

type JobRow = {
  job_id: string;
  public_job_id: string;
  language: "cpp";
  status: JobStatus;
  original_code_object_id: string | null;
  input_object_id: string | null;
  output_object_id: string | null;
  error: unknown | null;
  artifact_manifest: ArtifactManifest | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
};

function mapJobRow(row: JobRow): JobRecord {
  return {
    jobId: row.job_id,
    signedPublicJobId: row.public_job_id,
    language: row.language,
    status: row.status,
    originalCodeObjectId: row.original_code_object_id,
    inputObjectId: row.input_object_id,
    outputObjectId: row.output_object_id,
    error: row.error,
    artifactManifest: row.artifact_manifest,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
