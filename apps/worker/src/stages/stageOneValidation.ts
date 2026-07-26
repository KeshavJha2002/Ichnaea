import type { StageContext, StageResult } from "../orchestration/stageRunner";
import { runUserCode } from "../runtime/sandboxExecutionWorker";

export async function runStageOne(context: StageContext): Promise<StageResult> {
  // TODO: compile and run original.cpp with resource limits.
  void (await runUserCode({ jobId: context.jobId, mode: "validation" }));

  return {
    ok: true,
    nextStatus: "ready_s2",
    artifacts: {},
  };
}
