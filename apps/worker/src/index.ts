import { runWorkerLoop } from "./orchestration/workerLoop.js";

void runWorkerLoop().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
