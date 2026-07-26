export type ClaimedJob = {
  jobId: string;
  status: "ready_s1" | "ready_s2";
};

export async function claimNextJob(): Promise<ClaimedJob | null> {
  // TODO: claim the next available job lease from job-store/queue.
  return null;
}
