export type SandboxExecutionMode = "validation" | "traced";

export type SandboxExecutionRequest = {
  jobId: string;
  mode: SandboxExecutionMode;
};

export type SandboxExecutionResult = {
  exitCode: number;
  stdoutObjectId?: string;
  stderrObjectId?: string;
};

export async function runUserCode(
  request: SandboxExecutionRequest,
): Promise<SandboxExecutionResult> {
  // TODO: acquire runtime, prepare job filesystem, compile, execute, collect logs, cleanup.
  void request;

  return {
    exitCode: 0,
  };
}
