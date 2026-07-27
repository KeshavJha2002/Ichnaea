export const JOB_STATUSES = [
  "ready_s1",
  "running_s1",
  "code_error_s1",
  "infra_failed_s1",
  "ready_s2",
  "running_s2",
  "instrument_error_s2",
  "code_error_s2",
  "infra_failed_s2",
  "completed",
  "timed_out",
  "purged",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export type JobStage = "s1" | "s2";
