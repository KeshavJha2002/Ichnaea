import fs from "node:fs/promises";
import path from "node:path";

import { loadRuntimeConfig } from "@tracer/config";
import type { ArtifactKind } from "@tracer/core";
import { createPostgresPool, getJobBySignedPublicId } from "@tracer/job-store";

import { verifySignedPublicJobId } from "../security/publicJobId.js";

const pool = createPostgresPool();

export type JobArtifactContent = {
  objectId: string;
  contentType: string;
  body: Buffer;
};

export async function readJobArtifact(
  signedJobId: string,
  kind: ArtifactKind,
): Promise<JobArtifactContent> {
  if (!verifySignedPublicJobId(signedJobId)) {
    throw new Error("invalid signed job id");
  }

  const job = await getJobBySignedPublicId(pool, signedJobId);
  if (!job) {
    throw new Error("job not found");
  }

  const artifact = job.artifactManifest?.artifacts.find((item) => item.kind === kind);
  if (!artifact) {
    throw new Error("artifact not found");
  }

  return {
    objectId: artifact.objectId,
    contentType: artifact.contentType ?? contentTypeForKind(kind),
    body: await fs.readFile(resolveRuntimeObjectPath(artifact.objectId)),
  };
}

function resolveRuntimeObjectPath(objectId: string): string {
  const config = loadRuntimeConfig();
  const resolvedRoot = path.resolve(config.objectRoot);
  const resolvedPath = path.resolve(resolvedRoot, objectId);

  if (resolvedPath !== resolvedRoot && !resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`object id escapes runtime object root: ${objectId}`);
  }

  return resolvedPath;
}

function contentTypeForKind(kind: ArtifactKind): string {
  if (kind === "static_json") {
    return "application/json";
  }

  if (kind === "trace_jsonl") {
    return "application/x-ndjson";
  }

  if (kind === "static_tree_svg") {
    return "image/svg+xml";
  }

  if (kind === "instrumented_cpp" || kind === "original_cpp" || kind === "normalized_cpp") {
    return "text/x-c++src";
  }

  if (kind === "error_json") {
    return "application/json";
  }

  return "text/plain";
}
