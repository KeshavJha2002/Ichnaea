import { beforeEach, describe, expect, it, vi } from "vitest";

const sandboxMock = vi.hoisted(() => ({
  resolveRuntimeObjectPath: vi.fn((objectId: string) => `/objects/${objectId}`),
  runUserCode: vi.fn(),
}));
const fsMock = vi.hoisted(() => ({
  readFile: vi.fn(),
}));

vi.mock("../src/runtime/sandboxExecutionWorker.js", () => sandboxMock);
vi.mock("node:fs/promises", () => fsMock);

const { createStageOneExecutionRequest, runStageOne } = await import(
  "../src/stages/stageOneValidation.js"
);

beforeEach(() => {
  vi.clearAllMocks();
  fsMock.readFile.mockRejectedValue(new Error("not found"));
});

describe("runStageOne", () => {
  it("selects the executable source object and validation output object", () => {
    expect(
      createStageOneExecutionRequest({ jobId: "job-1", stageName: "s1", attempt: 1 }),
    ).toEqual({
      jobId: "job-1",
      mode: "validation",
      sourcePath: "/objects/job-1/execution.cpp",
      inputPath: "/objects/job-1/input.txt",
      outputObjectId: "job-1/s1",
      timeoutSeconds: 4,
      compileTimeoutSeconds: 60,
    });
  });

  it("runs validation code and returns runtime output artifacts", async () => {
    sandboxMock.runUserCode.mockResolvedValue({
      jobId: "job-1",
      outputObjectId: "job-1/s1",
      phase: "run",
      exitCode: 0,
      timedOut: false,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/stderr.txt",
    });

    await expect(
      runStageOne({ jobId: "job-1", stageName: "s1", attempt: 1 }),
    ).resolves.toEqual({
      ok: true,
      nextStatus: "ready_s2",
      artifacts: {
        output: "job-1/s1",
        stdout: "job-1/s1/stdout.txt",
        stderr: "job-1/s1/stderr.txt",
      },
    });

    expect(sandboxMock.runUserCode).toHaveBeenCalledWith({
      jobId: "job-1",
      mode: "validation",
      sourcePath: "/objects/job-1/execution.cpp",
      inputPath: "/objects/job-1/input.txt",
      outputObjectId: "job-1/s1",
      timeoutSeconds: 4,
      compileTimeoutSeconds: 60,
    });
  });

  it("maps non-zero execution to a code error", async () => {
    sandboxMock.runUserCode.mockResolvedValue({
      jobId: "job-1",
      outputObjectId: "job-1/s1",
      phase: "compile",
      exitCode: 1,
      timedOut: false,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/stderr.txt",
    });

    await expect(
      runStageOne({ jobId: "job-1", stageName: "s1", attempt: 1 }),
    ).resolves.toEqual({
      ok: false,
      status: "code_error_s1",
      retryable: false,
      error: "stage one validation failed during compile",
    });
  });

  it("returns the compiler stderr for compile errors", async () => {
    fsMock.readFile.mockResolvedValue("main.cpp:1:12: error: expected ';'\n");
    sandboxMock.runUserCode.mockResolvedValue({
      jobId: "job-1",
      outputObjectId: "job-1/s1",
      phase: "compile",
      exitCode: 1,
      timedOut: false,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/compile_stderr.txt",
    });

    await expect(
      runStageOne({ jobId: "job-1", stageName: "s1", attempt: 1 }),
    ).resolves.toEqual({
      ok: false,
      status: "code_error_s1",
      retryable: false,
      error: "main.cpp:1:12: error: expected ';'",
    });

    expect(fsMock.readFile).toHaveBeenCalledWith(
      "/objects/job-1/s1/compile_stderr.txt",
      "utf8",
    );
  });

  it("accepts a normal non-zero main return code", async () => {
    sandboxMock.runUserCode.mockResolvedValue({
      jobId: "job-1",
      outputObjectId: "job-1/s1",
      phase: "run",
      exitCode: 29,
      timedOut: false,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/stderr.txt",
    });

    await expect(
      runStageOne({ jobId: "job-1", stageName: "s1", attempt: 1 }),
    ).resolves.toEqual({
      ok: true,
      nextStatus: "ready_s2",
      artifacts: {
        output: "job-1/s1",
        stdout: "job-1/s1/stdout.txt",
        stderr: "job-1/s1/stderr.txt",
      },
    });
  });

  it("accepts high main return codes because shell statuses cannot prove a signal", async () => {
    sandboxMock.runUserCode.mockResolvedValue({
      jobId: "job-1",
      outputObjectId: "job-1/s1",
      phase: "run",
      exitCode: 188,
      timedOut: false,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/stderr.txt",
    });

    await expect(
      runStageOne({ jobId: "job-1", stageName: "s1", attempt: 1 }),
    ).resolves.toEqual({
      ok: true,
      nextStatus: "ready_s2",
      artifacts: {
        output: "job-1/s1",
        stdout: "job-1/s1/stdout.txt",
        stderr: "job-1/s1/stderr.txt",
      },
    });
  });

  it("maps runtime timeout to timed_out", async () => {
    sandboxMock.runUserCode.mockResolvedValue({
      jobId: "job-1",
      outputObjectId: "job-1/s1",
      phase: "run",
      exitCode: 124,
      timedOut: true,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/stderr.txt",
    });

    await expect(
      runStageOne({ jobId: "job-1", stageName: "s1", attempt: 1 }),
    ).resolves.toEqual({
      ok: false,
      status: "timed_out",
      retryable: false,
      error: "stage one validation timed out",
    });
  });
});
