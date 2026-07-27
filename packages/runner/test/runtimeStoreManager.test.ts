import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStoreManager, type DockerRunner } from "../src/runtimeStoreManager.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tracer-runner-"));
  tempDirs.push(dir);
  return dir;
}

describe("RuntimeStoreManager", () => {
  it("starts an idle runtime pool", async () => {
    const commands: string[][] = [];
    const fakeDocker: DockerRunner = async (args) => {
      commands.push(args);
      return { stdout: `container-${commands.length}`, stderr: "" };
    };

    const root = await tempDir();
    const manager = new RuntimeStoreManager({
      imageName: "test-image",
      poolSize: 2,
      memoryLimit: "150m",
      inputRoot: path.join(root, "input"),
      objectRoot: path.join(root, "objects"),
      containerPrefix: "runtime-test",
      dockerRunner: fakeDocker,
    });

    await manager.start();

    expect(manager.snapshot()).toMatchObject({
      idleCount: 2,
      busyCount: 0,
      unhealthyCount: 0,
    });
    expect(manager.list()).toHaveLength(2);
  });

  it("acquires and releases a runtime", async () => {
    const fakeDocker: DockerRunner = async () => ({ stdout: "container-id", stderr: "" });
    const root = await tempDir();

    const manager = new RuntimeStoreManager({
      imageName: "test-image",
      poolSize: 1,
      memoryLimit: "150m",
      inputRoot: path.join(root, "input"),
      objectRoot: path.join(root, "objects"),
      containerPrefix: "runtime-test",
      dockerRunner: fakeDocker,
    });

    await manager.start();

    const lease = manager.acquire("job-1");
    expect(manager.get(lease.runtimeId)).toMatchObject({
      status: "busy",
      attachedJobId: "job-1",
    });

    manager.release(lease.runtimeId);

    expect(manager.get(lease.runtimeId)).toMatchObject({
      status: "idle",
    });
  });

  it("runs C++ and reads the result object", async () => {
    const root = await tempDir();
    const sourcePath = path.join(root, "main.cpp");
    const inputPath = path.join(root, "input.txt");
    const objectRoot = path.join(root, "objects");

    await fs.writeFile(sourcePath, "int main() { return 0; }");
    await fs.writeFile(inputPath, "1 2 3\n");

    const fakeDocker: DockerRunner = async (args) => {
      if (args[0] === "exec") {
        expect(args).toContain("STDIN_FILE=/input/job-1/stdin.txt");
        const outputObjectId = args
          .find((arg) => arg.startsWith("OUTPUT_OBJECT_ID="))
          ?.split("=")[1];

        if (!outputObjectId) {
          throw new Error("missing OUTPUT_OBJECT_ID");
        }

        const outputDir = path.join(objectRoot, outputObjectId);
        await fs.mkdir(outputDir, { recursive: true });
        await fs.writeFile(
          path.join(outputDir, "result.json"),
          JSON.stringify({
            phase: "run",
            exitCode: 0,
            timedOut: false,
            stdoutObjectId: `${outputObjectId}/stdout.txt`,
            stderrObjectId: `${outputObjectId}/stderr.txt`,
          }),
        );
      }

      return { stdout: "container-id", stderr: "" };
    };

    const manager = new RuntimeStoreManager({
      imageName: "test-image",
      poolSize: 1,
      memoryLimit: "150m",
      inputRoot: path.join(root, "input"),
      objectRoot,
      containerPrefix: "runtime-test",
      dockerRunner: fakeDocker,
    });

    await manager.start();

    await expect(
      manager.runWithRuntime({
        jobId: "job-1",
        sourcePath,
        inputPath,
        outputObjectId: "output-1",
        timeoutSeconds: 4,
        cleanupInput: true,
      }),
    ).resolves.toEqual({
      phase: "run",
      exitCode: 0,
      timedOut: false,
      stdoutObjectId: "output-1/stdout.txt",
      stderrObjectId: "output-1/stderr.txt",
    });

    expect(manager.snapshot()).toMatchObject({
      idleCount: 1,
      busyCount: 0,
      unhealthyCount: 0,
    });
    await expect(
      fs.access(path.join(root, "input", "job-1")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
});
