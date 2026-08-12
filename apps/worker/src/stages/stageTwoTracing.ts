import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { resolveWorkspacePath } from "@tracer/config";
import type { StageContext, StageResult } from "../orchestration/stageRunner.js";
import { resolveRuntimeObjectPath, runUserCode } from "../runtime/sandboxExecutionWorker.js";

type ArtifactKind =
  | "static_json"
  | "static_tree_svg"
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
  executionSourceObjectId: string;
  executionSourceCpp: string;
  inputObjectId: string;
  inputCppStdin: string;
  astDumpObjectId: string;
  astDump: string;
  staticJsonObjectId: string;
  staticJson: string;
  staticTreeSvgObjectId: string;
  staticTreeSvg: string;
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
    await ensureReadable(paths.executionSourceCpp);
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
      timeoutSeconds: Number(process.env.STAGE_TWO_TIMEOUT_SECONDS ?? 40),
      compileTimeoutSeconds: Number(process.env.CPP_COMPILE_TIMEOUT_SECONDS ?? 60),
    });
    const executionFailure = await classifyStageTwoExecutionFailure(execution);
    if (executionFailure) {
      return executionFailure;
    }

    await writeStaticTreeSvg(paths, execution.stderrObjectId);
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

export function classifyStageTwoExecutionFailure(
  result: {
    phase: "compile" | "run";
    exitCode: number;
    timedOut: boolean;
    stderrObjectId?: string;
  },
): Promise<StageResult | null> {
  return classifyStageTwoExecutionFailureInternal(result);
}

async function classifyStageTwoExecutionFailureInternal(
  result: {
    phase: "compile" | "run";
    exitCode: number;
    timedOut: boolean;
    stderrObjectId?: string;
  },
): Promise<StageResult | null> {
  if (result.timedOut) {
    return {
      ok: false,
      status: "timed_out",
      retryable: false,
      error: "stage two traced execution timed out",
    };
  }

  if (result.phase === "compile" && result.exitCode !== 0) {
    const compileError = result.stderrObjectId
      ? await readCompilerError(result.stderrObjectId)
      : "";

    return {
      ok: false,
      status: "code_error_s2",
      retryable: false,
      error: compileError || "stage two traced code failed during compile",
    };
  }

  return null;
}

function resolveStageTwoPaths(
  jobId: string,
  originalCodeObjectId?: string | null,
  inputObjectId?: string | null,
): StageTwoPaths {
  const stageTwoObjectPrefix = `${jobId}/s2`;
  const jobDir = resolveRuntimeObjectPath(stageTwoObjectPrefix);
  const sourceObjectId = originalCodeObjectId ?? `${jobId}/original.cpp`;
  const executionSourceObjectId = `${jobId}/execution.cpp`;
  const resolvedInputObjectId = inputObjectId ?? `${jobId}/input.txt`;

  return {
    jobDir,
    sourceObjectId,
    sourceCpp: resolveRuntimeObjectPath(sourceObjectId),
    executionSourceObjectId,
    executionSourceCpp: resolveRuntimeObjectPath(executionSourceObjectId),
    inputObjectId: resolvedInputObjectId,
    inputCppStdin: resolveRuntimeObjectPath(resolvedInputObjectId),
    astDumpObjectId: `${stageTwoObjectPrefix}/ast.dump.txt`,
    astDump: path.join(jobDir, "ast.dump.txt"),
    staticJsonObjectId: `${stageTwoObjectPrefix}/static.json`,
    staticJson: path.join(jobDir, "static.json"),
    staticTreeSvgObjectId: `${stageTwoObjectPrefix}/static-tree.svg`,
    staticTreeSvg: path.join(jobDir, "static-tree.svg"),
    traceRuntimeHeader: path.join(jobDir, "trace_runtime.hpp"),
    tracedCppObjectId: `${stageTwoObjectPrefix}/traced.cpp`,
    tracedCpp: path.join(jobDir, "traced.cpp"),
    outputObjectId: `${stageTwoObjectPrefix}/traced-run`,
  };
}

async function generateAstDump(paths: StageTwoPaths): Promise<void> {
  const compiler = process.env.CPP_AST_COMPILER ?? "clang++";
  const standard = process.env.CPP_STANDARD ?? "c++20";

  const result = await runCommandAllowFailure(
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

  await writeFile(
    paths.astDump,
    result.exitCode === 0
      ? result.stdout
      : `${result.stdout}\n${result.stderr}`.trimStart(),
    "utf8",
  );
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
      paths.executionSourceCpp,
      "--",
      `-std=${standard}`,
      `-I${paths.jobDir}`,
      `-I${path.dirname(paths.executionSourceCpp)}`,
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
    await artifactRef(
      "static_tree_svg",
      paths.staticTreeSvgObjectId,
      paths.staticTreeSvg,
      "image/svg+xml",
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

async function writeStaticTreeSvg(paths: StageTwoPaths, traceObjectId?: string): Promise<void> {
  if (!traceObjectId) {
    return;
  }

  const traceSource = await readFile(resolveRuntimeObjectPath(traceObjectId), "utf8");
  const events = parseTraceEvents(traceSource);
  const svg = renderCallTreeSvg(events);
  await writeFile(paths.staticTreeSvg, svg, "utf8");
}

type TraceEvent = {
  sequence: number;
  event: string;
  [key: string]: unknown;
};

type TreeNode = {
  callId: number;
  parentCallId: number;
  depth: number;
  label: string;
  params: string[];
  returnExpression?: string;
  children: TreeNode[];
  x: number;
  y: number;
};

function parseTraceEvents(source: string): TraceEvent[] {
  return source
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as TraceEvent)
    .filter((event) => typeof event.sequence === "number" && typeof event.event === "string")
    .sort((a, b) => a.sequence - b.sequence);
}

function renderCallTreeSvg(events: TraceEvent[]): string {
  const nodesById = new Map<number, TreeNode>();

  for (const event of events) {
    if (event.event !== "call_enter" || typeof event.callId !== "number") {
      continue;
    }

    nodesById.set(event.callId, {
      callId: event.callId,
      parentCallId: typeof event.parentCallId === "number" ? event.parentCallId : 0,
      depth: typeof event.depth === "number" ? event.depth : 0,
      label: functionLabel(event),
      params: [],
      children: [],
      x: 0,
      y: 0,
    });
  }

  for (const event of events) {
    if (event.event === "function_param" && typeof event.callId === "number") {
      const node = nodesById.get(event.callId);
      if (node) {
        const name = typeof event.name === "string" ? event.name : "param";
        node.params.push(`${name}`);
      }
    }

    if (event.event === "return_value" && typeof event.callId === "number") {
      const node = nodesById.get(event.callId);
      if (node && typeof event.expression === "string") {
        node.returnExpression = event.expression;
      }
    }
  }

  const roots: TreeNode[] = [];
  for (const node of nodesById.values()) {
    const parent = nodesById.get(node.parentCallId);
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  for (const node of nodesById.values()) {
    node.children.sort((a, b) => a.callId - b.callId);
  }

  const visibleRoots = roots.sort((a, b) => a.callId - b.callId);
  const leafCursor = { value: 0 };
  for (const root of visibleRoots) {
    layoutTree(root, leafCursor);
  }

  const nodes = [...nodesById.values()];
  const maxX = Math.max(1, ...nodes.map((node) => node.x));
  const maxY = Math.max(1, ...nodes.map((node) => node.y));
  const width = Math.max(900, maxX + 260);
  const height = Math.max(520, maxY + 190);
  const edges = nodes.flatMap((node) => node.children.map((child) => ({ parent: node, child })));
  const palette = ["#2563eb", "#f59e0b", "#ef4444", "#8b5cf6", "#0891b2", "#16a34a"];

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#fbfcfe"/>
  <text x="${width / 2}" y="38" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="28" font-weight="800" fill="#10202e">Formula-only recursion tree</text>
  <text x="${width / 2}" y="66" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="14" font-weight="700" fill="#52697b">Function calls and parameters from the execution trace</text>
  ${edges.map(({ parent, child }) => renderEdge(parent, child)).join("\n  ")}
  ${nodes.map((node) => renderNode(node, palette[node.depth % palette.length]!)).join("\n  ")}
</svg>
`;
}

function layoutTree(node: TreeNode, leafCursor: { value: number }): void {
  const horizontalGap = 230;
  const verticalGap = 145;
  const originX = 120;
  const originY = 120;

  if (node.children.length === 0) {
    node.x = originX + leafCursor.value * horizontalGap;
    leafCursor.value += 1;
  } else {
    for (const child of node.children) {
      layoutTree(child, leafCursor);
    }
    node.x = (node.children[0]!.x + node.children[node.children.length - 1]!.x) / 2;
  }

  node.y = originY + node.depth * verticalGap;
}

function renderEdge(parent: TreeNode, child: TreeNode): string {
  return `<path d="M ${parent.x} ${parent.y + 46} C ${parent.x} ${parent.y + 88}, ${child.x} ${child.y - 88}, ${child.x} ${child.y - 46}" fill="none" stroke="#9aaabd" stroke-width="1.6"/>`;
}

function renderNode(node: TreeNode, color: string): string {
  const width = Math.max(150, Math.min(240, 120 + Math.max(node.label.length, ...node.params.map((param) => param.length)) * 6));
  const height = node.returnExpression ? 104 : node.params.length > 0 ? 92 : 70;
  const x = node.x - width / 2;
  const y = node.y - height / 2;
  const params = node.params.length > 0 ? node.params.join(", ") : "no params";
  const returnLine = node.returnExpression ? `<text x="${node.x}" y="${y + 78}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="12" font-weight="700" fill="#476274">returns ${escapeXml(node.returnExpression)}</text>` : "";

  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="#ffffff" stroke="${color}" stroke-width="2"/>
  <text x="${node.x}" y="${y + 28}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="16" font-weight="800" fill="#10202e">${escapeXml(node.label)}</text>
  <text x="${node.x}" y="${y + 52}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="12" font-weight="700" fill="#52697b">${escapeXml(params)}</text>
  ${returnLine}`;
}

function functionLabel(event: TraceEvent): string {
  const name = typeof event.function === "string" ? event.function : `call ${event.callId}`;
  if (name.startsWith("lambda@")) {
    return "lambda";
  }

  return name;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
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
  const completed = await runCommandAllowFailure(command, args, cwd);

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

async function runCommandAllowFailure(
  command: string,
  args: string[],
  cwd: string,
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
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

  return completed;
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

async function readCompilerError(stderrObjectId: string): Promise<string> {
  try {
    return (await readFile(resolveRuntimeObjectPath(stderrObjectId), "utf8")).trim();
  } catch {
    return "";
  }
}
