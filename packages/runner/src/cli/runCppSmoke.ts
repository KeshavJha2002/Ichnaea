import fs from "node:fs/promises";
import path from "node:path";

import { loadRuntimeConfig } from "@tracer/config";

import { RuntimeStoreManager } from "../runtimeStoreManager.js";

const sourcePath = process.argv[2];
if (!sourcePath) {
  console.error("usage: npm run runtime:smoke --workspace @tracer/runner -- <path-to-main.cpp>");
  process.exit(1);
}

await fs.access(sourcePath);

const config = loadRuntimeConfig();
const manager = new RuntimeStoreManager({
  imageName: config.imageName,
  poolSize: config.poolSize,
  memoryLimit: config.memoryLimit,
  inputRoot: config.inputRoot,
  objectRoot: config.objectRoot,
  containerPrefix: config.containerPrefix,
});

const jobId = `smoke-${Date.now()}`;
const outputObjectId = `${jobId}/output`;

await manager.start();

try {
  const result = await manager.runWithRuntime({
    jobId,
    sourcePath,
    outputObjectId,
    timeoutSeconds: 4,
    cleanupInput: true,
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        result,
        stdoutPath: path.join(config.objectRoot, result.stdoutObjectId),
        stderrPath: path.join(config.objectRoot, result.stderrObjectId),
        resultPath: path.join(config.objectRoot, outputObjectId, "result.json"),
        runtimeStore: manager.snapshot(),
      },
      null,
      2,
    ),
  );
} finally {
  if (process.env.RUNTIME_KEEP_ALIVE !== "1") {
    await manager.stop();
  }
}
