import fs from "node:fs/promises";
import path from "node:path";

import { loadRuntimeConfig } from "@tracer/config";
import {
  createPostgresPool,
  listExpiredJobs,
  markJobPurged,
  type JobRecord,
} from "@tracer/job-store";
import type { Pool } from "pg";

export type PurgeExpiredJobsOptions = {
  pool?: Pool;
  now?: Date;
  limit?: number;
};

export type PurgeExpiredJobsResult = {
  scanned: number;
  purged: number;
  failed: Array<{ jobId: string; error: string }>;
};

const defaultLimit = 100;

export async function purgeExpiredJobs(
  options: PurgeExpiredJobsOptions = {},
): Promise<PurgeExpiredJobsResult> {
  const pool = options.pool ?? createPostgresPool();
  const ownsPool = !options.pool;
  const jobs = await listExpiredJobs(pool, {
    now: options.now ?? new Date(),
    limit: options.limit ?? defaultLimit,
  });
  const result: PurgeExpiredJobsResult = {
    scanned: jobs.length,
    purged: 0,
    failed: [],
  };

  try {
    for (const job of jobs) {
      try {
        await purgeJobObjects(job);
        await markJobPurged(pool, { jobId: job.jobId });
        result.purged += 1;
      } catch (error) {
        result.failed.push({
          jobId: job.jobId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return result;
  } finally {
    if (ownsPool) {
      await pool.end();
    }
  }
}

async function purgeJobObjects(job: JobRecord): Promise<void> {
  const config = loadRuntimeConfig();
  const objectRoot = path.resolve(config.objectRoot);
  const jobDirectory = path.resolve(objectRoot, job.jobId);

  if (jobDirectory !== objectRoot && !jobDirectory.startsWith(`${objectRoot}${path.sep}`)) {
    throw new Error(`job object directory escapes runtime object root: ${job.jobId}`);
  }

  await fs.rm(jobDirectory, { recursive: true, force: true });
}
