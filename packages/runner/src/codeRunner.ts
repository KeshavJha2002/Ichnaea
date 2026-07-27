import type { RuntimeStoreManager } from "./runtimeStoreManager.js";
import type { RunCppResult } from "./types.js";

export type RunCppCodeRequest = {
  jobId: string;
  sourcePath: string;
  inputPath?: string;
  outputObjectId: string;
  timeoutSeconds: number;
  compileTimeoutSeconds?: number;
  cleanupInput?: boolean;
};

export type RunCppCodeResult = {
  jobId: string;
  outputObjectId: string;
  phase: RunCppResult["phase"];
  exitCode: number;
  timedOut: boolean;
  stdoutObjectId: string;
  stderrObjectId: string;
};

export type CppCodeRunner = {
  run: (request: RunCppCodeRequest) => Promise<RunCppCodeResult>;
};

export function createCppCodeRunner(runtimeStore: RuntimeStoreManager): CppCodeRunner {
  return {
    async run(request) {
      const result = await runtimeStore.runWithRuntime({
        jobId: request.jobId,
        sourcePath: request.sourcePath,
        inputPath: request.inputPath,
        outputObjectId: request.outputObjectId,
        timeoutSeconds: request.timeoutSeconds,
        ...(request.compileTimeoutSeconds === undefined
          ? {}
          : { compileTimeoutSeconds: request.compileTimeoutSeconds }),
        cleanupInput: request.cleanupInput,
      });

      return {
        jobId: request.jobId,
        outputObjectId: request.outputObjectId,
        phase: result.phase,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        stdoutObjectId: result.stdoutObjectId,
        stderrObjectId: result.stderrObjectId,
      };
    },
  };
}

export async function runCppCode(
  runtimeStore: RuntimeStoreManager,
  request: RunCppCodeRequest,
): Promise<RunCppCodeResult> {
  return createCppCodeRunner(runtimeStore).run(request);
}
