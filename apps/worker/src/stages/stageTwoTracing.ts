import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { resolveWorkspacePath } from "@tracer/config";
import type { StageContext, StageResult } from "../orchestration/stageRunner.js";
import { resolveRuntimeObjectPath, runUserCode } from "../runtime/sandboxExecutionWorker.js";

type ArtifactKind =
  | "static_json"
  | "trace_jsonl"
  | "instrumented_cpp"
  | "runtime_stdout";

type ArtifactRef = {
  kind: ArtifactKind;
  objectId: string;
  byteLength?: number;
  contentType?: string;
  sha256?: string;
};

type StageTwoPaths = {
  jobDir: string;
  sourceObjectId: string;
  sourceCpp: string;
  inputObjectId: string;
  inputCppStdin: string;
  astDumpObjectId: string;
  astDump: string;
  staticJsonObjectId: string;
  staticJson: string;
  traceRuntimeHeader: string;
  tracedCppObjectId: string;
  tracedCpp: string;
  outputObjectId: string;
};

const defaultCppTracerRoot =
  resolveWorkspacePath(process.env.CPP_TRACER_ROOT ?? "tools/cpp-tracer/build");
const defaultTraceRuntimeHeader = path.join(defaultCppTracerRoot, "trace_runtime.hpp");
const defaultTraceRewriter = path.join(defaultCppTracerRoot, "trace-rewriter");

export async function runStageTwo(context: StageContext): Promise<StageResult> {
  const paths = resolveStageTwoPaths(
    context.jobId,
    context.originalCodeObjectId,
    context.inputObjectId,
  );

  try {
    await ensureReadable(paths.sourceCpp);
    await mkdir(paths.jobDir, { recursive: true });
    await generateAstDump(paths);
    await writeStaticJson(context, paths);
    await prepareTraceRuntimeHeader(paths);
    await generateTracedCpp(paths);

    const execution = await runUserCode({
      jobId: context.jobId,
      mode: "traced",
      sourcePath: paths.tracedCpp,
      inputPath: paths.inputCppStdin,
      outputObjectId: paths.outputObjectId,
      timeoutSeconds: Number(process.env.STAGE_TWO_TIMEOUT_SECONDS ?? 4),
      compileTimeoutSeconds: Number(process.env.CPP_COMPILE_TIMEOUT_SECONDS ?? 60),
    });
    const artifacts = await buildArtifactMap(paths, execution);

    return {
      ok: true,
      nextStatus: "completed",
      artifacts,
    };
  } catch (error) {
    return {
      ok: false,
      status: "instrument_error_s2",
      retryable: false,
      error: error instanceof Error ? error.message : "unknown stage two error",
    };
  }
}

function resolveStageTwoPaths(
  jobId: string,
  originalCodeObjectId?: string | null,
  inputObjectId?: string | null,
): StageTwoPaths {
  const stageTwoObjectPrefix = `${jobId}/s2`;
  const jobDir = resolveRuntimeObjectPath(stageTwoObjectPrefix);
  const sourceObjectId = originalCodeObjectId ?? `${jobId}/original.cpp`;
  const resolvedInputObjectId = inputObjectId ?? `${jobId}/input.txt`;

  return {
    jobDir,
    sourceObjectId,
    sourceCpp: resolveRuntimeObjectPath(sourceObjectId),
    inputObjectId: resolvedInputObjectId,
    inputCppStdin: resolveRuntimeObjectPath(resolvedInputObjectId),
    astDumpObjectId: `${stageTwoObjectPrefix}/ast.dump.txt`,
    astDump: path.join(jobDir, "ast.dump.txt"),
    staticJsonObjectId: `${stageTwoObjectPrefix}/static.json`,
    staticJson: path.join(jobDir, "static.json"),
    traceRuntimeHeader: path.join(jobDir, "trace_runtime.hpp"),
    tracedCppObjectId: `${stageTwoObjectPrefix}/traced.cpp`,
    tracedCpp: path.join(jobDir, "traced.cpp"),
    outputObjectId: `${stageTwoObjectPrefix}/traced-run`,
  };
}

async function generateAstDump(paths: StageTwoPaths): Promise<void> {
  const compiler = process.env.CPP_AST_COMPILER ?? "clang++";
  const standard = process.env.CPP_STANDARD ?? "c++20";

  const result = await runCommand(
    compiler,
    [
      `-std=${standard}`,
      "-Xclang",
      "-ast-dump",
      "-fsyntax-only",
      paths.sourceCpp,
    ],
    paths.jobDir,
  );

  await writeFile(paths.astDump, result.stdout, "utf8");
}

async function writeStaticJson(
  context: StageContext,
  paths: StageTwoPaths,
): Promise<void> {
  const astDump = await readFile(paths.astDump, "utf8");
  const source = await readFile(paths.sourceCpp, "utf8");
  const input = await readFile(paths.inputCppStdin, "utf8");
  const staticModel = {
    schemaVersion: 1,
    jobId: context.jobId,
    language: "cpp",
    generatedAt: new Date().toISOString(),
    source: {
      objectId: paths.sourceObjectId,
      byteLength: Buffer.byteLength(source),
      sha256: sha256(source),
    },
    input: {
      objectId: paths.inputObjectId,
      byteLength: Buffer.byteLength(input),
      sha256: sha256(input),
    },
    ast: {
      objectId: paths.astDumpObjectId,
      byteLength: Buffer.byteLength(astDump),
      sha256: sha256(astDump),
    },
  };

  await writeFile(paths.staticJson, `${JSON.stringify(staticModel, null, 2)}\n`, "utf8");
}

async function prepareTraceRuntimeHeader(paths: StageTwoPaths): Promise<void> {
  const headerSource =
    process.env.CPP_TRACE_RUNTIME_HEADER_PATH
      ? resolveWorkspacePath(process.env.CPP_TRACE_RUNTIME_HEADER_PATH)
      : defaultTraceRuntimeHeader;
  await ensureReadable(headerSource);
  await copyFile(headerSource, paths.traceRuntimeHeader);
}

async function generateTracedCpp(paths: StageTwoPaths): Promise<void> {
  const rewriter = process.env.CPP_TRACE_REWRITER_PATH
    ? resolveWorkspacePath(process.env.CPP_TRACE_REWRITER_PATH)
    : defaultTraceRewriter;
  await ensureReadable(rewriter);

  const standard = process.env.CPP_STANDARD ?? "c++20";
  await runCommand(
    rewriter,
    [
      "-o",
      paths.tracedCpp,
      "-trace-runtime-header",
      "trace_runtime.hpp",
      paths.sourceCpp,
      "--",
      `-std=${standard}`,
      `-I${paths.jobDir}`,
      `-I${path.dirname(paths.sourceCpp)}`,
    ],
    paths.jobDir,
  );
}

async function buildArtifactMap(
  paths: StageTwoPaths,
  execution: { stdoutObjectId?: string; stderrObjectId?: string },
): Promise<Record<string, string>> {
  const refs: ArtifactRef[] = [
    await artifactRef(
      "static_json",
      paths.staticJsonObjectId,
      paths.staticJson,
      "application/json",
    ),
    await artifactRef(
      "instrumented_cpp",
      paths.tracedCppObjectId,
      paths.tracedCpp,
      "text/x-c++src",
    ),
  ];

  if (execution.stderrObjectId) {
    refs.push({
      kind: "trace_jsonl",
      objectId: execution.stderrObjectId,
      contentType: "application/x-ndjson",
    });
  }

  if (execution.stdoutObjectId) {
    refs.push({ kind: "runtime_stdout", objectId: execution.stdoutObjectId });
  }

  return Object.fromEntries(refs.map((ref) => [ref.kind, ref.objectId]));
}

async function artifactRef(
  kind: ArtifactKind,
  objectId: string,
  filePath: string,
  contentType: string,
): Promise<ArtifactRef> {
  const content = await readFile(filePath);
  return {
    kind,
    objectId,
    byteLength: content.byteLength,
    contentType,
    sha256: sha256(content),
  };
}

async function runCommand(
  command: string,
  args: string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string }> {
  const completed = await new Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
  }>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (exitCode) => {
      resolve({
        exitCode,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
  });

  if (completed.exitCode !== 0) {
    throw new Error(
      `${command} failed with exit code ${completed.exitCode}: ${completed.stderr.trim()}`,
    );
  }

  return {
    stdout: completed.stdout,
    stderr: completed.stderr,
  };
}

async function ensureReadable(filePath: string): Promise<void> {
  try {
    await access(filePath);
  } catch (error) {
    throw new Error(`required file is not readable: ${filePath}`, { cause: error });
  }
}

function sha256(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex");
}
