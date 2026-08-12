import { readFile } from "node:fs/promises";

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
    const compileError = await readCompilerError(result.stderrObjectId);

    return {
      ok: false,
      status: "code_error_s1",
      retryable: false,
      error: compileError || `stage one validation failed during ${result.phase}`,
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
  const sourceObjectId = `${context.jobId}/execution.cpp`;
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

async function readCompilerError(stderrObjectId: string): Promise<string> {
  try {
    return (await readFile(resolveRuntimeObjectPath(stderrObjectId), "utf8")).trim();
  } catch {
    return "";
  }
}
