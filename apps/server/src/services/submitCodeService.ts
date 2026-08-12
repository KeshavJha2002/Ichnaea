import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { loadRuntimeConfig } from "@tracer/config";
import { createKafkaJobProducer } from "@tracer/job-queue";
import {
  createIdempotencyKey,
  createJob,
  createPostgresPool,
  getIdempotencyKey,
} from "@tracer/job-store";

import type { SubmitCodeResponse } from "../contracts/submitCodeContract.js";
import { parseSubmitCodeRequest } from "../schemas/submitCode.js";
import { createSignedPublicJobId } from "../security/publicJobId.js";

const pool = createPostgresPool();
const jobProducer = createKafkaJobProducer();
const ORIGINAL_CPP_FILENAME = "original.cpp";
const EXECUTION_CPP_FILENAME = "execution.cpp";
const INPUT_FILENAME = "input.txt";

export class IdempotencyKeyReusedError extends Error {
  constructor() {
    super("Idempotency key reused with different payload");
    this.name = "IdempotencyKeyReusedError";
  }
}

export async function submitCode(
  input: unknown,
  idempotencyKey?: string,
): Promise<{ response: SubmitCodeResponse; statusCode: number }> {
  const request = parseSubmitCodeRequest(input, idempotencyKey);

  if (request.idempotencyKey) {
    const existingRecord = await getIdempotencyKey(pool, request.idempotencyKey);
    
    if (existingRecord) {
      const currentFingerprint = computeRequestFingerprint(
        request.language,
        request.code,
        request.input,
      );
      
      if (existingRecord.requestFingerprint !== currentFingerprint) {
        throw new IdempotencyKeyReusedError();
      }
      
      return {
        response: existingRecord.responsePayload as SubmitCodeResponse,
        statusCode: 200,
      };
    }
  }

  const jobId = crypto.randomUUID();
  const signedPublicJobId = createSignedPublicJobId();
  const expiresAt = new Date(Date.now() + 6 * 60 * 60 * 1000);
  const originalCodeObjectId = `${jobId}/${ORIGINAL_CPP_FILENAME}`;
  const executionCodeObjectId = `${jobId}/${EXECUTION_CPP_FILENAME}`;
  const inputObjectId = `${jobId}/${INPUT_FILENAME}`;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (request.idempotencyKey) {
      const lockResult = await client.query(
        "SELECT pg_advisory_xact_lock(hashtext($1))",
        [request.idempotencyKey],
      );

      const existingRecord = await client.query(
        "SELECT job_id, request_fingerprint, response_payload FROM idempotency_keys WHERE idempotency_key = $1",
        [request.idempotencyKey],
      );

      if (existingRecord.rows.length > 0) {
        const currentFingerprint = computeRequestFingerprint(
          request.language,
          request.code,
          request.input,
        );

        if (existingRecord.rows[0].request_fingerprint !== currentFingerprint) {
          await client.query("ROLLBACK");
          throw new IdempotencyKeyReusedError();
        }

        await client.query("COMMIT");
        return {
          response: existingRecord.rows[0].response_payload as SubmitCodeResponse,
          statusCode: 200,
        };
      }
    }

    await writeRuntimeObject(originalCodeObjectId, request.code);
    await writeRuntimeObject(executionCodeObjectId, request.executableCode);
    await writeRuntimeObject(inputObjectId, serializeExecutionInput(request.input));

    const jobResult = await client.query(
      `
        INSERT INTO jobs (
          job_id,
          public_job_id,
          language,
          status,
          original_code_object_id,
          input_object_id,
          expires_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING
          job_id,
          public_job_id,
          language,
          status,
          expires_at,
          created_at,
          updated_at
      `,
      [
        jobId,
        signedPublicJobId,
        request.language,
        "ready_s1",
        originalCodeObjectId,
        inputObjectId,
        expiresAt,
      ],
    );

    const job = jobResult.rows[0];

    const response: SubmitCodeResponse = {
      job_id: job.public_job_id,
      status: "ready_s1",
      status_url: `/v1/jobs/${job.public_job_id}`,
      result_url: `/v1/jobs/${job.public_job_id}/result`,
      expires_at: job.expires_at.toISOString(),
    };

    if (request.idempotencyKey) {
      const requestFingerprint = computeRequestFingerprint(
        request.language,
        request.code,
        request.input,
      );

      await client.query(
        `
          INSERT INTO idempotency_keys (
            idempotency_key,
            job_id,
            request_fingerprint,
            response_payload
          )
          VALUES ($1, $2, $3, $4)
        `,
        [request.idempotencyKey, job.job_id, requestFingerprint, JSON.stringify(response)],
      );
    }

    await client.query("COMMIT");

    await jobProducer.publishTraceJobRequested({
      jobId: job.job_id,
      stage: "s1",
      attempt: 1,
    });

    return { response, statusCode: 202 };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function computeRequestFingerprint(
  language: string,
  code: string,
  input: unknown,
): string {
  const serialized = JSON.stringify({ language, code, input });
  return crypto.createHash("sha256").update(serialized, "utf8").digest("hex");
}

export async function stopSubmitCodeService(): Promise<void> {
  await jobProducer.stop();
  await pool.end();
}

async function writeRuntimeObject(
  objectId: string,
  code: string,
): Promise<void> {
  const filePath = resolveRuntimeObjectPath(objectId);
  const directory = path.dirname(filePath);
  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${crypto.randomUUID()}.tmp`,
  );

  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(temporaryPath, code, "utf8");
  await fs.rename(temporaryPath, filePath);
}

function resolveRuntimeObjectPath(objectId: string): string {
  const config = loadRuntimeConfig();
  const resolvedRoot = path.resolve(config.objectRoot);
  const resolvedPath = path.resolve(resolvedRoot, objectId);

  if (resolvedPath !== resolvedRoot && !resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`object id escapes runtime object root: ${objectId}`);
  }

  return resolvedPath;
}

function serializeExecutionInput(input: unknown): string {
  if (typeof input === "string") {
    return input;
  }

  if (input === null || input === undefined) {
    return "";
  }

  return `${JSON.stringify(input)}\n`;
}
