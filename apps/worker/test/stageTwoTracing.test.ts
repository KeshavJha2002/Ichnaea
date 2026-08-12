import { describe, expect, it } from "vitest";

import { classifyStageTwoExecutionFailure } from "../src/stages/stageTwoTracing.js";

describe("classifyStageTwoExecutionFailure", () => {
  it("fails timed-out traced runs so partial JSONL is not published as completed", async () => {
    await expect(
      classifyStageTwoExecutionFailure({
        phase: "run",
        exitCode: 124,
        timedOut: true,
      }),
    ).resolves.toEqual({
      ok: false,
      status: "timed_out",
      retryable: false,
      error: "stage two traced execution timed out",
    });
  });

  it("allows normal nonzero main return codes", async () => {
    await expect(
      classifyStageTwoExecutionFailure({
        phase: "run",
        exitCode: 29,
        timedOut: false,
      }),
    ).resolves.toBeNull();
  });

  it("allows high main return codes because shell statuses cannot prove a signal", async () => {
    await expect(
      classifyStageTwoExecutionFailure({
        phase: "run",
        exitCode: 188,
        timedOut: false,
      }),
    ).resolves.toBeNull();
  });

  it("fails traced compile errors", async () => {
    await expect(
      classifyStageTwoExecutionFailure({
        phase: "compile",
        exitCode: 1,
        timedOut: false,
      }),
    ).resolves.toEqual({
      ok: false,
      status: "code_error_s2",
      retryable: false,
      error: "stage two traced code failed during compile",
    });
  });
});
