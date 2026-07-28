import os from "node:os";
import crypto from "node:crypto";

import type { ArtifactManifest } from "@tracer/core";
import { createKafkaJobProducer } from "@tracer/job-queue";
import {
  claimStageTwoJob,
  claimStageOneJob,
  completeStageOneJob,
  completeStageTwoJob,
  createPostgresPool,
  failStageOneJob,
  failStageTwoJob,
  retryStageOneJob,
  retryStageTwoJob,
} from "@tracer/job-store";

import { loadWorkerConfig } from "../config/workerConfig.js";

export type StageContext = {
  jobId: string;
  stageName: "s1" | "s2";
  attempt: number;
  originalCodeObjectId?: string | null;
  inputObjectId?: string | null;
};

export type StageResult =
  | { ok: true; skipped: true; reason: string }
  | { ok: true; retryScheduled: true; stageName: "s1" | "s2"; attempt: number }
  | { ok: true; nextStatus: string; artifacts: Record<string, string> }
  | { ok: false; status: string; retryable: boolean; error: string };

export type StageHandler = (context: StageContext) => Promise<StageResult>;

const pool = createPostgresPool();
const jobProducer = createKafkaJobProducer();
const leaseOwner = `${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;

export async function runStage(
  context: StageContext,
  handler: StageHandler,
): Promise<StageResult> {
  if (context.stageName === "s2") {
    return runStageTwoWithLease(context, handler);
  }

  if (context.stageName !== "s1") {
    throw new Error(`unsupported stage runner: ${context.stageName}`);
  }

  return runStageOneWithLease(context, handler);
}

async function runStageOneWithLease(
  context: StageContext,
  handler: StageHandler,
): Promise<StageResult> {
  const workerConfig = loadWorkerConfig();
  const leaseExpiresAt = new Date(Date.now() + workerConfig.leaseTtlMs);
  const claimedJob = await claimStageOneJob(pool, {
    jobId: context.jobId,
    leaseOwner,
    leaseExpiresAt,
  });

  if (!claimedJob) {
    return {
      ok: true,
      skipped: true,
      reason: "job is not ready_s1 or was already claimed",
    };
  }

  const stageContext = {
    ...context,
    originalCodeObjectId: claimedJob.originalCodeObjectId,
    inputObjectId: claimedJob.inputObjectId,
  };
  const result = await handler(stageContext);

  if (!result.ok) {
    if (shouldRetryStage(result, context.attempt, workerConfig.maxStageAttempts)) {
      const retryJob = await retryStageOneJob(pool, {
        jobId: context.jobId,
        leaseOwner,
        error: {
          message: result.error,
          status: result.status,
          retryable: result.retryable,
          attempt: context.attempt,
        },
      });

      if (!retryJob) {
        return {
          ok: false,
          status: "infra_failed_s1",
          retryable: true,
          error: "stage one failed but retry lease could not be committed",
        };
      }

      const nextAttempt = context.attempt + 1;
      await jobProducer.publishTraceJobRequested({
        jobId: context.jobId,
        stage: "s1",
        attempt: nextAttempt,
      });

      return {
        ok: true,
        retryScheduled: true,
        stageName: "s1",
        attempt: nextAttempt,
      };
    }

    await failStageOneJob(pool, {
      jobId: context.jobId,
      leaseOwner,
      status: normalizeStageOneFailureStatus(result.status),
      error: {
        message: result.error,
        status: result.status,
        retryable: result.retryable,
      },
      retryable: result.retryable,
    });

    return result;
  }

  if ("skipped" in result) {
    return result;
  }

  if ("retryScheduled" in result) {
    return result;
  }

  const completedJob = await completeStageOneJob(pool, {
    jobId: context.jobId,
    leaseOwner,
    artifactManifest: createStageOneArtifactManifest(context.jobId, result.artifacts),
    outputObjectId: result.artifacts.output,
  });

  if (!completedJob) {
    return {
      ok: false,
      status: "infra_failed_s1",
      retryable: true,
      error: "stage one completed but job lease could not be committed",
    };
  }

  await jobProducer.publishTraceJobRequested({
    jobId: completedJob.jobId,
    stage: "s2",
    attempt: 1,
  });

  return result;
}

async function runStageTwoWithLease(
  context: StageContext,
  handler: StageHandler,
): Promise<StageResult> {
  const workerConfig = loadWorkerConfig();
  const leaseExpiresAt = new Date(Date.now() + workerConfig.leaseTtlMs);
  const claimedJob = await claimStageTwoJob(pool, {
    jobId: context.jobId,
    leaseOwner,
    leaseExpiresAt,
  });

  if (!claimedJob) {
    return {
      ok: true,
      skipped: true,
      reason: "job is not ready_s2 or was already claimed",
    };
  }

  const stageContext = {
    ...context,
    originalCodeObjectId: claimedJob.originalCodeObjectId,
    inputObjectId: claimedJob.inputObjectId,
  };
  const result = await handler(stageContext);

  if (!result.ok) {
    if (shouldRetryStage(result, context.attempt, workerConfig.maxStageAttempts)) {
      const retryJob = await retryStageTwoJob(pool, {
        jobId: context.jobId,
        leaseOwner,
        error: {
          message: result.error,
          status: result.status,
          retryable: result.retryable,
          attempt: context.attempt,
        },
      });

      if (!retryJob) {
        return {
          ok: false,
          status: "infra_failed_s2",
          retryable: true,
          error: "stage two failed but retry lease could not be committed",
        };
      }

      const nextAttempt = context.attempt + 1;
      await jobProducer.publishTraceJobRequested({
        jobId: context.jobId,
        stage: "s2",
        attempt: nextAttempt,
      });

      return {
        ok: true,
        retryScheduled: true,
        stageName: "s2",
        attempt: nextAttempt,
      };
    }

    await failStageTwoJob(pool, {
      jobId: context.jobId,
      leaseOwner,
      status: normalizeStageTwoFailureStatus(result.status),
      error: {
        message: result.error,
        status: result.status,
        retryable: result.retryable,
      },
      retryable: result.retryable,
    });

    return result;
  }

  if ("skipped" in result) {
    return result;
  }

  if ("retryScheduled" in result) {
    return result;
  }

  const completedJob = await completeStageTwoJob(pool, {
    jobId: context.jobId,
    leaseOwner,
    artifactManifest: createStageTwoArtifactManifest(context.jobId, result.artifacts),
    outputObjectId: result.artifacts.output,
  });

  if (!completedJob) {
    return {
      ok: false,
      status: "infra_failed_s2",
      retryable: true,
      error: "stage two completed but job lease could not be committed",
    };
  }

  return result;
}

function createStageOneArtifactManifest(
  jobId: string,
  artifacts: Record<string, string>,
): ArtifactManifest {
  const manifest: ArtifactManifest = {
    jobId,
    artifacts: [],
    createdAt: new Date().toISOString(),
  };

  const stdoutObjectId = artifacts.stdout ?? artifacts.runtime_stdout;
  const stderrObjectId = artifacts.stderr ?? artifacts.runtime_stderr;

  if (stdoutObjectId) {
    manifest.artifacts.push({
      kind: "runtime_stdout",
      objectId: stdoutObjectId,
      contentType: "text/plain",
    });
  }

  if (stderrObjectId) {
    manifest.artifacts.push({
      kind: "runtime_stderr",
      objectId: stderrObjectId,
      contentType: "text/plain",
    });
  }

  return manifest;
}

function createStageTwoArtifactManifest(
  jobId: string,
  artifacts: Record<string, string>,
): ArtifactManifest {
  const manifest: ArtifactManifest = {
    jobId,
    artifacts: [],
    createdAt: new Date().toISOString(),
  };

  if (artifacts.static_json) {
    manifest.artifacts.push({
      kind: "static_json",
      objectId: artifacts.static_json,
      contentType: "application/json",
    });
  }

  if (artifacts.trace_jsonl) {
    manifest.artifacts.push({
      kind: "trace_jsonl",
      objectId: artifacts.trace_jsonl,
      contentType: "application/x-ndjson",
    });
  }

  if (artifacts.static_tree_svg) {
    manifest.artifacts.push({
      kind: "static_tree_svg",
      objectId: artifacts.static_tree_svg,
      contentType: "image/svg+xml",
    });
  }

  if (artifacts.instrumented_cpp) {
    manifest.artifacts.push({
      kind: "instrumented_cpp",
      objectId: artifacts.instrumented_cpp,
      contentType: "text/x-c++src",
    });
  }

  const stdoutObjectId = artifacts.stdout ?? artifacts.runtime_stdout;
  const stderrObjectId = artifacts.stderr ?? artifacts.runtime_stderr;

  if (stdoutObjectId) {
    manifest.artifacts.push({
      kind: "runtime_stdout",
      objectId: stdoutObjectId,
      contentType: "text/plain",
    });
  }

  if (stderrObjectId) {
    manifest.artifacts.push({
      kind: "runtime_stderr",
      objectId: stderrObjectId,
      contentType: "text/plain",
    });
  }

  return manifest;
}

function normalizeStageOneFailureStatus(
  status: string,
): "code_error_s1" | "infra_failed_s1" | "timed_out" {
  if (
    status === "code_error_s1" ||
    status === "infra_failed_s1" ||
    status === "timed_out"
  ) {
    return status;
  }

  return "infra_failed_s1";
}

function normalizeStageTwoFailureStatus(
  status: string,
): "instrument_error_s2" | "code_error_s2" | "infra_failed_s2" | "timed_out" {
  if (
    status === "instrument_error_s2" ||
    status === "code_error_s2" ||
    status === "infra_failed_s2" ||
    status === "timed_out"
  ) {
    return status;
  }

  return "infra_failed_s2";
}

function shouldRetryStage(
  result: Extract<StageResult, { ok: false }>,
  attempt: number,
  maxAttempts: number,
): boolean {
  return result.retryable && attempt < maxAttempts;
}
