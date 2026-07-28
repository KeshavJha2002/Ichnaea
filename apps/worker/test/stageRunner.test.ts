import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StageHandler } from "../src/orchestration/stageRunner.js";

const producerMock = vi.hoisted(() => ({
  publishTraceJobRequested: vi.fn(),
}));

vi.mock("@tracer/job-store", () => ({
  claimStageOneJob: vi.fn(),
  claimStageTwoJob: vi.fn(),
  completeStageOneJob: vi.fn(),
  completeStageTwoJob: vi.fn(),
  createPostgresPool: vi.fn(() => ({ mockedPool: true })),
  failStageOneJob: vi.fn(),
  failStageTwoJob: vi.fn(),
  retryStageOneJob: vi.fn(),
  retryStageTwoJob: vi.fn(),
}));

vi.mock("@tracer/job-queue", () => ({
  createKafkaJobProducer: vi.fn(() => producerMock),
}));

vi.mock("../src/config/workerConfig.js", () => ({
  loadWorkerConfig: vi.fn(() => ({
    pollIntervalMs: 1000,
    leaseTtlMs: 30000,
    jobQueueGroupId: "tracer-workers-s1",
    maxStageAttempts: 3,
  })),
}));

const {
  claimStageOneJob,
  claimStageTwoJob,
  completeStageOneJob,
  completeStageTwoJob,
  failStageOneJob,
  failStageTwoJob,
  retryStageOneJob,
  retryStageTwoJob,
} = await import("@tracer/job-store");
const { runStage } = await import("../src/orchestration/stageRunner.js");

const mockedClaimStageOneJob = vi.mocked(claimStageOneJob);
const mockedClaimStageTwoJob = vi.mocked(claimStageTwoJob);
const mockedCompleteStageOneJob = vi.mocked(completeStageOneJob);
const mockedCompleteStageTwoJob = vi.mocked(completeStageTwoJob);
const mockedFailStageOneJob = vi.mocked(failStageOneJob);
const mockedFailStageTwoJob = vi.mocked(failStageTwoJob);
const mockedRetryStageOneJob = vi.mocked(retryStageOneJob);
const mockedRetryStageTwoJob = vi.mocked(retryStageTwoJob);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runStage", () => {
  it("claims S1, runs the handler, completes S1, and publishes S2", async () => {
    const job = {
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp" as const,
      status: "running_s1" as const,
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:00:00.000Z"),
    };
    mockedClaimStageOneJob.mockResolvedValue(job);
    mockedCompleteStageOneJob.mockResolvedValue({ ...job, status: "ready_s2" });

    const handler: StageHandler = vi.fn(async () => ({
      ok: true,
      nextStatus: "ready_s2",
      artifacts: {
        output: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1",
        stdout: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1/stdout.txt",
        stderr: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1/stderr.txt",
      },
    } as const));

    await expect(
      runStage(
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          stageName: "s1",
          attempt: 1,
        },
        handler,
      ),
    ).resolves.toEqual({
      ok: true,
      nextStatus: "ready_s2",
      artifacts: {
        output: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1",
        stdout: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1/stdout.txt",
        stderr: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1/stderr.txt",
      },
    });

    expect(mockedClaimStageOneJob).toHaveBeenCalled();
    expect(handler).toHaveBeenCalledWith({
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      stageName: "s1",
      attempt: 1,
      originalCodeObjectId: null,
      inputObjectId: null,
    });
    expect(mockedCompleteStageOneJob).toHaveBeenCalledWith(
      { mockedPool: true },
      {
        jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
        leaseOwner: expect.any(String),
        outputObjectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1",
        artifactManifest: {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          createdAt: expect.any(String),
          artifacts: [
            {
              kind: "runtime_stdout",
              objectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1/stdout.txt",
              contentType: "text/plain",
            },
            {
              kind: "runtime_stderr",
              objectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s1/stderr.txt",
              contentType: "text/plain",
            },
          ],
        },
      },
    );
    expect(producerMock.publishTraceJobRequested).toHaveBeenCalledWith({
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      stage: "s2",
      attempt: 1,
    });
  });

  it("skips stale S1 messages that cannot claim the job", async () => {
    mockedClaimStageOneJob.mockResolvedValue(null);

    const handler: StageHandler = vi.fn(async () => ({
      ok: true,
      nextStatus: "ready_s2",
      artifacts: {},
    } as const));

    await expect(
      runStage(
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          stageName: "s1",
          attempt: 1,
        },
        handler,
      ),
    ).resolves.toEqual({
      ok: true,
      skipped: true,
      reason: "job is not ready_s1 or was already claimed",
    });

    expect(handler).not.toHaveBeenCalled();
    expect(mockedCompleteStageOneJob).not.toHaveBeenCalled();
  });

  it("records S1 failures under the active lease", async () => {
    mockedClaimStageOneJob.mockResolvedValue({
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp",
      status: "running_s1",
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    const handler: StageHandler = vi.fn(async () => ({
      ok: false,
      status: "code_error_s1",
      retryable: false,
      error: "compile failed",
    } as const));

    await expect(
      runStage(
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          stageName: "s1",
          attempt: 1,
        },
        handler,
      ),
    ).resolves.toEqual({
      ok: false,
      status: "code_error_s1",
      retryable: false,
      error: "compile failed",
    });

    expect(mockedFailStageOneJob).toHaveBeenCalledWith(
      { mockedPool: true },
      expect.objectContaining({
        jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
        status: "code_error_s1",
        retryable: false,
      }),
    );
  });

  it("requeues retryable S1 failures while retry budget remains", async () => {
    const job = {
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp" as const,
      status: "running_s1" as const,
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:00:00.000Z"),
    };
    mockedClaimStageOneJob.mockResolvedValue(job);
    mockedRetryStageOneJob.mockResolvedValue({ ...job, status: "ready_s1" });

    const handler: StageHandler = vi.fn(async () => ({
      ok: false,
      status: "infra_failed_s1",
      retryable: true,
      error: "runtime unavailable",
    } as const));

    await expect(
      runStage(
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          stageName: "s1",
          attempt: 1,
        },
        handler,
      ),
    ).resolves.toEqual({
      ok: true,
      retryScheduled: true,
      stageName: "s1",
      attempt: 2,
    });

    expect(mockedRetryStageOneJob).toHaveBeenCalledWith(
      { mockedPool: true },
      expect.objectContaining({
        jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
        error: expect.objectContaining({
          status: "infra_failed_s1",
          retryable: true,
          attempt: 1,
        }),
      }),
    );
    expect(mockedFailStageOneJob).not.toHaveBeenCalled();
    expect(producerMock.publishTraceJobRequested).toHaveBeenCalledWith({
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      stage: "s1",
      attempt: 2,
    });
  });

  it("claims S2, runs the handler, and completes with static and trace artifacts", async () => {
    const job = {
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp" as const,
      status: "running_s2" as const,
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:00:00.000Z"),
    };
    mockedClaimStageTwoJob.mockResolvedValue(job);
    mockedCompleteStageTwoJob.mockResolvedValue({ ...job, status: "completed" });

    const handler: StageHandler = vi.fn(async () => ({
      ok: true,
      nextStatus: "completed",
      artifacts: {
        output: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run",
        static_json: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/static.json",
        static_tree_svg: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/static-tree.svg",
        trace_jsonl: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run/stderr.txt",
        instrumented_cpp: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced.cpp",
        runtime_stdout: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run/stdout.txt",
      },
    } as const));

    await expect(
      runStage(
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          stageName: "s2",
          attempt: 1,
        },
        handler,
      ),
    ).resolves.toEqual({
      ok: true,
      nextStatus: "completed",
      artifacts: {
        output: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run",
        static_json: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/static.json",
        static_tree_svg: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/static-tree.svg",
        trace_jsonl: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run/stderr.txt",
        instrumented_cpp: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced.cpp",
        runtime_stdout: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run/stdout.txt",
      },
    });

    expect(mockedClaimStageTwoJob).toHaveBeenCalled();
    expect(handler).toHaveBeenCalledWith({
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      stageName: "s2",
      attempt: 1,
      originalCodeObjectId: null,
      inputObjectId: null,
    });
    expect(mockedCompleteStageTwoJob).toHaveBeenCalledWith(
      { mockedPool: true },
      {
        jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
        leaseOwner: expect.any(String),
        outputObjectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run",
        artifactManifest: {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          createdAt: expect.any(String),
          artifacts: [
            {
              kind: "static_json",
              objectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/static.json",
              contentType: "application/json",
            },
            {
              kind: "trace_jsonl",
              objectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run/stderr.txt",
              contentType: "application/x-ndjson",
            },
            {
              kind: "static_tree_svg",
              objectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/static-tree.svg",
              contentType: "image/svg+xml",
            },
            {
              kind: "instrumented_cpp",
              objectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced.cpp",
              contentType: "text/x-c++src",
            },
            {
              kind: "runtime_stdout",
              objectId: "91f98928-bc3e-4235-a6df-57ff3b4f533e/s2/traced-run/stdout.txt",
              contentType: "text/plain",
            },
          ],
        },
      },
    );
  });

  it("skips stale S2 messages that cannot claim the job", async () => {
    mockedClaimStageTwoJob.mockResolvedValue(null);

    const handler: StageHandler = vi.fn(async () => ({
      ok: true,
      nextStatus: "completed",
      artifacts: {},
    } as const));

    await expect(
      runStage(
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          stageName: "s2",
          attempt: 1,
        },
        handler,
      ),
    ).resolves.toEqual({
      ok: true,
      skipped: true,
      reason: "job is not ready_s2 or was already claimed",
    });

    expect(handler).not.toHaveBeenCalled();
    expect(mockedCompleteStageTwoJob).not.toHaveBeenCalled();
  });

  it("records S2 failures under the active lease", async () => {
    mockedClaimStageTwoJob.mockResolvedValue({
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp",
      status: "running_s2",
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    const handler: StageHandler = vi.fn(async () => ({
      ok: false,
      status: "instrument_error_s2",
      retryable: false,
      error: "instrumentation failed",
    } as const));

    await expect(
      runStage(
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          stageName: "s2",
          attempt: 1,
        },
        handler,
      ),
    ).resolves.toEqual({
      ok: false,
      status: "instrument_error_s2",
      retryable: false,
      error: "instrumentation failed",
    });

    expect(mockedFailStageTwoJob).toHaveBeenCalledWith(
      { mockedPool: true },
      expect.objectContaining({
        jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
        status: "instrument_error_s2",
        retryable: false,
      }),
    );
  });

  it("records retryable S2 failures as terminal after retry budget is exhausted", async () => {
    mockedClaimStageTwoJob.mockResolvedValue({
      jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
      signedPublicJobId: "job_signed.public_signature",
      language: "cpp",
      status: "running_s2",
      originalCodeObjectId: null,
      inputObjectId: null,
      outputObjectId: null,
      error: null,
      artifactManifest: null,
      expiresAt: new Date("2026-07-27T06:00:00.000Z"),
      createdAt: new Date("2026-07-27T00:00:00.000Z"),
      updatedAt: new Date("2026-07-27T00:00:00.000Z"),
    });

    const handler: StageHandler = vi.fn(async () => ({
      ok: false,
      status: "infra_failed_s2",
      retryable: true,
      error: "rewriter unavailable",
    } as const));

    await expect(
      runStage(
        {
          jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
          stageName: "s2",
          attempt: 3,
        },
        handler,
      ),
    ).resolves.toEqual({
      ok: false,
      status: "infra_failed_s2",
      retryable: true,
      error: "rewriter unavailable",
    });

    expect(mockedRetryStageTwoJob).not.toHaveBeenCalled();
    expect(producerMock.publishTraceJobRequested).not.toHaveBeenCalled();
    expect(mockedFailStageTwoJob).toHaveBeenCalledWith(
      { mockedPool: true },
      expect.objectContaining({
        jobId: "91f98928-bc3e-4235-a6df-57ff3b4f533e",
        status: "infra_failed_s2",
        retryable: true,
      }),
    );
  });
});
