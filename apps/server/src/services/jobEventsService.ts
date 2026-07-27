import type { ArtifactRef } from "@tracer/core";
import { createPostgresPool, getJobBySignedPublicId, type JobRecord } from "@tracer/job-store";

import { verifySignedPublicJobId } from "../security/publicJobId.js";

const pool = createPostgresPool();

export type JobEvent =
  | {
      event: "job_status_changed";
      data: {
        job_id: string;
        status: string;
        updated_at: string;
      };
    }
  | {
      event: "stage_one_failed";
      data: {
        job_id: string;
        status: string;
        error: unknown;
      };
    }
  | {
      event: "stage_two_failed";
      data: {
        job_id: string;
        status: string;
        error: unknown;
      };
    }
  | {
      event: "stage_one_completed";
      data: {
        job_id: string;
        status: "ready_s2";
      };
    }
  | {
      event: "execution_completed";
      data: {
        job_id: string;
        status: "completed";
        static_json_object_id: string | null;
        trace_jsonl_object_id: string | null;
        artifacts: ArtifactRef[];
      };
    };

export type JobEventSnapshot = {
  job: JobRecord;
  events: JobEvent[];
  terminal: boolean;
};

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

export async function readJobEventSnapshot(
  signedJobId: string,
  previousStatus?: string,
): Promise<JobEventSnapshot> {
  if (!verifySignedPublicJobId(signedJobId)) {
    throw new Error("invalid signed job id");
  }

  const job = await getJobBySignedPublicId(pool, signedJobId);
  if (!job) {
    throw new Error("job not found");
  }

  const statusChanged = previousStatus !== job.status;
  const events: JobEvent[] = [];

  if (statusChanged) {
    events.push({
      event: "job_status_changed",
      data: {
        job_id: job.signedPublicJobId,
        status: job.status,
        updated_at: job.updatedAt.toISOString(),
      },
    });
  }

  if (statusChanged && isStageOneFailure(job.status)) {
    events.push({
      event: "stage_one_failed",
      data: {
        job_id: job.signedPublicJobId,
        status: job.status,
        error: job.error,
      },
    });
  }

  if (statusChanged && isStageTwoFailure(job.status)) {
    events.push({
      event: "stage_two_failed",
      data: {
        job_id: job.signedPublicJobId,
        status: job.status,
        error: job.error,
      },
    });
  }

  if (statusChanged && job.status === "ready_s2") {
    events.push({
      event: "stage_one_completed",
      data: {
        job_id: job.signedPublicJobId,
        status: "ready_s2",
      },
    });
  }

  if (statusChanged && job.status === "completed") {
    const artifacts = job.artifactManifest?.artifacts ?? [];
    events.push({
      event: "execution_completed",
      data: {
        job_id: job.signedPublicJobId,
        status: "completed",
        static_json_object_id: findArtifactObjectId(artifacts, "static_json"),
        trace_jsonl_object_id: findArtifactObjectId(artifacts, "trace_jsonl"),
        artifacts,
      },
    });
  }

  return {
    job,
    events,
    terminal: TERMINAL_STATUSES.has(job.status),
  };
}

function isStageOneFailure(status: string): boolean {
  return status === "code_error_s1" || status === "infra_failed_s1" || status === "timed_out";
}

function isStageTwoFailure(status: string): boolean {
  return (
    status === "instrument_error_s2" ||
    status === "code_error_s2" ||
    status === "infra_failed_s2"
  );
}

function findArtifactObjectId(artifacts: ArtifactRef[], kind: ArtifactRef["kind"]): string | null {
  return artifacts.find((artifact) => artifact.kind === kind)?.objectId ?? null;
}
