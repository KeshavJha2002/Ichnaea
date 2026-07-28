import { createPostgresPool, getJobBySignedPublicId } from "@tracer/job-store";

import { verifySignedPublicJobId } from "../security/publicJobId.js";
import { readJobArtifact } from "./jobArtifactService.js";

const pool = createPostgresPool();

const TERMINAL_STATUSES = new Set([
  "code_error_s1",
  "infra_failed_s1",
  "instrument_error_s2",
  "code_error_s2",
  "infra_failed_s2",
  "completed",
  "timed_out",
  "purged",
]);

export type JobResultResponse =
  | {
      job_id: string;
      status: string;
      terminal: false;
    }
  | {
      job_id: string;
      status: "completed";
      terminal: true;
      static_json: string;
      trace_jsonl: string;
      static_tree_svg: string | null;
    }
  | {
      job_id: string;
      status: string;
      terminal: true;
      error: unknown;
    };

export async function getJobResult(signedJobId: string): Promise<JobResultResponse> {
  if (!verifySignedPublicJobId(signedJobId)) {
    throw new Error("invalid signed job id");
  }

  const job = await getJobBySignedPublicId(pool, signedJobId);
  if (!job) {
    throw new Error("job not found");
  }

  if (!TERMINAL_STATUSES.has(job.status)) {
    return {
      job_id: job.signedPublicJobId,
      status: job.status,
      terminal: false,
    };
  }

  if (job.status !== "completed") {
    return {
      job_id: job.signedPublicJobId,
      status: job.status,
      terminal: true,
      error: job.error,
    };
  }

  const [staticJson, traceJsonl, staticTreeSvg] = await Promise.all([
    readJobArtifact(signedJobId, "static_json"),
    readJobArtifact(signedJobId, "trace_jsonl"),
    readOptionalJobArtifact(signedJobId, "static_tree_svg"),
  ]);

  return {
    job_id: job.signedPublicJobId,
    status: "completed",
    terminal: true,
    static_json: staticJson.body.toString("utf8"),
    trace_jsonl: traceJsonl.body.toString("utf8"),
    static_tree_svg: staticTreeSvg?.body.toString("utf8") ?? null,
  };
}

async function readOptionalJobArtifact(
  signedJobId: string,
  kind: "static_tree_svg",
): Promise<{ body: Buffer } | null> {
  try {
    return await readJobArtifact(signedJobId, kind);
  } catch {
    return null;
  }
}
