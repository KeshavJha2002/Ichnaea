export type WorkerConfig = {
  pollIntervalMs: number;
  leaseTtlMs: number;
};

export function loadWorkerConfig(): WorkerConfig {
  return {
    pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS ?? 1000),
    leaseTtlMs: Number(process.env.WORKER_LEASE_TTL_MS ?? 30000),
  };
}
