export async function getJobStatus(signedJobId: string): Promise<{
  job_id: string;
  status: string;
}> {
  // TODO: verify signed public job id and load status/artifact manifest.
  return {
    job_id: signedJobId,
    status: "placeholder",
  };
}
