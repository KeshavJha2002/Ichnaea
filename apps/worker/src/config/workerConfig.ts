export type WorkerConfig = {
  pollIntervalMs: number;
  leaseTtlMs: number;
  jobQueueGroupId: string;
  maxStageAttempts: number;
};

export function loadWorkerConfig(): WorkerConfig {
  return {
    pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS ?? 1000),
    leaseTtlMs: Number(process.env.WORKER_LEASE_TTL_MS ?? 30000),
    jobQueueGroupId:
      process.env.WORKER_JOB_QUEUE_GROUP_ID ??
      `${process.env.KAFKA_GROUP_ID ?? "tracer-workers"}-s1`,
    maxStageAttempts: Number(process.env.WORKER_MAX_STAGE_ATTEMPTS ?? 3),
  };
}
