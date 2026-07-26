import { runWorkerLoop } from "./orchestration/workerLoop";

void runWorkerLoop().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
