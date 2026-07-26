import type { StageContext, StageResult } from "../orchestration/stageRunner";
import { runUserCode } from "../runtime/sandboxExecutionWorker";

export async function runStageTwo(context: StageContext): Promise<StageResult> {
  // TODO: generate static.json, emit instrumented.cpp, run traced executable, commit trace.jsonl.
  void (await runUserCode({ jobId: context.jobId, mode: "traced" }));

  return {
    ok: true,
    nextStatus: "completed",
    artifacts: {},
  };
}
