import type { StageContext, StageResult } from "../orchestration/stageRunner.js";
import {
  resolveRuntimeObjectPath,
  runUserCode,
  type SandboxExecutionRequest,
} from "../runtime/sandboxExecutionWorker.js";

const stageOneExecutionTimeoutSeconds = 4;
const stageOneCompileTimeoutSeconds = 60;

export async function runStageOne(context: StageContext): Promise<StageResult> {
  const result = await runUserCode(createStageOneExecutionRequest(context));

  if (result.timedOut) {
    return {
      ok: false,
      status: "timed_out",
      retryable: false,
      error: "stage one validation timed out",
    };
  }

  if (result.phase === "compile" && result.exitCode !== 0) {
    return {
      ok: false,
      status: "code_error_s1",
      retryable: false,
      error: `stage one validation failed during ${result.phase}`,
    };
  }

  if (result.phase === "run" && result.exitCode >= 128) {
    return {
      ok: false,
      status: "code_error_s1",
      retryable: false,
      error: "stage one validation process was terminated by a signal",
    };
  }

  return {
    ok: true,
    nextStatus: "ready_s2",
    artifacts: {
      output: result.outputObjectId,
      stdout: result.stdoutObjectId,
      stderr: result.stderrObjectId,
    },
  };
}

export function createStageOneExecutionRequest(
  context: StageContext,
): SandboxExecutionRequest {
  const sourceObjectId = context.originalCodeObjectId ?? `${context.jobId}/original.cpp`;
  const inputObjectId = context.inputObjectId ?? `${context.jobId}/input.txt`;

  return {
    jobId: context.jobId,
    mode: "validation",
    sourcePath: resolveRuntimeObjectPath(sourceObjectId),
    inputPath: resolveRuntimeObjectPath(inputObjectId),
    outputObjectId: `${context.jobId}/s1`,
    timeoutSeconds: stageOneExecutionTimeoutSeconds,
    compileTimeoutSeconds: stageOneCompileTimeoutSeconds,
  };
}
