import { loadRuntimeConfig } from "@tracer/config";

import { RuntimeStoreManager } from "../runtimeStoreManager.js";

const config = loadRuntimeConfig();

const manager = new RuntimeStoreManager({
  imageName: config.imageName,
  poolSize: config.poolSize,
  memoryLimit: config.memoryLimit,
  inputRoot: config.inputRoot,
  objectRoot: config.objectRoot,
  containerPrefix: config.containerPrefix,
});

await manager.start();

console.log(
  JSON.stringify(
    {
      ok: true,
      runtimes: manager.list(),
    },
    null,
    2,
  ),
);
