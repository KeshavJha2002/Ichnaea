export type StageContext = {
  jobId: string;
  stageName: "s1" | "s2";
};

export type StageResult =
  | { ok: true; nextStatus: string; artifacts: Record<string, string> }
  | { ok: false; status: string; retryable: boolean; error: string };

export type StageHandler = (context: StageContext) => Promise<StageResult>;

export async function runStage(
  context: StageContext,
  handler: StageHandler,
): Promise<StageResult> {
  // TODO: acquire lease, run handler, commit artifact manifest, update status, release lease.
  return handler(context);
}
