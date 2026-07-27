import path from "node:path";
import { fileURLToPath } from "node:url";

export type RuntimeConfig = {
  imageName: string;
  poolSize: number;
  memoryLimit: string;
  inputRoot: string;
  objectRoot: string;
  containerPrefix: string;
};

const workspaceRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);

export function resolveWorkspacePath(value: string): string {
  return path.isAbsolute(value) ? value : path.resolve(workspaceRoot, value);
}

export function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  return {
    imageName: env.RUNTIME_IMAGE_NAME ?? "tracer-cpp-runtime:local",
    poolSize: readNumber(env.RUNTIME_POOL_SIZE, 6),
    memoryLimit: env.RUNTIME_MEMORY_LIMIT ?? "512m",
    inputRoot: resolveWorkspacePath(env.RUNTIME_INPUT_ROOT ?? ".runtime/input"),
    objectRoot: resolveWorkspacePath(env.RUNTIME_OBJECT_ROOT ?? ".runtime/objects"),
    containerPrefix: env.RUNTIME_CONTAINER_PREFIX ?? "tracer-cpp-runtime",
  };
}

function readNumber(value: string | undefined, fallback: number): number {
  if (value === undefined || value.length === 0) {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`invalid positive integer config value: ${value}`);
  }

  return parsed;
}
