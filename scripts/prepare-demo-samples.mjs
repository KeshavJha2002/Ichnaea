import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const demoSourceRoot = path.join(root, "demo");
const publicDemoRoot = path.join(root, "apps", "frontend", "public", "demo-samples");
const tracerRoot = path.join(root, "tools", "cpp-tracer", "build");
const traceRewriter = path.join(tracerRoot, "trace-rewriter");
const traceRuntimeHeader = path.join(tracerRoot, "trace_runtime.hpp");

const samples = [
  {
    id: "balanced-bst",
    title: "Balanced BST",
    description: "Builds a height-balanced binary-search tree from sorted values, then recursively sums the tree.",
    source: "buildBalancedBST.cpp",
  },
  {
    id: "karatsuba",
    title: "Karatsuba Multiplication",
    description: "Multiplies two integers through divide-and-conquer recursive subproblems.",
    source: "karatsuba_multiplication.cpp",
  },
  {
    id: "minimax",
    title: "Minimax Tree",
    description: "Evaluates a small game tree with recursive minimax and alpha-beta pruning.",
    source: "minMaxTree.cpp",
  },
];

await fs.rm(publicDemoRoot, { recursive: true, force: true });
await fs.mkdir(publicDemoRoot, { recursive: true });

const manifest = [];
for (const sample of samples) {
  const sampleDir = path.join(publicDemoRoot, sample.id);
  const workDir = path.join(root, ".runtime", "demo-build", sample.id);
  const sourcePath = path.join(demoSourceRoot, sample.source);
  const publicSourcePath = path.join(sampleDir, "source.cpp");
  const tracedCppPath = path.join(workDir, "traced.cpp");
  const staticJsonPath = path.join(sampleDir, "static.json");
  const traceJsonlPath = path.join(sampleDir, "trace.jsonl");
  const staticTreeSvgPath = path.join(sampleDir, "static-tree.svg");

  await fs.mkdir(sampleDir, { recursive: true });
  await fs.rm(workDir, { recursive: true, force: true });
  await fs.mkdir(workDir, { recursive: true });

  const source = await fs.readFile(sourcePath, "utf8");
  await fs.writeFile(publicSourcePath, source, "utf8");
  await fs.copyFile(traceRuntimeHeader, path.join(workDir, "trace_runtime.hpp"));

  const astDump = await run("clang++", ["-std=c++20", "-Xclang", "-ast-dump", "-fsyntax-only", sourcePath], workDir);

  await run(
    traceRewriter,
    [
      "-o",
      tracedCppPath,
      "-trace-runtime-header",
      "trace_runtime.hpp",
      sourcePath,
      "--",
      "-std=c++20",
      `-I${workDir}`,
      `-I${path.dirname(sourcePath)}`,
    ],
    workDir,
  );

  const executablePath = path.join(workDir, "program");
  await run("g++", ["-std=c++20", "-O2", "-pipe", tracedCppPath, "-o", executablePath], workDir);
  const execution = await run(executablePath, [], workDir, { allowNonZeroExit: true, timeoutMs: 40_000 });
  await fs.writeFile(traceJsonlPath, execution.stderr, "utf8");

  const events = parseTraceEvents(execution.stderr);
  const staticJson = {
    schemaVersion: 1,
    demo: true,
    sampleId: sample.id,
    title: sample.title,
    language: "cpp",
    generatedAt: new Date().toISOString(),
    source: {
      objectId: `demo-samples/${sample.id}/source.cpp`,
      byteLength: Buffer.byteLength(source),
      sha256: sha256(source),
    },
    trace: {
      objectId: `demo-samples/${sample.id}/trace.jsonl`,
      eventCount: events.length,
      byteLength: Buffer.byteLength(execution.stderr),
      sha256: sha256(execution.stderr),
    },
    ast: {
      byteLength: Buffer.byteLength(astDump.stdout),
      sha256: sha256(astDump.stdout),
      stored: false,
    },
    output: {
      exitCode: execution.exitCode,
      stdout: execution.stdout,
    },
  };
  await fs.writeFile(staticJsonPath, `${JSON.stringify(staticJson, null, 2)}\n`, "utf8");
  await fs.writeFile(staticTreeSvgPath, renderCallTreeSvg(events, sample.title), "utf8");

  manifest.push({
    id: sample.id,
    title: sample.title,
    description: sample.description,
    sourcePath: `/demo-samples/${sample.id}/source.cpp`,
    staticJsonPath: `/demo-samples/${sample.id}/static.json`,
    traceJsonlPath: `/demo-samples/${sample.id}/trace.jsonl`,
    staticTreeSvgPath: `/demo-samples/${sample.id}/static-tree.svg`,
    eventCount: events.length,
    exitCode: execution.exitCode,
  });
}

await fs.writeFile(
  path.join(publicDemoRoot, "manifest.json"),
  `${JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), samples: manifest }, null, 2)}\n`,
  "utf8",
);

console.log(`Prepared ${manifest.length} demo samples in ${path.relative(root, publicDemoRoot)}`);

function run(command, args, cwd, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${command} timed out after ${options.timeoutMs}ms`));
    }, options.timeoutMs ?? 60_000);

    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (exitCode, signal) => {
      clearTimeout(timer);
      const result = {
        exitCode: exitCode ?? 128,
        signal,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      };
      if (!options.allowNonZeroExit && result.exitCode !== 0) {
        reject(new Error(`${command} ${args.join(" ")} failed with exit code ${result.exitCode}: ${result.stderr}`));
        return;
      }
      resolve(result);
    });
  });
}

function parseTraceEvents(source) {
  return source
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((event) => typeof event.sequence === "number" && typeof event.event === "string")
    .sort((a, b) => a.sequence - b.sequence);
}

function renderCallTreeSvg(events, title) {
  const nodesById = new Map();
  for (const event of events) {
    if (event.event !== "call_enter" || typeof event.callId !== "number") {
      continue;
    }
    nodesById.set(event.callId, {
      callId: event.callId,
      parentCallId: typeof event.parentCallId === "number" ? event.parentCallId : 0,
      depth: typeof event.depth === "number" ? event.depth : 0,
      label: typeof event.function === "string" ? event.function : `call ${event.callId}`,
      params: [],
      returnExpression: undefined,
      children: [],
      x: 0,
      y: 0,
    });
  }

  for (const event of events) {
    if (event.event === "function_param" && typeof event.callId === "number") {
      const node = nodesById.get(event.callId);
      if (node) {
        node.params.push(typeof event.name === "string" ? event.name : "param");
      }
    }
    if (event.event === "return_value" && typeof event.callId === "number") {
      const node = nodesById.get(event.callId);
      if (node && typeof event.expression === "string") {
        node.returnExpression = event.expression;
      }
    }
  }

  const roots = [];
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

  const cursor = { value: 0 };
  for (const rootNode of roots.sort((a, b) => a.callId - b.callId)) {
    layoutTree(rootNode, cursor);
  }

  const nodes = [...nodesById.values()];
  const maxX = Math.max(1, ...nodes.map((node) => node.x));
  const maxY = Math.max(1, ...nodes.map((node) => node.y));
  const width = Math.max(960, maxX + 260);
  const height = Math.max(540, maxY + 180);
  const edges = nodes.flatMap((node) => node.children.map((child) => ({ parent: node, child })));
  const colors = ["#2563eb", "#f59e0b", "#ef4444", "#8b5cf6", "#0891b2", "#16a34a"];

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#fbfcfe"/>
  <text x="${width / 2}" y="38" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="28" font-weight="800" fill="#10202e">${escapeXml(title)}</text>
  <text x="${width / 2}" y="66" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="14" font-weight="700" fill="#52697b">Function calls and parameters from a precomputed trace</text>
  ${edges.map(({ parent, child }) => renderEdge(parent, child)).join("\n  ")}
  ${nodes.map((node) => renderNode(node, colors[node.depth % colors.length])).join("\n  ")}
</svg>
`;
}

function layoutTree(node, cursor) {
  const horizontalGap = 230;
  const verticalGap = 145;
  const originX = 120;
  const originY = 120;

  if (node.children.length === 0) {
    node.x = originX + cursor.value * horizontalGap;
    cursor.value += 1;
  } else {
    for (const child of node.children) {
      layoutTree(child, cursor);
    }
    node.x = (node.children[0].x + node.children[node.children.length - 1].x) / 2;
  }
  node.y = originY + node.depth * verticalGap;
}

function renderEdge(parent, child) {
  return `<path d="M ${parent.x} ${parent.y + 46} C ${parent.x} ${parent.y + 88}, ${child.x} ${child.y - 88}, ${child.x} ${child.y - 46}" fill="none" stroke="#9aaabd" stroke-width="1.6"/>`;
}

function renderNode(node, color) {
  const params = node.params.length > 0 ? node.params.join(", ") : "no params";
  const maxText = Math.max(node.label.length, params.length);
  const width = Math.max(150, Math.min(260, 120 + maxText * 6));
  const height = node.returnExpression ? 104 : node.params.length > 0 ? 92 : 70;
  const x = node.x - width / 2;
  const y = node.y - height / 2;
  const returnLine = node.returnExpression
    ? `<text x="${node.x}" y="${y + 78}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="12" font-weight="700" fill="#476274">returns ${escapeXml(node.returnExpression)}</text>`
    : "";

  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="#ffffff" stroke="${color}" stroke-width="2"/>
  <text x="${node.x}" y="${y + 28}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="16" font-weight="800" fill="#10202e">${escapeXml(node.label)}</text>
  <text x="${node.x}" y="${y + 52}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="12" font-weight="700" fill="#52697b">${escapeXml(params)}</text>
  ${returnLine}`;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
