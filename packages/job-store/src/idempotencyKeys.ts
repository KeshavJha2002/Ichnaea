import type { Pool } from "pg";

export type CreateIdempotencyKeyInput = {
  idempotencyKey: string;
  jobId: string;
  requestFingerprint: string;
  responsePayload: unknown;
};

export type IdempotencyKeyRecord = {
  idempotencyKey: string;
  jobId: string;
  requestFingerprint: string;
  responsePayload: unknown;
  createdAt: Date;
};

export async function createIdempotencyKey(
  pool: Pool,
  input: CreateIdempotencyKeyInput,
): Promise<IdempotencyKeyRecord> {
  const result = await pool.query<IdempotencyKeyRow>(
    `
      INSERT INTO idempotency_keys (
        idempotency_key,
        job_id,
        request_fingerprint,
        response_payload
      )
      VALUES ($1, $2, $3, $4)
      RETURNING
        idempotency_key,
        job_id,
        request_fingerprint,
        response_payload,
        created_at
    `,
    [
      input.idempotencyKey,
      input.jobId,
      input.requestFingerprint,
      JSON.stringify(input.responsePayload),
    ],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error("idempotency_key insert returned no row");
  }

  return mapIdempotencyKeyRow(row);
}

export async function getIdempotencyKey(
  pool: Pool,
  idempotencyKey: string,
): Promise<IdempotencyKeyRecord | null> {
  const result = await pool.query<IdempotencyKeyRow>(
    `
      SELECT
        idempotency_key,
        job_id,
        request_fingerprint,
        response_payload,
        created_at
      FROM idempotency_keys
      WHERE idempotency_key = $1
    `,
    [idempotencyKey],
  );

  const row = result.rows[0];
  return row ? mapIdempotencyKeyRow(row) : null;
}

type IdempotencyKeyRow = {
  idempotency_key: string;
  job_id: string;
  request_fingerprint: string;
  response_payload: unknown;
  created_at: Date;
};

function mapIdempotencyKeyRow(row: IdempotencyKeyRow): IdempotencyKeyRecord {
  return {
    idempotencyKey: row.idempotency_key,
    jobId: row.job_id,
    requestFingerprint: row.request_fingerprint,
    responsePayload: row.response_payload,
    createdAt: row.created_at,
  };
}
