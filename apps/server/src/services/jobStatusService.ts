import { createPostgresPool, getJobBySignedPublicId } from "@tracer/job-store";

import { verifySignedPublicJobId } from "../security/publicJobId.js";

const pool = createPostgresPool();

export async function getJobStatus(signedJobId: string): Promise<{
  job_id: string;
  status: string;
}> {
  if (!verifySignedPublicJobId(signedJobId)) {
    throw new Error("invalid signed job id");
  }

  const job = await getJobBySignedPublicId(pool, signedJobId);
  if (!job) {
    throw new Error("job not found");
  }

  return {
    job_id: job.signedPublicJobId,
    status: job.status,
  };
}
