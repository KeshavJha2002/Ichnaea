import fs from "node:fs/promises";
import path from "node:path";

import { docker, type DockerCommandResult } from "./dockerCli.js";
import type {
  RunCppRequest,
  RunCppResult,
  RuntimeLease,
  RuntimeRecord,
  RuntimeStoreSnapshot,
} from "./types.js";

export type DockerRunner = (args: string[]) => Promise<DockerCommandResult>;

export type RuntimeStoreManagerOptions = {
  imageName: string;
  poolSize: number;
  memoryLimit: string;
  inputRoot: string;
  objectRoot: string;
  containerPrefix: string;
  dockerRunner?: DockerRunner;
};

export class RuntimeStoreManager {
  private readonly runtimes = new Map<string, RuntimeRecord>();
  private readonly dockerRunner: DockerRunner;

  constructor(private readonly options: RuntimeStoreManagerOptions) {
    this.dockerRunner = options.dockerRunner ?? docker;
  }

  list(): RuntimeRecord[] {
    return [...this.runtimes.values()].map((runtime) => ({ ...runtime }));
  }

  get(runtimeId: string): RuntimeRecord | undefined {
    const runtime = this.runtimes.get(runtimeId);
    return runtime ? { ...runtime } : undefined;
  }

  snapshot(): RuntimeStoreSnapshot {
    const runtimes = this.list();

    return {
      runtimes,
      idleCount: runtimes.filter((runtime) => runtime.status === "idle").length,
      busyCount: runtimes.filter((runtime) => runtime.status === "busy").length,
      unhealthyCount: runtimes.filter((runtime) => runtime.status === "unhealthy").length,
    };
  }

  async start(): Promise<void> {
    if (this.runtimes.size > 0) {
      return;
    }

    await fs.mkdir(this.options.inputRoot, { recursive: true });
    await fs.mkdir(this.options.objectRoot, { recursive: true });

    for (let index = 0; index < this.options.poolSize; index += 1) {
      const runtimeId = `runtime-${index + 1}`;
      const containerName = `${this.options.containerPrefix}-${index + 1}`;

      await this.dockerRunner(["rm", "-f", containerName]).catch(() => undefined);

      const { stdout } = await this.dockerRunner([
        "run",
        "-d",
        "--name",
        containerName,
        "--network",
        "none",
        "--memory",
        this.options.memoryLimit,
        "--memory-swap",
        this.options.memoryLimit,
        "--pids-limit",
        "64",
        "--read-only",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,size=32m,uid=1000,gid=1000",
        "--tmpfs",
        "/workspace:rw,exec,nosuid,size=64m,uid=1000,gid=1000",
        "-v",
        `${path.resolve(this.options.inputRoot)}:/input:ro`,
        "-v",
        `${path.resolve(this.options.objectRoot)}:/objects`,
        this.options.imageName,
      ]);

      this.runtimes.set(runtimeId, {
        runtimeId,
        containerId: stdout.trim(),
        containerName,
        status: "idle",
      });
    }
  }

  async stop(): Promise<void> {
    await Promise.all(
      [...this.runtimes.values()].map((runtime) =>
        this.dockerRunner(["rm", "-f", runtime.containerName]).catch(() => undefined),
      ),
    );

    this.runtimes.clear();
  }

  acquire(jobId: string): RuntimeLease {
    const runtime = [...this.runtimes.values()].find((item) => item.status === "idle");

    if (!runtime) {
      throw new Error("no idle runtime available");
    }

    runtime.status = "busy";
    runtime.attachedJobId = jobId;
    runtime.attachedAt = new Date();

    return {
      runtimeId: runtime.runtimeId,
      containerId: runtime.containerId,
      containerName: runtime.containerName,
    };
  }

  release(runtimeId: string): void {
    const runtime = this.runtimes.get(runtimeId);
    if (!runtime || runtime.status === "unhealthy") {
      return;
    }

    runtime.status = "idle";
    delete runtime.attachedJobId;
    delete runtime.attachedAt;
  }

  markUnhealthy(runtimeId: string): void {
    const runtime = this.runtimes.get(runtimeId);
    if (!runtime) {
      return;
    }

    runtime.status = "unhealthy";
    delete runtime.attachedJobId;
    delete runtime.attachedAt;
  }

  async runWithRuntime(request: RunCppRequest): Promise<RunCppResult> {
    const lease = this.acquire(request.jobId);

    try {
      return await this.runCpp(lease, request);
    } catch (error) {
      this.markUnhealthy(lease.runtimeId);
      throw error;
    } finally {
      this.release(lease.runtimeId);
    }
  }

  async runCpp(lease: RuntimeLease, request: RunCppRequest): Promise<RunCppResult> {
    const jobInputDir = path.join(this.options.inputRoot, request.jobId);
    await fs.mkdir(jobInputDir, { recursive: true });
    await fs.copyFile(request.sourcePath, path.join(jobInputDir, "main.cpp"));
    if (request.inputPath) {
      await fs.copyFile(request.inputPath, path.join(jobInputDir, "stdin.txt"));
    }
    await copyOptionalSiblingFile(
      request.sourcePath,
      "trace_runtime.hpp",
      path.join(jobInputDir, "trace_runtime.hpp"),
    );

    try {
      await this.dockerRunner([
        "exec",
        "-e",
        `INPUT_FILE=/input/${request.jobId}/main.cpp`,
        "-e",
        `STDIN_FILE=/input/${request.jobId}/stdin.txt`,
        "-e",
        `OUTPUT_OBJECT_ID=${request.outputObjectId}`,
        "-e",
        `COMPILE_TIMEOUT_SECONDS=${request.compileTimeoutSeconds ?? request.timeoutSeconds}`,
        "-e",
        `TIMEOUT_SECONDS=${request.timeoutSeconds}`,
        lease.containerName,
        "/usr/local/bin/cpp-runner",
      ]);

      const resultPath = path.join(
        this.options.objectRoot,
        request.outputObjectId,
        "result.json",
      );

      return parseRunCppResult(await fs.readFile(resultPath, "utf8"));
    } finally {
      if (request.cleanupInput) {
        await fs.rm(jobInputDir, { recursive: true, force: true });
      }
    }
  }
}

function parseRunCppResult(raw: string): RunCppResult {
  const parsed = JSON.parse(raw) as Partial<RunCppResult>;

  if (parsed.phase !== "compile" && parsed.phase !== "run") {
    throw new Error("invalid runtime result: phase must be compile or run");
  }

  if (typeof parsed.exitCode !== "number") {
    throw new Error("invalid runtime result: exitCode must be a number");
  }

  if (typeof parsed.timedOut !== "boolean") {
    throw new Error("invalid runtime result: timedOut must be a boolean");
  }

  if (typeof parsed.stdoutObjectId !== "string") {
    throw new Error("invalid runtime result: stdoutObjectId must be a string");
  }

  if (typeof parsed.stderrObjectId !== "string") {
    throw new Error("invalid runtime result: stderrObjectId must be a string");
  }

  return {
    phase: parsed.phase,
    exitCode: parsed.exitCode,
    timedOut: parsed.timedOut,
    stdoutObjectId: parsed.stdoutObjectId,
    stderrObjectId: parsed.stderrObjectId,
  };
}

async function copyOptionalSiblingFile(
  sourcePath: string,
  siblingFilename: string,
  destinationPath: string,
): Promise<void> {
  const siblingPath = path.join(path.dirname(sourcePath), siblingFilename);

  try {
    await fs.copyFile(siblingPath, destinationPath);
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      return;
    }

    throw error;
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
