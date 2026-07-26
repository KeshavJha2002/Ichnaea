import { parseSubmitCodeRequest } from "../schemas/submitCode";

export async function submitCode(input: unknown): Promise<{ job_id: string; status: string }> {
  const request = parseSubmitCodeRequest(input);

  // TODO: create job row, write original.cpp artifact, enqueue ready_s1.
  void request;

  return {
    job_id: "placeholder_signed_job_id",
    status: "ready_s1",
  };
}
