import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { loadRuntimeConfig } from "@tracer/config";
import { createKafkaJobProducer } from "@tracer/job-queue";
import { createJob, createPostgresPool } from "@tracer/job-store";

import type { SubmitCodeResponse } from "../contracts/submitCodeContract.js";
import { parseSubmitCodeRequest } from "../schemas/submitCode.js";
import { createSignedPublicJobId } from "../security/publicJobId.js";

const pool = createPostgresPool();
const jobProducer = createKafkaJobProducer();
const ORIGINAL_CPP_FILENAME = "original.cpp";
const INPUT_FILENAME = "input.txt";

export async function submitCode(input: unknown): Promise<SubmitCodeResponse> {
  const request = parseSubmitCodeRequest(input);
  const jobId = crypto.randomUUID();
  const signedPublicJobId = createSignedPublicJobId();
  const expiresAt = new Date(Date.now() + 6 * 60 * 60 * 1000);
  const originalCodeObjectId = `${jobId}/${ORIGINAL_CPP_FILENAME}`;
  const inputObjectId = `${jobId}/${INPUT_FILENAME}`;

  await writeOriginalCodeObject(originalCodeObjectId, request.code);
  await writeOriginalCodeObject(inputObjectId, serializeExecutionInput(request.input));

  const job = await createJob(pool, {
    jobId,
    signedPublicJobId,
    language: request.language,
    status: "ready_s1",
    originalCodeObjectId,
    inputObjectId,
    expiresAt,
  });

  await jobProducer.publishTraceJobRequested({
    jobId: job.jobId,
    stage: "s1",
    attempt: 1,
  });

  return {
    job_id: job.signedPublicJobId,
    status: "ready_s1",
    status_url: `/v1/jobs/${job.signedPublicJobId}`,
    result_url: `/v1/jobs/${job.signedPublicJobId}/result`,
    expires_at: job.expiresAt.toISOString(),
  };
}

export async function stopSubmitCodeService(): Promise<void> {
  await jobProducer.stop();
  await pool.end();
}

async function writeOriginalCodeObject(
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
