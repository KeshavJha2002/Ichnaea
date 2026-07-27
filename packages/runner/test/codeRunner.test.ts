import { describe, expect, it, vi } from "vitest";

import { createCppCodeRunner, runCppCode } from "../src/codeRunner.js";
import type { RuntimeStoreManager } from "../src/runtimeStoreManager.js";

describe("runCppCode", () => {
  it("creates a reusable runner for a runtime store", async () => {
    const runWithRuntime = vi.fn(async () => ({
      phase: "run" as const,
      exitCode: 0,
      timedOut: false,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/stderr.txt",
    }));
    const runner = createCppCodeRunner({
      runWithRuntime,
    } as unknown as RuntimeStoreManager);

    await runner.run({
      jobId: "job-1",
      sourcePath: "/objects/job-1/original.cpp",
      inputPath: "/objects/job-1/input.txt",
      outputObjectId: "job-1/s1",
      timeoutSeconds: 4,
      cleanupInput: true,
    });

    expect(runWithRuntime).toHaveBeenCalledTimes(1);
    expect(runWithRuntime).toHaveBeenCalledWith({
      jobId: "job-1",
      sourcePath: "/objects/job-1/original.cpp",
      inputPath: "/objects/job-1/input.txt",
      outputObjectId: "job-1/s1",
      timeoutSeconds: 4,
      cleanupInput: true,
    });
  });

  it("delegates execution to the runtime store and returns output object refs", async () => {
    const runWithRuntime = vi.fn(async () => ({
      phase: "run" as const,
      exitCode: 0,
      timedOut: false,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/stderr.txt",
    }));

    const result = await runCppCode(
      { runWithRuntime } as unknown as RuntimeStoreManager,
      {
        jobId: "job-1",
        sourcePath: "/objects/job-1/original.cpp",
        outputObjectId: "job-1/s1",
        timeoutSeconds: 4,
        cleanupInput: true,
      },
    );

    expect(runWithRuntime).toHaveBeenCalledWith({
      jobId: "job-1",
      sourcePath: "/objects/job-1/original.cpp",
      outputObjectId: "job-1/s1",
      timeoutSeconds: 4,
      cleanupInput: true,
    });
    expect(result).toEqual({
      jobId: "job-1",
      outputObjectId: "job-1/s1",
      phase: "run",
      exitCode: 0,
      timedOut: false,
      stdoutObjectId: "job-1/s1/stdout.txt",
      stderrObjectId: "job-1/s1/stderr.txt",
    });
  });
});
