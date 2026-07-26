import { runStage } from "./stageRunner";
import { runStageOne } from "../stages/stageOneValidation";
import { runStageTwo } from "../stages/stageTwoTracing";

export async function runWorkerLoop(): Promise<void> {
  // TODO: poll/claim jobs from job queue. For now this documents the shared runner.
  void runStage;
  void runStageOne;
  void runStageTwo;
}
