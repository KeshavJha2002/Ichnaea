import path from "node:path";

import { loadRuntimeConfig } from "@tracer/config";
import {
  createCppCodeRunner,
  RuntimeStoreManager,
  type CppCodeRunner,
  type RunCppCodeResult,
} from "@tracer/runner";

export type SandboxExecutionMode = "validation" | "traced";

export type SandboxExecutionRequest = {
  jobId: string;
  mode: SandboxExecutionMode;
  sourcePath: string;
  inputPath?: string;
  outputObjectId: string;
  timeoutSeconds: number;
  compileTimeoutSeconds?: number;
};

export type SandboxExecutionResult = RunCppCodeResult;

let runtimeStore: RuntimeStoreManager | undefined;
let codeRunner: CppCodeRunner | undefined;
let startPromise: Promise<void> | undefined;

export async function runUserCode(
  request: SandboxExecutionRequest,
): Promise<SandboxExecutionResult> {
  const runner = await getCodeRunner();

  return runner.run({
    jobId: request.jobId,
    sourcePath: request.sourcePath,
    inputPath: request.inputPath,
    outputObjectId: request.outputObjectId,
    timeoutSeconds: request.timeoutSeconds,
    compileTimeoutSeconds: request.compileTimeoutSeconds,
    cleanupInput: true,
  });
}

export async function getCodeRunner(): Promise<CppCodeRunner> {
  if (!codeRunner) {
    codeRunner = createCppCodeRunner(await getRuntimeStore());
  }

  return codeRunner;
}

export async function getRuntimeStore(): Promise<RuntimeStoreManager> {
  if (!runtimeStore) {
    const config = loadRuntimeConfig();

    runtimeStore = new RuntimeStoreManager({
      imageName: config.imageName,
      poolSize: config.poolSize,
      memoryLimit: config.memoryLimit,
      inputRoot: config.inputRoot,
      objectRoot: config.objectRoot,
      containerPrefix: config.containerPrefix,
    });
  }

  startPromise ??= runtimeStore.start();
  await startPromise;

  return runtimeStore;
}

export function resolveRuntimeObjectPath(objectId: string): string {
  const config = loadRuntimeConfig();
  const resolvedRoot = path.resolve(config.objectRoot);
  const resolvedPath = path.resolve(resolvedRoot, objectId);

  if (resolvedPath !== resolvedRoot && !resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`object id escapes runtime object root: ${objectId}`);
  }

  return resolvedPath;
}
